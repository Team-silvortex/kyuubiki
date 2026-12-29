defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryStore do
  @moduledoc "Fenced publication of workflow claims, handoffs and retirement."

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.{LeaseStore, StudySession, WorkflowRecoveryEnvelope}
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard, as: DispatchGuard

  @open ~w(queued preprocessing partitioning solving postprocessing paused)a

  def park(job_id, claim, json, receipts, lease) do
    LeaseStore.with_lease(lease, fn ->
      with {:ok, %{status: :solving} = job} <- active_job(job_id),
           {:ok, runtime, recovery} <- fetch_runtime(job_id),
           true <- WorkflowRecoveryEnvelope.fenced?(recovery, claim),
           :ok <- WorkflowRecoveryEnvelope.verify(recovery),
           {:ok, saved} <- StudySession.pause(recovery, json, receipts),
           parked <- WorkflowRecoveryEnvelope.transition(saved, "paused"),
           :ok <- WorkflowRecoveryEnvelope.verify(parked) do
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

  def put_claim(job_id, runtime, recovery, lease) do
    LeaseStore.with_lease(lease, fn ->
      with {:ok, job} <- active_job(job_id) do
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
      end
    end)
  end

  def cancel_recovery(job_id) do
    case active_job(job_id) do
      {:ok, job} ->
        attrs = %{
          stage: "cancelled",
          progress: job.progress,
          message: "job cancelled by operator"
        }

        case fetch_runtime(job_id) do
          {:ok, runtime, recovery} ->
            cancelled = WorkflowRecoveryEnvelope.transition(recovery, "cancelled")
            update_recovery(job, runtime, cancelled, attrs)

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

  def block_recovery(job_id, reason, lease, runtime) do
    recovery = runtime[WorkflowRecoveryEnvelope.internal_key()]

    blocked =
      WorkflowRecoveryEnvelope.transition(recovery, "recovery_blocked", %{
        "reason" => format_reason(reason),
        "next_action" => DispatchGuard.next_action(reason)
      })

    # A refusal belongs to the checked snapshot, never a replacement read after validation.
    LeaseStore.with_lease(lease, fn ->
      with {:ok, job} <- active_job(job_id),
           :ok <-
             update_recovery(job, runtime, blocked, %{
               stage: "failed",
               progress: 1.0,
               message: "workflow recovery blocked: #{format_reason(reason)}"
             }) do
        {:error, normalize_block_reason(reason)}
      end
    end)
  end

  def fetch_runtime(job_id) do
    case AnalysisResultStore.get(job_id) do
      {:ok, runtime} when is_map(runtime) ->
        case Map.get(runtime, WorkflowRecoveryEnvelope.internal_key()) do
          recovery when is_map(recovery) ->
            {:ok, runtime, recovery}

          _ ->
            if is_binary(Map.get(runtime, "workflow_id")),
              do: {:legacy_workflow, runtime},
              else: :error
        end

      _ ->
        :error
    end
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

  defp active_job(job_id) do
    case Store.get(job_id) do
      {:ok, %{status: status} = job} when status in @open -> {:ok, job}
      {:ok, job} -> {:error, {:workflow_job_terminal, job.status}}
      :error -> {:error, {:job_not_found, job_id}}
    end
  end

  defp normalize_block_reason({:workflow_replay_blocked, safety}),
    do: {:workflow_replay_blocked, safety}

  defp normalize_block_reason(reason), do: {:workflow_recovery_blocked, reason}
  defp format_reason(reason) when is_atom(reason), do: Atom.to_string(reason)
  defp format_reason(reason), do: inspect(reason)
end
