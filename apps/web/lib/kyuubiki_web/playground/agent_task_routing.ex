defmodule KyuubikiWeb.Playground.AgentTaskRouting do
  @moduledoc false
  alias KyuubikiWeb.Orchestra.OperatorTaskExecutionSummary
  alias KyuubikiWeb.Orchestra.OperatorTaskIR

  @control_opts [
    :job_id,
    :queue_timeout_ms,
    :request_timeout_ms,
    :retry_safety,
    :orchestration,
    :before_dispatch,
    :on_dispatch_reserved
  ]

  # The raw RPC entry point has caller-owned retry and job options, but cannot
  # opt out of IR validation or select a peer without the required runtime.
  def for_rpc("run_operator_task_ir", %{"task_ir" => task} = params, opts) do
    with {:ok, _} <- OperatorTaskExecutionSummary.verify_for_dispatch(task),
         {:ok, opts} <- constrain(opts, OperatorTaskIR.agent_routing_opts(task)) do
      {:ok, maybe_require_operator_package_runtime(opts, task, params["mode"])}
    end
  end

  def for_rpc("run_operator_task_ir", _, _), do: {:error, :missing_task_ir}
  def for_rpc(_, _, opts), do: {:ok, opts}

  def for_task(task_ir, opts) do
    task_ir
    |> OperatorTaskIR.agent_routing_opts()
    |> Keyword.merge(control_opts(opts))
    |> maybe_require_operator_package_runtime(task_ir, Keyword.get(opts, :mode))
  end

  # Capabilities are all required, whereas placement tags are alternatives.
  # An empty tag list means unrestricted, not an impossible intersection.
  defp constrain(opts, requirements) do
    tags = values(opts[:placement_tags])
    allowed = values(requirements[:placement_tags])
    common = if tags == [], do: allowed, else: Enum.filter(tags, &(&1 in allowed))

    if tags != [] and allowed != [] and common == [] do
      {:error, :operator_task_placement_conflict}
    else
      capabilities =
        values(opts[:required_capabilities]) ++ values(requirements[:required_capabilities])

      {:ok,
       Keyword.merge(opts,
         required_capabilities: Enum.uniq(capabilities),
         placement_tags: if(allowed == [], do: tags, else: common)
       )}
    end
  end

  defp values(items) when is_list(items), do: Enum.filter(items, &(is_binary(&1) and &1 != ""))
  defp values(_), do: []

  # Only an omitted policy inherits the IR default. DistributedRecovery decides
  # whether the supplied checkpoint permits replay after a transport failure.
  defp control_opts(opts) do
    if Keyword.get(opts, :retry_safety) in [:checkpointed, "checkpointed"],
      do: Keyword.take(opts, [:replay_checkpoint | @control_opts]),
      else: Keyword.take(opts, @control_opts)
  end

  defp maybe_require_operator_package_runtime(routing_opts, task_ir, mode)
       when mode in [:execute, "execute"] do
    unbundled_native? =
      get_in(task_ir, ["runtime_hints", "execution_mode"]) == "agent_native" and
        get_in(task_ir, ["runtime_hints", "agent_fetchable"]) == false and
        get_in(task_ir, ["execution_program", "package_ref"]) in [nil, ""]

    if unbundled_native?,
      do: routing_opts,
      else: Keyword.put(routing_opts, :requires_operator_package_runtime, true)
  end

  defp maybe_require_operator_package_runtime(routing_opts, _task_ir, _mode), do: routing_opts
end
