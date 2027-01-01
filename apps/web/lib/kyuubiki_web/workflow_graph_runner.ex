defmodule KyuubikiWeb.WorkflowGraphRunner do
  @moduledoc false
  alias KyuubikiWeb.WorkflowCaseMap
  alias KyuubikiWeb.WorkflowCondition
  alias KyuubikiWeb.WorkflowGraphCheckpoint, as: Checkpoint
  alias KyuubikiWeb.WorkflowGraphInputs
  import KyuubikiWeb.WorkflowGraphInputs, only: [edge_from_key: 1]
  alias KyuubikiWeb.WorkflowGraphRecovery
  alias KyuubikiWeb.WorkflowGraphPreflight
  alias KyuubikiWeb.WorkflowGraphProvenance
  alias KyuubikiWeb.WorkflowGraphRunnerMetrics
  alias KyuubikiWeb.WorkflowGraphScheduler
  alias KyuubikiWeb.WorkflowJsonBudget
  alias KyuubikiWeb.WorkflowSolveBatch

  def run(graph, input_artifacts, opts \\ [])

  def run(graph, input_artifacts, opts)
      when is_map(graph) and is_map(input_artifacts) and is_list(opts) do
    with {:ok, plan} <- WorkflowGraphPreflight.execution_plan(graph, input_artifacts),
         do: run_plan(plan, opts)
  end

  def run(_graph, _input_artifacts, _opts), do: {:error, :invalid_workflow_graph}

  # Internal entry for Engine, which already preflighted these exact inputs
  # before choosing the response size. External requests always carry a graph.
  @doc false
  def run_plan(%WorkflowGraphPreflight.Plan{} = plan, opts) do
    with execute_solve when is_function(execute_solve, 3) or is_function(execute_solve, 4) <-
           Keyword.get(opts, :execute_solve),
         execute_transform
         when is_function(execute_transform, 3) or is_function(execute_transform, 4) or
                is_function(execute_transform, 5) <-
           Keyword.get(opts, :execute_transform),
         execute_extract
         when is_function(execute_extract, 3) or is_function(execute_extract, 4) or
                is_function(execute_extract, 5) <-
           Keyword.get(opts, :execute_extract),
         execute_export when is_function(execute_export, 3) <- Keyword.get(opts, :execute_export),
         {:ok, state, cursor} <- Checkpoint.restore(opts[:study_session], plan) do
      state = WorkflowGraphRunnerMetrics.start_parallel(state, plan.max_parallel_solves)
      stop = get_in(opts, [:study_session, :stop_after])
      opts = Keyword.put(opts, :max_parallel_solves, plan.max_parallel_solves)

      case WorkflowGraphScheduler.run(plan, state, cursor, stop, &perform(&1, plan, &2, opts)) do
        {:ok, result} -> finalize_workflow_result(plan, result, opts)
        {:paused, drained, position} -> Checkpoint.pause(drained, position)
        {:error, _} = error -> error
      end
    else
      {:error, _reason} = error -> error
      _ -> {:error, :invalid_workflow_graph}
    end
  catch
    {:workflow_node_error, _, _} = error -> {:error, error}
    {:workflow_cancelled, _} = error -> {:error, error}
  end

  defp perform({:skip, id}, plan, state, opts) do
    updated = mark_skipped(state, id, plan.nodes_by_id[id], opts)
    maybe_emit_progress(updated, id, "skipped", plan.node_count, opts)
    updated
  end

  defp perform({:run, id}, plan, state, opts) do
    node = Map.fetch!(plan.nodes_by_id, id)
    incoming = Map.get(plan.incoming_edges_by_node, id, [])
    started = System.monotonic_time(:microsecond)
    consumed = consumed_artifacts_for_node(node, incoming, state.artifacts)
    binding = WorkflowGraphProvenance.input_digest(state, consumed)
    opts = Keyword.put(opts, :input_binding_sha256, binding)
    result = execute_workflow_node(node, incoming, plan.input_artifacts, state, opts)
    duration_ms = (System.monotonic_time(:microsecond) - started) / 1000.0
    finish_node(result, node, incoming, plan, state, duration_ms, opts)
  end

  defp perform({:batch, ids}, plan, state, opts) do
    # Preflight enforces one input per connected solve. Capture only its
    # payload and binding, never the scheduler's accumulated artifact map.
    requests =
      Enum.map(ids, fn id ->
        node = plan.nodes_by_id[id]
        incoming = plan.incoming_edges_by_node[id]
        keys = incoming_artifact_keys(incoming, state.artifacts)
        binding = WorkflowGraphProvenance.input_digest(state, keys)
        {:ok, request} = prepare_solve(node, incoming, state, binding)
        request
      end)

    {results, overlap} = WorkflowSolveBatch.run(requests, Keyword.fetch!(opts, :execute_solve))

    state = WorkflowGraphRunnerMetrics.record_batch(state, length(ids), overlap)

    Enum.reduce(results, state, fn {id, result, {started, stopped}}, acc ->
      duration = (stopped - started) / 1000.0
      node = plan.nodes_by_id[id]
      incoming = plan.incoming_edges_by_node[id]
      sources = incoming_artifact_keys(incoming, acc.artifacts)
      published = publish_operator_result(acc, node, result, sources)
      finish_node(published, node, incoming, plan, acc, duration, opts)
    end)
  end

  defp finish_node(result, node, incoming, plan, state, duration_ms, opts) do
    node_id = node["id"]
    WorkflowGraphRecovery.check_barrier!(node_id, result)

    case result do
      {:ok, next_state} ->
        updated =
          mark_completed(
            next_state,
            node_id,
            node,
            incoming,
            duration_ms,
            opts
          )

        maybe_emit_progress(updated, node_id, "completed", plan.node_count, opts)
        updated

      {:error, reason} ->
        if WorkflowGraphRecovery.skip_on_error?(Map.get(node, "config")) do
          updated =
            WorkflowGraphRunnerMetrics.mark_failed(
              state,
              node,
              consumed_artifacts_for_node(node, incoming, state.artifacts),
              reason,
              duration_ms,
              Keyword.get(opts, :result_options, %{})
            )

          maybe_emit_progress(updated, node_id, "failed", plan.node_count, opts)
          updated
        else
          throw({:workflow_node_error, node_id, reason})
        end
    end
  end

  defp finalize_workflow_result(plan, state, opts) do
    graph = %{
      "nodes" => plan.nodes,
      "edges" => plan.edges,
      "dataset_contract" => Keyword.get(opts, :dataset_contract)
    }

    {:ok,
     WorkflowGraphRunnerMetrics.finalize_result(
       state,
       graph,
       state.artifact_lineage,
       Keyword.get(opts, :result_options, %{})
     )}
  end

  defp execute_workflow_node(
         %{"kind" => "input", "id" => node_id} = node,
         _incoming,
         input_artifacts,
         state,
         _opts
       ) do
    case Map.fetch(input_artifacts, node_id) do
      {:ok, value} ->
        {:ok, publish_node_outputs(state, node, value, [])}

      :error ->
        {:error, :missing_input_artifact}
    end
  end

  defp execute_workflow_node(%{"kind" => "solve"} = node, incoming, _inputs, state, opts) do
    with {:ok, request} <-
           prepare_solve(node, incoming, state, Keyword.fetch!(opts, :input_binding_sha256)) do
      callback = Keyword.fetch!(opts, :execute_solve)

      {state, result} =
        if WorkflowGraphInputs.mapped?(node) do
          limit = Keyword.fetch!(opts, :max_parallel_solves)

          case WorkflowCaseMap.run(request, limit, &WorkflowSolveBatch.run_cases(&1, callback)) do
            {:ok, joined, stats} ->
              {WorkflowGraphRunnerMetrics.record_case_map(state, stats), {:ok, joined}}

            {:error, _} = error ->
              {state, error}
          end
        else
          {state, WorkflowSolveBatch.invoke(request, callback)}
        end

      publish_operator_result(
        state,
        node,
        result,
        incoming_artifact_keys(incoming, state.artifacts)
      )
    end
  end

  defp execute_workflow_node(%{"kind" => "transform"} = node, incoming, _inputs, state, opts) do
    with {:ok, operator_id} <- fetch_operator_id(node),
         {:ok, payload} <- resolve_transform_payload(node, incoming, state.artifacts) do
      result =
        execute_with_node(
          Keyword.fetch!(opts, :execute_transform),
          operator_id,
          payload,
          node,
          opts
        )

      consumed = consumed_artifacts_for_node(node, incoming, state.artifacts)
      publish_operator_result(state, node, result, consumed)
    end
  end

  defp execute_workflow_node(%{"kind" => "extract"} = node, incoming, _inputs, state, opts) do
    with {:ok, operator_id} <- fetch_operator_id(node),
         {:ok, payload} <- resolve_single_input_payload(node, incoming, state.artifacts) do
      result =
        execute_with_node(
          Keyword.fetch!(opts, :execute_extract),
          operator_id,
          payload,
          node,
          opts
        )

      publish_operator_result(
        state,
        node,
        result,
        incoming_artifact_keys(incoming, state.artifacts)
      )
    end
  end

  defp execute_workflow_node(%{"kind" => "export"} = node, incoming, _inputs, state, opts) do
    with {:ok, operator_id} <- fetch_operator_id(node),
         {:ok, payload} <- resolve_single_input_payload(node, incoming, state.artifacts) do
      result =
        Keyword.fetch!(opts, :execute_export).(operator_id, payload, Map.get(node, "config"))

      publish_operator_result(
        state,
        node,
        result,
        incoming_artifact_keys(incoming, state.artifacts)
      )
    end
  end

  defp execute_workflow_node(%{"kind" => "condition"} = node, incoming, _inputs, state, opts) do
    with {:ok, payload} <- resolve_single_input_payload(node, incoming, state.artifacts),
         {:ok, decision} <- execute_condition(payload, node, opts),
         {:ok, selected_output} <- WorkflowCondition.validate_decision(node, decision) do
      artifact_key = artifact_key(Map.get(node, "id"), Map.get(selected_output, "id"))
      source_artifacts = incoming_artifact_keys(incoming, state.artifacts)

      {:ok,
       state
       |> put_artifact(artifact_key, payload)
       |> append_artifact_lineage(
         artifact_key,
         Map.get(node, "id"),
         Map.get(selected_output, "id"),
         source_artifacts
       )
       |> append_branch_decision(node, selected_output, decision["predicate_result"])}
    end
  end

  defp execute_workflow_node(%{"kind" => "output"} = node, incoming, _inputs, state, _opts) do
    updated =
      Enum.reduce(incoming, state, fn edge, acc ->
        source_key = edge_from_key(edge)
        target_key = artifact_key(Map.get(node, "id"), get_in(edge, ["to", "port"]))
        value = Map.fetch!(acc.artifacts, source_key)

        acc
        |> put_artifact(target_key, value)
        |> append_artifact_lineage(
          target_key,
          Map.get(node, "id"),
          get_in(edge, ["to", "port"]),
          [source_key]
        )
      end)

    {:ok, updated}
  end

  defp execute_workflow_node(%{"kind" => kind}, _incoming, _inputs, _state, _opts),
    do: {:error, {:unsupported_workflow_node_kind, kind}}

  defp execute_condition(payload, node, opts) do
    case Keyword.get(opts, :execute_condition, &WorkflowCondition.decide/2) do
      callback when is_function(callback, 2) or is_function(callback, 3) ->
        result =
          if is_function(callback, 3),
            do: callback.(payload, node, Keyword.fetch!(opts, :input_binding_sha256)),
            else: callback.(payload, node)

        case result do
          {:ok, _decision} = result -> result
          {:error, _reason} = error -> error
          _ -> {:error, :invalid_condition_result}
        end

      _ ->
        {:error, :invalid_condition_executor}
    end
  end

  defp execute_with_node(callback, id, payload, node, opts) do
    cond do
      is_function(callback, 5) ->
        callback.(
          id,
          payload,
          Map.get(node, "config"),
          node,
          Keyword.fetch!(opts, :input_binding_sha256)
        )

      is_function(callback, 4) ->
        callback.(id, payload, Map.get(node, "config"), node)

      true ->
        callback.(id, payload, Map.get(node, "config"))
    end
  end

  defp fetch_operator_id(%{"operator_id" => operator_id})
       when is_binary(operator_id) and operator_id != "",
       do: {:ok, operator_id}

  defp fetch_operator_id(_node), do: {:error, :missing_operator_id}

  defp prepare_solve(node, incoming, state, binding) do
    with {:ok, operator_id} <- fetch_operator_id(node),
         {:ok, payload} <- resolve_single_input_payload(node, incoming, state.artifacts) do
      {:ok, {node, operator_id, payload, binding}}
    end
  end

  defp resolve_single_input_payload(%{"id" => node_id}, incoming, artifacts) do
    case incoming do
      [first] ->
        key = edge_from_key(first)

        case Map.fetch(artifacts, key) do
          {:ok, value} -> {:ok, value}
          :error -> {:error, {:missing_upstream_artifact, key}}
        end

      [] ->
        {:error, {:missing_workflow_input, node_id}}

      _multiple ->
        {:error, {:ambiguous_workflow_input, node_id}}
    end
  end

  defp resolve_transform_payload(node, incoming, artifacts) do
    cond do
      WorkflowGraphInputs.gated_sweep?(node) ->
        # Both inputs are required and recorded in lineage. Only the plan is
        # data; absence of the selected condition port skips the whole round.
        plan = Enum.filter(incoming, &(get_in(&1, ["to", "port"]) == "plan"))
        resolve_single_input_payload(node, plan, artifacts)

      WorkflowGraphInputs.partial_inputs?(node) ->
        case Enum.find(incoming, &Map.has_key?(artifacts, edge_from_key(&1))) do
          nil -> {:error, {:missing_workflow_input, Map.get(node, "id")}}
          edge -> {:ok, Map.fetch!(artifacts, edge_from_key(edge))}
        end

      WorkflowGraphInputs.named_inputs?(node) and not input_envelope?(node, incoming) ->
        resolve_named_transform_payload(node, incoming, artifacts)

      true ->
        resolve_single_input_payload(node, incoming, artifacts)
    end
  end

  # A single explicit envelope port preserves direct invocation; a missing named
  # input must never be mistaken for an already assembled multi-input payload.
  defp input_envelope?(%{"inputs" => [%{"id" => port}]} = node, [edge])
       when port in ["input", "payload"],
       do: WorkflowGraphInputs.input_envelope?(node) and get_in(edge, ["to", "port"]) == port

  defp input_envelope?(_node, _incoming), do: false

  defp resolve_named_transform_payload(%{"id" => node_id}, incoming, artifacts) do
    payload =
      Enum.reduce_while(incoming, %{}, fn edge, acc ->
        key = edge_from_key(edge)

        case Map.fetch(artifacts, key) do
          {:ok, value} ->
            {:cont,
             Map.put(
               acc,
               get_in(edge, ["to", "port"]),
               named_transform_input(value, edge)
             )}

          :error ->
            {:halt, {:error, {:missing_upstream_artifact, key}}}
        end
      end)

    case payload do
      {:error, _reason} = error ->
        error

      payload when map_size(payload) == 0 ->
        {:error, {:missing_workflow_input, node_id}}

      payload ->
        {:ok, payload}
    end
  end

  # A sole source-port field is a legacy wrapper, not an arbitrary field selector.
  # Sibling data and failure markers must reach the operator unchanged.
  defp named_transform_input(value, edge) do
    if is_map(value) and map_size(value) == 1 do
      Map.get(value, get_in(edge, ["from", "port"]), value)
    else
      value
    end
  end

  defp consumed_artifacts_for_node(node, incoming, artifacts) do
    if WorkflowGraphInputs.partial_inputs?(node) do
      incoming
      |> Enum.find(&Map.has_key?(artifacts, edge_from_key(&1)))
      |> case do
        nil -> []
        edge -> [edge_from_key(edge)]
      end
    else
      incoming_artifact_keys(incoming, artifacts)
    end
  end

  defp incoming_artifact_keys(incoming, artifacts) do
    incoming
    |> Enum.map(&edge_from_key/1)
    |> Enum.filter(&Map.has_key?(artifacts, &1))
  end

  defp publish_operator_result(state, node, {:ok, value}, source_artifacts) do
    # Validate once before publishing any port or lineage, even for zero-output nodes.
    with :ok <- WorkflowJsonBudget.validate_output(value, "workflow node #{node["id"]} output"),
         do: {:ok, publish_node_outputs(state, node, value, source_artifacts)}
  end

  defp publish_operator_result(_state, _node, {:error, _} = error, _sources), do: error

  defp publish_operator_result(_state, _node, _invalid, _sources),
    do: {:error, :invalid_operator_result}

  defp publish_node_outputs(state, node, value, source_artifacts) do
    Enum.reduce(Map.get(node, "outputs", []), state, fn output, acc ->
      port_id = Map.get(output, "id")
      key = artifact_key(Map.get(node, "id"), port_id)

      acc
      |> put_artifact(key, value)
      |> append_artifact_lineage(key, Map.get(node, "id"), port_id, source_artifacts)
    end)
  end

  defp put_artifact(state, key, value),
    do: %{state | artifacts: Map.put(state.artifacts, key, value)}

  defp append_artifact_lineage(state, artifact_key, node_id, port_id, source_artifacts) do
    entry = %{
      "artifact_key" => artifact_key,
      "node_id" => node_id,
      "port_id" => port_id,
      "source_artifacts" => source_artifacts
    }

    %{state | artifact_lineage: [entry | state.artifact_lineage]}
    |> WorkflowGraphProvenance.publish(artifact_key, node_id, port_id, source_artifacts)
  end

  defp append_branch_decision(state, node, selected_output, predicate_result) do
    entry = %{
      "node_id" => Map.get(node, "id"),
      "chosen_output" => Map.get(selected_output, "id"),
      "predicate_result" => predicate_result
    }

    %{state | branch_decisions: [entry | state.branch_decisions]}
  end

  defp mark_completed(state, node_id, node, incoming, duration_ms, opts),
    do:
      WorkflowGraphRunnerMetrics.mark_completed(
        state,
        node_id,
        node,
        incoming,
        duration_ms,
        Keyword.get(opts, :result_options, %{}),
        &WorkflowGraphInputs.partial_inputs?/1,
        &consumed_artifacts_for_node/3,
        &incoming_artifact_keys/2,
        &artifact_key/2
      )

  defp mark_skipped(state, node_id, node, opts),
    do:
      WorkflowGraphRunnerMetrics.mark_skipped(
        state,
        node_id,
        node,
        Keyword.get(opts, :result_options, %{})
      )

  defp maybe_emit_progress(state, node_id, status, node_count, opts) do
    case Keyword.get(opts, :progress_callback) do
      callback when is_function(callback, 1) ->
        callback.(%{
          "node_id" => node_id,
          "status" => status,
          "completed_nodes" => MapSet.size(state.completed),
          "skipped_nodes" => MapSet.size(state.skipped),
          "failed_nodes" => MapSet.size(state.failed),
          "resolved_nodes" =>
            MapSet.size(state.completed) + MapSet.size(state.skipped) + MapSet.size(state.failed),
          "total_nodes" => node_count
        })

      _ ->
        :ok
    end
  end

  defp artifact_key(node_id, port_id), do: "#{node_id}.#{port_id}"
end
