defmodule KyuubikiWeb.AnalysisResultMutation do
  @moduledoc false

  alias KyuubikiWeb.Jobs.Job
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope

  @internal WorkflowRecoveryEnvelope.internal_key()
  @terminal_jobs [:completed, :failed, :cancelled]
  @terminal_recovery ["completed", "failed", "cancelled", "recovery_blocked"]
  @binding [:project_id, :model_version_id, :simulation_case_id]

  # A note is ordinary job metadata; moving a bound study to another
  # project/version would silently detach the job from its execution envelope.
  def update_metadata(job, attrs, fetch) do
    with {:ok, updated} <- Job.update_metadata(job, attrs) do
      if Map.take(updated, @binding) == Map.take(job, @binding) do
        {:ok, updated}
      else
        case fetch.() do
          {:ok, %{@internal => %{"study_session" => %{}}}} ->
            {:error, :study_session_identity_is_read_only}

          {:error, _} = error ->
            error

          _ ->
            {:ok, updated}
        end
      end
    end
  end

  def prepare(%Job{} = job, current, action) do
    with :ok <- mutable?(job, current),
         :ok <- preserve_study(current, action),
         :ok <- validate_action(action) do
      case action do
        :delete -> {:ok, current}
        {:replace, replacement} -> {:ok, preserve_identity(current, replacement)}
      end
    end
  end

  defp preserve_study(%{@internal => %{"study_session" => %{}}}, {:replace, _}),
    do: {:error, :study_session_result_is_read_only}

  defp preserve_study(_, _), do: :ok

  defp mutable?(job, current) do
    internal? = Map.has_key?(current, @internal) or Map.has_key?(current, :_workflow_recovery)
    recovery = Map.get(current, @internal, Map.get(current, :_workflow_recovery))

    workflow? =
      internal? or is_binary(Map.get(current, "workflow_id", Map.get(current, :workflow_id)))

    terminal? = is_map(recovery) and Map.get(recovery, "state") in @terminal_recovery

    if workflow? and (job.status not in @terminal_jobs or (internal? and not terminal?)),
      do: {:error, :active_workflow_result_is_read_only},
      else: :ok
  end

  defp validate_action(:delete), do: :ok

  defp validate_action({:replace, replacement}) do
    if Map.has_key?(replacement, @internal) or Map.has_key?(replacement, :_workflow_recovery),
      do: {:error, :workflow_recovery_metadata_is_read_only},
      else: :ok
  end

  defp preserve_identity(current, replacement) do
    keys = [@internal, :_workflow_recovery, "workflow_id", :workflow_id]
    identity = Map.take(current, keys)

    # Ordinary solver results may also contain public recovery data. Only an
    # actual workflow identity makes that field a derived coordinator summary.
    workflow? =
      Enum.any?([@internal, :_workflow_recovery], &Map.has_key?(identity, &1)) or
        is_binary(Map.get(identity, "workflow_id", Map.get(identity, :workflow_id)))

    if workflow?,
      do: replacement |> Map.drop(keys ++ ["recovery", :recovery]) |> Map.merge(identity),
      else: replacement
  end
end
