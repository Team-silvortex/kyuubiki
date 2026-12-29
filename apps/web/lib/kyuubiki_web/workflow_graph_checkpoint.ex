defmodule KyuubikiWeb.WorkflowGraphCheckpoint do
  @moduledoc """
  Private graph continuation at a drained scheduler boundary. Never captures
  callbacks, process ids, monotonic timestamps or the host's control authority.
  """

  alias KyuubikiWeb.Storage.DurableJson
  alias KyuubikiWeb.WorkflowGraphScheduler, as: Scheduler

  @fields ~w(ordered_completed ordered_skipped ordered_failed branch_decisions
             node_runs artifact_lineage artifact_bindings artifacts loop_passes)a
  @limit 16 * 1024 * 1024

  def restore(nil, _indexes, _plan), do: {:ok, Scheduler.initial_state(), nil}

  def restore(%{checkpoint: nil, receipts: []}, indexes, plan), do: restore(nil, indexes, plan)

  def restore(%{checkpoint: json, receipts: receipts}, indexes, plan)
      when is_binary(json) and byte_size(json) <= @limit do
    with {:ok, %{"cursor" => cursor, "elapsed_us" => elapsed} = data} <- Jason.decode(json),
         true <- is_integer(elapsed) and elapsed >= 0 and valid_cursor?(cursor, indexes, plan),
         state <- Map.new(@fields, &{&1, Map.fetch!(data, Atom.to_string(&1))}),
         true <- valid_state?(state, receipts, indexes) do
      state =
        state
        |> Map.put(:completed, MapSet.new(state.ordered_completed))
        |> Map.put(:skipped, MapSet.new(state.ordered_skipped))
        |> Map.put(:failed, MapSet.new(state.ordered_failed))
        |> Map.put(:started_at_us, System.monotonic_time(:microsecond) - elapsed)

      parallel = data["parallel_solves"]
      state = if is_map(parallel), do: Map.put(state, :parallel_solves, parallel), else: state
      {:ok, state, cursor}
    else
      _ -> {:error, :invalid_study_checkpoint}
    end
  rescue
    _ in [KeyError, Protocol.UndefinedError, ArgumentError, BadMapError] ->
      {:error, :invalid_study_checkpoint}
  end

  def restore(_, _, _), do: {:error, :invalid_study_checkpoint}

  def boundary(state, indexes, cursor, opts) do
    case Keyword.get(opts, :study_session) do
      %{stop_after: stop} ->
        resolved =
          MapSet.size(state.completed) + MapSet.size(state.skipped) + MapSet.size(state.failed)

        if resolved >= stop and resolved < indexes.node_count do
          data =
            state
            |> Map.take([:parallel_solves | @fields])
            |> Map.put(:elapsed_us, System.monotonic_time(:microsecond) - state.started_at_us)
            |> Map.put(:cursor, cursor)

          # Store a string, not a JSONB object: a database must not normalize
          # floats in a payload consumed by the next operator.
          json = DurableJson.encode!(data)
          if byte_size(json) > @limit, do: throw(:study_checkpoint_too_large)
          throw({:study_paused, json, receipts(state.node_runs)})
        end

      nil ->
        :ok
    end

    state
  end

  defp receipts(reversed_runs) do
    Enum.reduce(reversed_runs, [], fn run, acc ->
      [Map.take(run, ["node_id", "status"]) | acc]
    end)
  end

  defp valid_state?(state, receipts, indexes) do
    ids = state.ordered_completed ++ state.ordered_skipped ++ state.ordered_failed

    is_integer(state.loop_passes) and state.loop_passes > 0 and
      is_list(state.branch_decisions) and is_list(state.artifact_lineage) and
      Enum.sort(Map.keys(state.artifact_bindings)) == Enum.sort(Map.keys(state.artifacts)) and
      length(ids) == length(receipts) and length(ids) < indexes.node_count and
      length(Enum.uniq(ids)) == length(ids) and
      Enum.all?(ids, &Map.has_key?(indexes.nodes_by_id, &1)) and
      receipts(state.node_runs) === receipts and
      run_ids(state, "completed") == state.ordered_completed and
      run_ids(state, "skipped") == state.ordered_skipped and
      run_ids(state, "failed") == state.ordered_failed
  end

  defp run_ids(state, status) do
    for %{"status" => ^status, "node_id" => id} <- state.node_runs, do: id
  end

  defp valid_cursor?("waves", _, {:waves, _, _}), do: true

  defp valid_cursor?(%{"next" => next}, indexes, :ordered),
    do: is_integer(next) and next in 1..indexes.node_count

  defp valid_cursor?(%{"pending" => pending}, indexes, :ordered) when is_list(pending),
    # A downstream node can be queued once by each of its upstream nodes.
    do: Enum.all?(pending, &Map.has_key?(indexes.nodes_by_id, &1))

  defp valid_cursor?(_, _, _), do: false
end
