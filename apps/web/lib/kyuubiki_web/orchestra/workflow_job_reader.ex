defmodule KyuubikiWeb.Orchestra.WorkflowJobReader do
  @moduledoc """
  Reads job eligibility and the corresponding recovery record. These are
  observations, not claims: writes still compare both snapshots under lease.
  """

  require KyuubikiWeb.Jobs.Lifecycle, as: Lifecycle

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.{LeaseStore, WorkflowRecoveryRecord}

  def active_job(id), do: fetch_job(id, :active)
  def open_job(id), do: fetch_job(id, :open)

  defp fetch_job(id, scope) do
    case Store.get(id) do
      {:ok, %{status: status} = job}
      when Lifecycle.active?(status) or (scope == :open and Lifecycle.open?(status)) ->
        {:ok, job}

      {:ok, job} ->
        {:error, {:workflow_job_terminal, job.status}}

      :error ->
        {:error, {:job_not_found, id}}
    end
  end

  def recovery_snapshot(id, lease) do
    LeaseStore.with_lease(lease, fn -> active_snapshot(id) end)
  end

  def active_snapshot(id) do
    with {:ok, job} <- active_job(id) do
      case fetch_runtime(id) do
        {:ok, runtime, recovery} -> {:ok, job, runtime, recovery}
        {:legacy_workflow, runtime} -> {:legacy_workflow, job, runtime}
        error -> error
      end
    end
  end

  def now_terminal?(%{job_id: id, created_at: created}) do
    match?(
      {:ok, %{created_at: ^created, status: status}} when Lifecycle.terminal?(status),
      Store.get(id)
    )
  end

  def fetch_runtime(id) do
    case AnalysisResultStore.get(id) do
      {:ok, runtime} when is_map(runtime) ->
        case runtime[WorkflowRecoveryRecord.internal_key()] do
          %{} = recovery -> {:ok, runtime, recovery}
          _ -> if is_binary(runtime["workflow_id"]), do: {:legacy_workflow, runtime}, else: :error
        end

      {:error, _} = error ->
        error

      _ ->
        :error
    end
  end
end
