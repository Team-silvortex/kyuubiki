defmodule KyuubikiWeb.Orchestra.WorkflowResume do
  @moduledoc """
  Boundary between explicit cross-job reuse and the ordinary fenced workflow lifecycle.
  Currently only the three-grid solid study supplies a reuse policy.
  """
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.{SolidGridResume, WorkflowRecoveryEnvelope}

  def context(context, %{"resume_from_job_id" => source}),
    do: Map.put(context, SolidGridResume.source_key(), source)

  def context(context, _), do: context

  def admit(runtime, attrs, context) do
    case Map.fetch(context, SolidGridResume.source_key()) do
      :error ->
        {:ok, runtime}

      {:ok, source} ->
        key = WorkflowRecoveryEnvelope.internal_key()

        with {:ok, execution} <- WorkflowRecoveryEnvelope.execution(runtime[key]),
             {:ok, _prefix} <- SolidGridResume.prepare(attrs, execution),
             do: {:ok, put_in(runtime, [key, "resumed_from_job_id"], source)}
    end
  end

  def execution(job_id, %{"orchestration_context" => context} = envelope) do
    key = SolidGridResume.source_key()

    if Map.has_key?(context, key) do
      # The source may have been removed since admission. Reload under the new claim.
      with {:ok, job} <- Store.get(job_id),
           {:ok, prefix} <- SolidGridResume.prepare(job, envelope) do
        {:ok, Map.delete(context, key), SolidGridResume.resolver(prefix)}
      else
        _ -> {:error, :solid_grid_resume_unavailable_or_mismatched}
      end
    else
      {:ok, context, nil}
    end
  end

  defdelegate retain(ended, original, job), to: SolidGridResume

  def public_metadata(recovery) do
    recovery
    |> Map.take(["resumed_from_job_id"])
    |> Map.put("resumable_solid_grids", SolidGridResume.summary(recovery))
  end
end
