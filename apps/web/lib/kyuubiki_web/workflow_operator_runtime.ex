defmodule KyuubikiWeb.WorkflowOperatorRuntime do
  @moduledoc false

  alias KyuubikiWeb.Playground.AgentClient
  alias KyuubikiWeb.WorkflowBridgeIntegrityRuntime
  alias KyuubikiWeb.WorkflowBundleRuntime
  alias KyuubikiWeb.WorkflowCfdRuntime
  alias KyuubikiWeb.WorkflowDomainDecisionRuntime
  alias KyuubikiWeb.WorkflowDomainQualityRuntime
  alias KyuubikiWeb.WorkflowElectrostaticRuntime
  alias KyuubikiWeb.WorkflowMaterialRuntime
  alias KyuubikiWeb.WorkflowOperatorBridgeRuntime
  alias KyuubikiWeb.WorkflowOperatorHeatBridgeRuntime
  alias KyuubikiWeb.WorkflowParameterSweepRuntime
  alias KyuubikiWeb.WorkflowQualityObjectiveRuntime
  alias KyuubikiWeb.WorkflowReportingRuntime
  alias KyuubikiWeb.WorkflowSolverRegistry
  alias KyuubikiWeb.WorkflowSummaryRuntime
  alias KyuubikiWeb.WorkflowThermalRuntime

  def run_solve_operator(
        operator_id,
        payload,
        node \\ %{},
        on_progress \\ fn _ -> :ok end,
        opts \\ []
      )

  def run_solve_operator(operator_id, payload, node, on_progress, opts)
      when is_map(payload) and is_map(node) and is_function(on_progress, 1) and is_list(opts) do
    if is_function(Keyword.get(opts, :before_dispatch, fn -> :ok end), 0) do
      case WorkflowSolverRegistry.fetch(operator_id) do
        {:ok, %{capability_tags: tags, method: method}} ->
          if roadmap_operator_tags?(tags) do
            {:error, {:roadmap_workflow_solve_operator, operator_id}}
          else
            dispatch_solve_operator(method, payload, node, on_progress, opts)
          end

        :error ->
          {:error, {:unsupported_workflow_solve_operator, operator_id}}
      end
    else
      {:error, :invalid_workflow_dispatch_guard}
    end
  end

  def run_solve_operator(operator_id, _payload, _node, _on_progress, _opts),
    do: {:error, {:unsupported_workflow_solve_operator, operator_id}}

  defp roadmap_operator_tags?(tags),
    do: is_list(tags) and ("partial" in tags or "roadmap" in tags)

  def run_transform_operator(id, %{"heat_result" => heat, "seed_model" => seed} = payload, config)
      when id in [
             "bridge.temperature_field_to_thermo_quad_2d",
             "bridge.temperature_field_to_thermo_triangle_2d"
           ] and
             is_map(heat) and is_map(seed) and is_map(config) do
    if map_size(payload) == 2 and
         not Enum.any?(["seed_model", "nodes", "elements"], &Map.has_key?(config, &1)) do
      run_transform_operator(id, heat, Map.put(config, "seed_model", seed))
    else
      {:error, :invalid_heat_bridge_inputs}
    end
  end

  def run_transform_operator(id, payload, _config)
      when id in [
             "bridge.temperature_field_to_thermo_quad_2d",
             "bridge.temperature_field_to_thermo_triangle_2d"
           ] and
             (is_map_key(payload, "heat_result") or is_map_key(payload, "seed_model")),
      do: {:error, :invalid_heat_bridge_inputs}

  def run_transform_operator(
        "bridge.temperature_field_to_thermo_quad_2d",
        heat_result,
        %{"seed_model" => thermo_seed_model} = config
      )
      when is_map(heat_result) and is_map(thermo_seed_model) and is_map(config) do
    with {:ok, bridge_contract} <- resolve_heat_to_thermo_bridge_contract(config) do
      WorkflowOperatorHeatBridgeRuntime.bridge_heat_result_to_thermal_plane_quad_model(
        heat_result,
        thermo_seed_model,
        bridge_contract
      )
    end
  end

  def run_transform_operator(
        "bridge.temperature_field_to_thermo_triangle_2d",
        heat_result,
        %{"seed_model" => thermo_seed_model} = config
      )
      when is_map(heat_result) and is_map(thermo_seed_model) and is_map(config) do
    with {:ok, bridge_contract} <- resolve_heat_to_thermo_bridge_contract(config) do
      WorkflowOperatorHeatBridgeRuntime.bridge_heat_result_to_thermal_plane_triangle_model(
        heat_result,
        thermo_seed_model,
        bridge_contract
      )
    end
  end

  def run_transform_operator(
        "bridge.temperature_field_to_thermo_quad_2d",
        heat_result,
        thermo_seed_model
      )
      when is_map(heat_result) and is_map(thermo_seed_model) do
    WorkflowOperatorHeatBridgeRuntime.bridge_heat_result_to_thermal_plane_quad_model(
      heat_result,
      thermo_seed_model
    )
  end

  def run_transform_operator(
        "bridge.temperature_field_to_thermo_triangle_2d",
        heat_result,
        thermo_seed_model
      )
      when is_map(heat_result) and is_map(thermo_seed_model) do
    WorkflowOperatorHeatBridgeRuntime.bridge_heat_result_to_thermal_plane_triangle_model(
      heat_result,
      thermo_seed_model
    )
  end

  def run_transform_operator(
        "bridge.electrostatic_field_to_heat_quad_2d",
        electrostatic_result,
        %{"seed_model" => heat_seed_model} = config
      )
      when is_map(electrostatic_result) and is_map(heat_seed_model) and is_map(config) do
    with {:ok, bridge_contract} <- resolve_electrostatic_to_heat_bridge_contract(config) do
      WorkflowOperatorBridgeRuntime.bridge_electrostatic_result_to_heat_plane_quad_model(
        electrostatic_result,
        heat_seed_model,
        bridge_contract
      )
    end
  end

  def run_transform_operator(
        "bridge.electrostatic_field_to_heat_triangle_2d",
        electrostatic_result,
        %{"seed_model" => heat_seed_model} = config
      )
      when is_map(electrostatic_result) and is_map(heat_seed_model) and is_map(config) do
    with {:ok, bridge_contract} <- resolve_electrostatic_to_heat_bridge_contract(config) do
      WorkflowOperatorBridgeRuntime.bridge_electrostatic_result_to_heat_plane_triangle_model(
        electrostatic_result,
        heat_seed_model,
        bridge_contract
      )
    end
  end

  def run_transform_operator(
        "bridge.magnetostatic_field_to_heat_quad_2d",
        magnetostatic_result,
        %{"seed_model" => heat_seed_model} = config
      )
      when is_map(magnetostatic_result) and is_map(heat_seed_model) and is_map(config) do
    with {:ok, bridge_contract} <- resolve_magnetostatic_to_heat_bridge_contract(config) do
      WorkflowOperatorBridgeRuntime.bridge_magnetostatic_result_to_heat_plane_quad_model(
        magnetostatic_result,
        heat_seed_model,
        bridge_contract
      )
    end
  end

  def run_transform_operator("transform.compose_diagnostics_bundle", payload, config),
    do: WorkflowSummaryRuntime.compose_diagnostics_bundle(payload, config)

  def run_transform_operator("transform.evaluate_diagnostics_bundle_guard", payload, config),
    do: WorkflowSummaryRuntime.evaluate_diagnostics_bundle_guard(payload, config)

  def run_transform_operator("transform.first_available", payload, _config), do: {:ok, payload}

  # The scheduler only runs this node when both ports are present. A false
  # condition's selected artifact is still a valid signal.
  def run_transform_operator("transform.pass_when", %{"value" => value, "gate" => _} = inputs, _)
      when map_size(inputs) == 2,
      do: {:ok, value}

  def run_transform_operator("transform.pass_when", _, _),
    do: {:error, :invalid_pass_when_inputs}

  def run_transform_operator("transform.build_quality_parameter_sweep_plan", payload, config),
    do: WorkflowQualityObjectiveRuntime.build_quality_parameter_sweep_plan(payload, config)

  def run_transform_operator("transform.materialize_quality_sweep_expansion", payload, config),
    do: WorkflowQualityObjectiveRuntime.materialize_quality_sweep_expansion(payload, config)

  def run_transform_operator("transform.expand_parameter_sweep", payload, config),
    do: WorkflowParameterSweepRuntime.expand_parameter_sweep(payload, config)

  def run_transform_operator("transform.compose_quality_execution_batch", payload, config),
    do: WorkflowQualityObjectiveRuntime.compose_quality_execution_batch(payload, config)

  def run_transform_operator(operator_id, payload, nil) when is_map(payload),
    do: run_transform_operator(operator_id, payload, %{})

  def run_transform_operator(operator_id, payload, config) when is_map(payload) do
    case operator_id do
      "transform.merge_summary_pair" ->
        WorkflowReportingRuntime.merge_summary_pair(payload, config || %{})

      "transform.compare_summary_pair" ->
        WorkflowReportingRuntime.compare_summary_pair(payload, config || %{})

      "transform.aggregate_summary_collection" ->
        WorkflowReportingRuntime.aggregate_summary_collection(payload, config || %{})

      "transform.normalize_summary_fields" when is_map(config) ->
        WorkflowReportingRuntime.normalize_summary_fields(payload, config)

      "transform.select_best_summary" when is_map(config) ->
        WorkflowReportingRuntime.select_best_summary(payload, config)

      "transform.compose_quality_objective" when is_map(config) ->
        WorkflowQualityObjectiveRuntime.compose_quality_objective(payload, config)

      "transform.rank_quality_candidates" when is_map(config) ->
        WorkflowQualityObjectiveRuntime.rank_quality_candidates(payload, config)

      "transform.prepare_quality_next_round_request" when is_map(config) ->
        WorkflowQualityObjectiveRuntime.prepare_quality_next_round_request(payload, config)

      "transform.join_parameter_sweep_results" when is_map(config) ->
        WorkflowParameterSweepRuntime.join_parameter_sweep_results(payload, config)

      "transform.summarize_parameter_sweep" when is_map(config) ->
        WorkflowParameterSweepRuntime.summarize_parameter_sweep(payload, config)

      "transform.score_parameter_sweep" when is_map(config) ->
        WorkflowParameterSweepRuntime.score_parameter_sweep(payload, config)

      "transform.evaluate_material_margins" when is_map(config) ->
        WorkflowMaterialRuntime.evaluate_material_margins(payload, config)

      "transform.compose_material_study_envelope" when is_map(config) ->
        WorkflowMaterialRuntime.compose_material_study_envelope(payload, config)

      "transform.rank_material_candidates" when is_map(config) ->
        WorkflowMaterialRuntime.rank_material_candidates(payload, config)

      "transform.validate_material_card" when is_map(config) ->
        WorkflowMaterialRuntime.validate_material_card(payload, config)

      "transform.validate_material_card_batch" when is_map(config) ->
        WorkflowMaterialRuntime.validate_material_card_batch(payload, config)

      "transform.build_material_card_candidate_summaries" when is_map(config) ->
        WorkflowMaterialRuntime.build_material_card_candidate_summaries(payload, config)

      "transform.explain_material_card_screening" when is_map(config) ->
        WorkflowMaterialRuntime.explain_material_card_screening(payload, config)

      "transform.estimate_material_fatigue_life" when is_map(config) ->
        WorkflowMaterialRuntime.estimate_material_fatigue_life(payload, config)

      "transform.evaluate_material_thermal_shock" when is_map(config) ->
        WorkflowMaterialRuntime.evaluate_material_thermal_shock(payload, config)

      "transform.score_material_candidates" when is_map(config) ->
        WorkflowMaterialRuntime.score_material_candidates(payload, config)

      "transform.plan_material_experiments" when is_map(config) ->
        WorkflowMaterialRuntime.plan_material_experiments(payload, config)

      "transform.analyze_material_experiment_results" when is_map(config) ->
        WorkflowMaterialRuntime.analyze_material_experiment_results(payload, config)

      "transform.decide_material_iteration" when is_map(config) ->
        WorkflowMaterialRuntime.decide_material_iteration(payload, config)

      "transform.prepare_material_next_round_request" when is_map(config) ->
        WorkflowMaterialRuntime.prepare_material_next_round_request(payload, config)

      "transform.build_material_exploration_snapshot" when is_map(config) ->
        WorkflowMaterialRuntime.build_material_exploration_snapshot(payload, config)

      "transform.extract_material_pareto_frontier" when is_map(config) ->
        WorkflowMaterialRuntime.extract_material_pareto_frontier(payload, config)

      "transform.compose_diagnostics_report_payload" when is_map(config) ->
        WorkflowBundleRuntime.compose_diagnostics_report_payload(payload, config)

      "transform.select_focus_payload" when is_map(config) ->
        WorkflowBundleRuntime.select_focus_payload(payload, config)

      "transform.compose_focus_chain_input" when is_map(config) ->
        WorkflowBundleRuntime.compose_focus_chain_input(payload, config)

      "transform.compose_focus_bridge_request" when is_map(config) ->
        WorkflowBundleRuntime.compose_focus_bridge_request(payload, config)

      "transform.resolve_focus_bridge_execution" when is_map(config) ->
        WorkflowBundleRuntime.resolve_focus_bridge_execution(payload, config)

      "transform.execute_focus_bridge_execution" when is_map(config) ->
        execute_focus_bridge_execution(payload, config)

      "transform.evaluate_thermal_guard" when is_map(config) ->
        WorkflowThermalRuntime.evaluate_thermal_guard(payload, config)

      "transform.evaluate_electrostatic_guard" when is_map(config) ->
        WorkflowElectrostaticRuntime.evaluate_electrostatic_guard(payload, config)

      "transform.evaluate_magnetostatic_guard" when is_map(config) ->
        KyuubikiWeb.WorkflowMagnetostaticRuntime.evaluate_magnetostatic_guard(payload, config)

      "transform.evaluate_cfd_guard" when is_map(config) ->
        WorkflowCfdRuntime.evaluate_cfd_guard(payload, config)

      "transform.validate_electrostatic_heat_bridge" when is_map(config) ->
        WorkflowBridgeIntegrityRuntime.validate_electrostatic_heat_bridge(payload, config)

      "transform.benchmark_coupled_heat_pair" when is_map(config) ->
        WorkflowThermalRuntime.benchmark_coupled_heat_pair(payload, config)

      "transform.benchmark_electrostatic_pair" when is_map(config) ->
        WorkflowElectrostaticRuntime.benchmark_electrostatic_pair(payload, config)

      "transform.benchmark_magnetostatic_pair" when is_map(config) ->
        KyuubikiWeb.WorkflowMagnetostaticRuntime.benchmark_magnetostatic_pair(payload, config)

      "transform.benchmark_cfd_pair" when is_map(config) ->
        WorkflowCfdRuntime.benchmark_cfd_pair(payload, config)

      "transform.validate_heat_thermo_bridge" when is_map(config) ->
        WorkflowBridgeIntegrityRuntime.validate_heat_thermo_bridge(payload, config)

      _ ->
        maybe_run_domain_runtime(operator_id, payload, config)
    end
  end

  def run_transform_operator(operator_id, _payload, _config),
    do: {:error, {:unsupported_workflow_transform_operator, operator_id}}

  defp maybe_run_domain_runtime(operator_id, payload, config) when is_map(config) do
    cond do
      operator_id in WorkflowDomainQualityRuntime.supported_operator_ids() ->
        WorkflowDomainQualityRuntime.score(operator_id, payload, config)

      operator_id in WorkflowDomainDecisionRuntime.supported_guard_operator_ids() ->
        WorkflowDomainDecisionRuntime.evaluate_guard(operator_id, payload, config)

      operator_id in WorkflowDomainDecisionRuntime.supported_benchmark_operator_ids() ->
        WorkflowDomainDecisionRuntime.benchmark_pair(operator_id, payload, config)

      true ->
        {:error, {:unsupported_workflow_transform_operator, operator_id}}
    end
  end

  defp maybe_run_domain_runtime(operator_id, _payload, _config),
    do: {:error, {:unsupported_workflow_transform_operator, operator_id}}

  defp execute_focus_bridge_execution(payload, config) do
    with {:ok, execution} <- WorkflowBundleRuntime.resolve_focus_bridge_execution(payload, config),
         operator_id when is_binary(operator_id) <- Map.get(execution, "operator_id"),
         %{} = bridge_payload <- Map.get(execution, "bridge_payload"),
         %{} = bridge_config <- Map.get(execution, "bridge_config"),
         {:ok, bridge_result} <-
           run_transform_operator(operator_id, bridge_payload, bridge_config) do
      {:ok,
       %{
         "result_contract" => "kyuubiki.workflow_focus_bridge_result/v1",
         "result_kind" => "focus_bridge_result",
         "operator_id" => operator_id,
         "bridge_result" => bridge_result,
         "execution_payload" => execution,
         "metric_id" => Map.get(execution, "metric_id"),
         "focus_value" => Map.get(execution, "focus_value"),
         "bridge_payload_source" => Map.get(execution, "bridge_payload_source")
       }}
    else
      {:error, reason} -> {:error, reason}
      _ -> {:error, :invalid_focus_bridge_execution}
    end
  end

  def run_extract_operator("extract.field_statistics", payload, config),
    do: WorkflowReportingRuntime.extract_field_statistics(payload, config)

  def run_extract_operator("extract.field_hotspots", payload, config),
    do: WorkflowReportingRuntime.extract_field_hotspots(payload, config)

  def run_extract_operator(operator_id, payload, config) when is_map(payload) do
    case operator_id do
      "extract.result_summary" ->
        WorkflowReportingRuntime.extract_result_summary(payload, config || %{})

      "extract.electrostatic_result_diagnostics" ->
        WorkflowElectrostaticRuntime.extract_electrostatic_result_diagnostics(
          payload,
          config
        )

      "extract.electrostatic_peak_field" ->
        WorkflowReportingRuntime.extract_electrostatic_peak_field(payload, config || %{})

      "extract.magnetostatic_result_diagnostics" ->
        KyuubikiWeb.WorkflowMagnetostaticRuntime.extract_magnetostatic_result_diagnostics(
          payload,
          config
        )

      "extract.magnetostatic_peak_field" ->
        KyuubikiWeb.WorkflowPeakRuntime.extract_magnetostatic_peak_field(payload, config || %{})

      "extract.stokes_flow_result_diagnostics" ->
        WorkflowCfdRuntime.extract_stokes_flow_result_diagnostics(payload, config || %{})

      "extract.thermal_result_diagnostics" ->
        WorkflowReportingRuntime.extract_thermal_result_diagnostics(payload, config)

      "extract.heat_peak_flux" ->
        WorkflowReportingRuntime.extract_heat_peak_flux(payload, config || %{})

      "extract.thermo_result_diagnostics" ->
        WorkflowReportingRuntime.extract_thermo_result_diagnostics(payload, config)

      "extract.thermo_peak_response" ->
        WorkflowReportingRuntime.extract_thermo_peak_response(payload, config || %{})

      "extract.bridge_integrity_diagnostics" ->
        WorkflowBridgeIntegrityRuntime.extract_bridge_integrity_diagnostics(
          payload,
          config || %{}
        )

      _ ->
        {:error, {:unsupported_workflow_extract_operator, operator_id}}
    end
  end

  def run_extract_operator(operator_id, _payload, _config),
    do: {:error, {:unsupported_workflow_extract_operator, operator_id}}

  def run_export_operator(operator_id, payload, config) when is_map(payload) do
    case operator_id do
      "export.summary_json" ->
        WorkflowReportingRuntime.export_summary_json(payload)

      "export.summary_csv" ->
        WorkflowReportingRuntime.export_summary_csv(payload, config || %{})

      "export.alert_markdown" ->
        WorkflowReportingRuntime.export_alert_markdown(payload, config || %{})

      "export.diagnostics_bundle_markdown" ->
        WorkflowReportingRuntime.export_diagnostics_bundle_markdown(payload, config || %{})

      _ ->
        {:error, {:unsupported_workflow_export_operator, operator_id}}
    end
  end

  def run_export_operator(operator_id, _payload, _config),
    do: {:error, {:unsupported_workflow_export_operator, operator_id}}

  defp solve_runtime_client do
    Application.get_env(:kyuubiki_web, __MODULE__, [])
    |> Keyword.get(:solve_runtime_client, AgentClient)
  end

  defp dispatch_solve_operator(method, payload, node, on_progress, opts) when is_atom(method) do
    client = solve_runtime_client()
    routing_opts = Keyword.merge(solve_routing_opts(node), Keyword.take(opts, [:before_dispatch]))
    _ = Code.ensure_loaded(client)

    cond do
      function_exported?(client, :request, 4) ->
        client.request(Atom.to_string(method), payload, on_progress, routing_opts)

      function_exported?(client, method, 1) ->
        with :ok <- Keyword.get(opts, :before_dispatch, fn -> :ok end).(),
             do: apply(client, method, [payload])

      true ->
        {:error, {:unsupported_workflow_solve_method, Atom.to_string(method)}}
    end
  end

  defp solve_routing_opts(node) do
    context = Map.get(node, "orchestration_context", %{})

    [
      required_capabilities:
        node
        |> Map.get("required_capabilities", [])
        |> normalize_routing_values(),
      placement_tags:
        node
        |> Map.get("placement_tags", [])
        |> normalize_routing_values(),
      orchestration: normalize_orchestration_context(context)
    ]
    |> maybe_put_job_id(context)
    |> maybe_put_replay_policy(node)
  end

  defp maybe_put_replay_policy(opts, node) do
    policy =
      case Map.fetch(node, "retry_safety") do
        :error -> Map.fetch(node, "replay_safety")
        found -> found
      end

    case policy do
      {:ok, value} ->
        opts
        |> Keyword.put(:retry_safety, value)
        |> Keyword.put(:replay_checkpoint, Map.get(node, "replay_checkpoint"))

      :error ->
        opts
    end
  end

  defp normalize_routing_values(values) when is_list(values) do
    values
    |> Enum.filter(&is_binary/1)
    |> Enum.reject(&(&1 == ""))
    |> Enum.uniq()
  end

  defp normalize_routing_values(_values), do: []

  defp normalize_orchestration_context(%{} = context) do
    %{}
    |> put_orchestration_value(:control_mode, Map.get(context, "control_mode"))
    |> put_orchestration_value(:orch_id, Map.get(context, "orch_id"))
    |> put_orchestration_value(:orch_session_id, Map.get(context, "orch_session_id"))
    |> put_orchestration_value(:cluster_id, Map.get(context, "cluster_id"))
  end

  defp normalize_orchestration_context(_context), do: %{}

  defp put_orchestration_value(context, _key, nil), do: context

  defp put_orchestration_value(context, key, value) when is_binary(value),
    do: Map.put(context, key, value)

  defp put_orchestration_value(context, _key, _value), do: context

  defp maybe_put_job_id(opts, %{"job_id" => job_id})
       when is_binary(job_id) and job_id != "",
       do: Keyword.put(opts, :job_id, job_id)

  defp maybe_put_job_id(opts, _context), do: opts

  defp resolve_electrostatic_to_heat_bridge_contract(config),
    do: WorkflowOperatorBridgeRuntime.resolve_electrostatic_to_heat_bridge_contract(config)

  defp resolve_magnetostatic_to_heat_bridge_contract(config),
    do: WorkflowOperatorBridgeRuntime.resolve_magnetostatic_to_heat_bridge_contract(config)

  defp resolve_heat_to_thermo_bridge_contract(config),
    do: WorkflowOperatorHeatBridgeRuntime.resolve_heat_to_thermo_bridge_contract(config)
end
