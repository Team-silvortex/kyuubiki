defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryStore do
  @moduledoc "Fenced publication of workflow claims, handoffs and retirement."

  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.WorkflowJobReader
  alias KyuubikiWeb.Orchestra.{LeaseStore, WorkflowRecoveryEnvelope, WorkflowRecoveryRecord}
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard, as: DispatchGuard

  def park(job_id, claim, json, receipts, lease) do
    LeaseStore.with_lease(lease, fn ->
      with {:ok, %{status: :solving} = job} <- WorkflowJobReader.open_job(job_id),
           {:ok, runtime, recovery} <- WorkflowJobReader.fetch_runtime(job_id),
           true <- WorkflowRecoveryEnvelope.fenced?(recovery, claim),
           {:ok, parked} <- WorkflowRecoveryRecord.park(recovery, json, receipts) do
        count = length(receipts)

        update_recovery(job, runtime, parked, %{
          stage: :paused,
          iteration: count,
          progress: max(job.progress, min(count / parked["study_session"]["total_nodes"], 0.98)),
          message: "study session paused after #{count} nodes"
        })
      else
        {:error, _} = error -> error
        _ -> {:error, :stale_workflow_execution_claim}
      end
    end)
  end

  def put_claim(job, runtime, recovery, lease) do
    LeaseStore.with_lease(lease, fn ->
      case {job.status, recovery["study_session"]} do
        {:paused, %{"project_id" => project, "model_version_id" => model}}
        when project == job.project_id and model == job.model_version_id ->
          update_recovery(job, runtime, recovery, %{
            stage: :solving,
            message: "study session resumed"
          })

        {:paused, _} ->
          {:error, :study_session_conflict}

        _ ->
          update_recovery(job, runtime, recovery)
      end
    end)
  end

  def cancel_recovery(job_id) do
    case WorkflowJobReader.open_job(job_id) do
      {:ok, job} ->
        attrs = %{
          stage: "cancelled",
          progress: job.progress,
          message: "job cancelled by operator"
        }

        case WorkflowJobReader.fetch_runtime(job_id) do
          {:ok, runtime, recovery} ->
            cancelled = WorkflowRecoveryEnvelope.transition(recovery, "cancelled")
            update_recovery(job, runtime, cancelled, attrs)

          {:error, _} = error ->
            error

          _ ->
            Store.apply_progress_if_current(Map.put(attrs, :job_id, job_id), job)
            |> progress_reply()
        end

      {:error, {:workflow_job_terminal, _status}} ->
        :ok

      error ->
        error
    end
  end

  def block_recovery(job, reason, lease, runtime) do
    recovery = runtime[WorkflowRecoveryEnvelope.internal_key()]

    blocked =
      WorkflowRecoveryEnvelope.transition(recovery, "recovery_blocked", %{
        "reason" => format_reason(reason),
        "next_action" => DispatchGuard.next_action(reason)
      })

    # A refusal belongs to the checked snapshot, never a replacement read after validation.
    LeaseStore.with_lease(lease, fn ->
      with :ok <-
             update_recovery(job, runtime, blocked, %{
               stage: "failed",
               progress: 1.0,
               message: "workflow recovery blocked: #{format_reason(reason)}"
             }) do
        {:error, normalize_block_reason(reason)}
      end
    end)
  end

  defp update_recovery(job, runtime, recovery, changes \\ %{}) do
    attrs =
      %{job_id: job.job_id, stage: job.status, progress: job.progress}
      |> Map.merge(changes)
      |> Map.put(:study_boundary, job.status == :paused or changes[:stage] == :paused)

    replacement = Map.put(runtime, WorkflowRecoveryEnvelope.internal_key(), recovery)
    Store.apply_progress_with_result(attrs, job, runtime, replacement) |> progress_reply()
  end

  defp progress_reply({:ok, _job}), do: :ok
  defp progress_reply(error), do: error

  defp normalize_block_reason({:workflow_replay_blocked, safety}),
    do: {:workflow_replay_blocked, safety}

  defp normalize_block_reason(reason), do: {:workflow_recovery_blocked, reason}
  defp format_reason(reason) when is_atom(reason), do: Atom.to_string(reason)
  defp format_reason(reason), do: inspect(reason)
end
