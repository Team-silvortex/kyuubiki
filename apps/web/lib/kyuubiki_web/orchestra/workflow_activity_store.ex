defmodule KyuubikiWeb.Orchestra.WorkflowActivityStore do
  @moduledoc false

  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.{LeaseStore, WorkflowJobReader, WorkflowRecoveryRecord}
  alias KyuubikiWeb.Storage.WorkflowActivityReader

  def touch(job_id, claim, node_id, lease, persist?) do
    LeaseStore.with_lease(lease, fn ->
      with {:ok, job} <- WorkflowJobReader.active_job(job_id),
           {:ok, recovery} <- WorkflowActivityReader.read(job_id),
           true <- WorkflowRecoveryRecord.fenced?(recovery, claim) do
        if persist? do
          # Activity cannot complete a node or reset its execution deadline.
          case Store.apply_progress_if_current(
                 %{
                   job_id: job_id,
                   stage: Atom.to_string(job.status),
                   progress: job.progress,
                   iteration: job.iteration,
                   message: "workflow node #{node_id} active"
                 },
                 job
               ) do
            {:ok, _job} -> :ok
            error -> error
          end
        else
          :ok
        end
      else
        false -> {:error, :stale_workflow_execution_claim}
        error -> error
      end
    end)
  end
end
