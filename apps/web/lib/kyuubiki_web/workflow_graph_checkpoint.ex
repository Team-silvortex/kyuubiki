defmodule KyuubikiWeb.WorkflowGraphCheckpoint do
  @moduledoc """
  Private graph continuation at a drained scheduler boundary. Never captures
  callbacks, process ids, monotonic timestamps or the host's control authority.
  """

  alias KyuubikiWeb.Storage.DurableJson
  alias KyuubikiWeb.{WorkflowCaseMap, WorkflowGraphInputs}
  alias KyuubikiWeb.WorkflowGraphRunnerMetrics, as: Metrics
  alias KyuubikiWeb.WorkflowGraphScheduler, as: Scheduler

  @empty %{
    ordered_completed: [],
    ordered_skipped: [],
    ordered_failed: [],
    branch_decisions: [],
    node_runs: [],
    artifact_lineage: [],
    artifact_bindings: %{},
    artifacts: %{},
    loop_passes: 0
  }
  @fields Map.keys(@empty)
  @initial Map.merge(@empty, %{
             completed: MapSet.new(),
             skipped: MapSet.new(),
             failed: MapSet.new()
           })
  @limit 16 * 1024 * 1024

  def restore(nil, _plan),
    do: {:ok, Map.put(@initial, :started_at_us, System.monotonic_time(:microsecond)), nil}

  def restore(%{checkpoint: nil, receipts: []}, plan), do: restore(nil, plan)

  def restore(%{checkpoint: json, receipts: [_ | _] = receipts}, plan)
      when is_binary(json) and byte_size(json) <= @limit do
    with {:ok, %{"cursor" => cursor, "elapsed_us" => elapsed} = data} <- Jason.decode(json),
         true <- is_integer(elapsed) and elapsed >= 0,
         state <- Map.new(@fields, &{&1, Map.fetch!(data, Atom.to_string(&1))}),
         true <- valid_state?(state, receipts, plan),
         {:ok, restored, position} <- replay_prefix(plan, state, receipts, cursor, data) do
      {:ok, Map.put(restored, :started_at_us, System.monotonic_time(:microsecond) - elapsed),
       position}
    else
      _ -> {:error, :invalid_study_checkpoint}
    end
  rescue
    _ in [KeyError, Protocol.UndefinedError, ArgumentError, BadMapError] ->
      {:error, :invalid_study_checkpoint}
  end

  def restore(_, _), do: {:error, :invalid_study_checkpoint}

  def pause(state, position) do
    data =
      state
      |> Map.take([:parallel_solves | @fields])
      |> Map.put(:elapsed_us, System.monotonic_time(:microsecond) - state.started_at_us)
      |> Map.put(:cursor, wire_cursor(position))

    # Keep a string: a database must not normalize floats used by the next operator.
    json = DurableJson.encode!(data)

    if byte_size(json) > @limit,
      do: {:error, :study_checkpoint_too_large},
      else: {:study_paused, json, receipts(state.node_runs)}
  end

  defp wire_cursor({:waves, _}), do: "waves"
  defp wire_cursor({:next, offset, _}), do: %{"next" => offset}
  defp wire_cursor({:pending, queue}), do: %{"pending" => :queue.to_list(queue)}

  defp receipts(reversed_runs) do
    Enum.reduce(reversed_runs, [], fn run, acc ->
      [Map.take(run, ["node_id", "status"]) | acc]
    end)
  end

  defp valid_state?(state, receipts, plan) do
    length(receipts) < plan.node_count and is_list(state.node_runs) and
      is_integer(state.loop_passes) and state.loop_passes > 0 and
      is_list(state.branch_decisions) and is_list(state.artifact_lineage) and
      is_map(state.artifacts) and is_map(state.artifact_bindings) and
      map_size(state.artifacts) == map_size(state.artifact_bindings) and
      Enum.all?(state.artifact_bindings, fn {key, _} -> Map.has_key?(state.artifacts, key) end) and
      receipts(state.node_runs) === receipts
  end

  # Walk only the receipt prefix, never operator callbacks. An in-range
  # position is not enough: the queue must be the one these receipts produced,
  # and a parallel receipt prefix must end at a drained batch.
  defp replay_prefix(plan, state, receipts, cursor, data) do
    check =
      @initial
      |> Map.merge(%{artifacts: state.artifacts, remaining: receipts})
      |> Metrics.start_parallel(plan.max_parallel_solves)

    with {:paused, %{remaining: []} = prefix, position} <-
           Scheduler.run(plan, check, nil, length(receipts), &consume/2),
         true <- wire_cursor(position) === cursor,
         true <- prefix.loop_passes == state.loop_passes,
         true <- prefix.ordered_completed === state.ordered_completed,
         true <- prefix.ordered_skipped === state.ordered_skipped,
         true <- prefix.ordered_failed === state.ordered_failed,
         true <- valid_metrics?(prefix, plan, Map.fetch(data, "parallel_solves")) do
      # The scheduler already built the exact terminal sets. Keep them instead
      # of accepting a second interpretation of the stored node order.
      restored = Map.merge(state, Map.take(prefix, [:completed, :skipped, :failed]))

      restored =
        if data["parallel_solves"],
          do: Map.put(restored, :parallel_solves, data["parallel_solves"]),
          else: restored

      {:ok, restored, position}
    else
      _ -> :invalid
    end
  catch
    :receipt_mismatch -> :invalid
  end

  defp consume({:batch, ids}, check) do
    check = Metrics.record_batch(check, length(ids), 0.0)
    Enum.reduce(ids, check, &consume({:run, &1}, &2))
  end

  defp consume(
         {action, id},
         %{remaining: [%{"node_id" => id, "status" => status} | rest]} = check
       ) do
    {field, order} =
      case {action, status} do
        {:run, "completed"} -> {:completed, :ordered_completed}
        {:run, "failed"} -> {:failed, :ordered_failed}
        {:skip, "skipped"} -> {:skipped, :ordered_skipped}
        _ -> throw(:receipt_mismatch)
      end

    %{
      check
      | field => MapSet.put(check[field], id),
        order => [id | check[order]],
        remaining: rest
    }
  end

  defp consume(_, _), do: throw(:receipt_mismatch)

  # Timings cannot be reconstructed. Derive every count and width from the
  # receipt prefix and the admitted case collections, never from saved stats.
  defp valid_metrics?(prefix, plan, :error) do
    plan.max_parallel_solves == 1 and
      not Enum.any?(prefix.ordered_completed, &WorkflowGraphInputs.mapped?(plan.nodes_by_id[&1]))
  end

  defp valid_metrics?(prefix, plan, {:ok, %{"callback_overlap_ms" => overlap} = saved})
       when is_number(overlap) and overlap >= 0 do
    maps = Map.get(saved, "case_maps", %{})

    expected =
      Enum.reduce(prefix.ordered_completed, prefix, fn id, acc ->
        node = plan.nodes_by_id[id]

        if WorkflowGraphInputs.mapped?(node) do
          [edge] = plan.incoming_edges_by_node[id]
          input = prefix.artifacts[WorkflowGraphInputs.edge_from_key(edge)]
          max_cases = node["config"]["map_cases"]["max_cases"]

          with %{"cases" => cases, "case_count" => n}
               when n in 1..max_cases//1 and n === length(cases) <- input,
               %{"callback_overlap_ms" => ms} when is_number(ms) and ms >= 0 <- Map.get(maps, id) do
            stats = WorkflowCaseMap.batch_metrics(id, n, plan.max_parallel_solves, ms)
            Metrics.record_case_map(acc, stats)
          else
            _ -> throw(:receipt_mismatch)
          end
        else
          acc
        end
      end)

    Map.put(saved, "callback_overlap_ms", 0.0) === Map.get(expected, :parallel_solves)
  end

  defp valid_metrics?(_, _, _), do: false
end
