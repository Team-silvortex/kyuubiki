defmodule KyuubikiWeb.StudySessions do
  @moduledoc "Host-neutral, opt-in segments of one asynchronous composite workflow."

  alias KyuubikiWeb.{AnalysisJobSupport, WorkflowGraphPreflight, WorkflowGraphResponse}

  alias KyuubikiWeb.Orchestra.{
    StudySession,
    WorkflowJobRunner,
    WorkflowRecoveryCoordinator,
    WorkflowRecoveryStore
  }

  alias KyuubikiWeb.Storage.FailureBoundary

  def start(%{"graph" => %{} = graph, "input_artifacts" => %{} = inputs} = params) do
    with :ok <- WorkflowGraphPreflight.validate(graph, inputs),
         {:ok, job_context} <- AnalysisJobSupport.derive_job_context(params),
         attrs <- AnalysisJobSupport.new_job_attrs(job_context),
         {:ok, seed} <- StudySession.new(params, attrs, graph),
         id <- seed["session_id"],
         context <- WorkflowJobRunner.orchestration_context_from_params(params),
         {:ok, _job} <-
           WorkflowJobRunner.admit(
             %{attrs | job_id: id},
             graph,
             inputs,
             context
             |> Map.put("study_session", seed)
             |> Map.put(
               "study_incarnation",
               Base.encode16(:crypto.strong_rand_bytes(16), case: :lower)
             ),
             WorkflowGraphResponse.normalize_options(%{"response_mode" => "full"})
           ),
         {:ok, _runner} <- WorkflowJobRunner.start(id) do
      read(id)
    end
  end

  def start(_), do: {:error, :invalid_study_session}

  def advance(id, request) when is_map(request) do
    with true <- StudySession.valid_id?(id),
         :ok <- await_retirement(id),
         {:ok, _runner} <- WorkflowRecoveryCoordinator.advance(id, request) do
      read(id)
    else
      false -> {:error, :invalid_study_session}
      error -> error
    end
  end

  def advance(_, _), do: {:error, :invalid_study_session}

  # The pause can be read between the durable write and the runner's exit.
  # Wait outside the coordinator, before (never after) our one fenced claim.
  defp await_retirement(id) do
    with {:ok, pid} <- WorkflowJobRunner.running(id),
         {:ok, %{status: :paused}} <-
           FailureBoundary.run(fn -> KyuubikiWeb.Jobs.Store.get(id) end) do
      ref = Process.monitor(pid)

      receive do
        {:DOWN, ^ref, :process, ^pid, _} -> :ok
      after
        500 ->
          Process.demonitor(ref, [:flush])
          {:error, :study_session_conflict}
      end
    else
      :error -> :ok
      {:error, _} = error -> error
      _ -> {:error, :study_session_conflict}
    end
  end

  def read(id) do
    FailureBoundary.run(fn ->
      with true <- StudySession.valid_id?(id),
           {:ok, _, recovery} <- WorkflowRecoveryStore.fetch_runtime(id) do
        StudySession.snapshot(recovery, id)
      else
        _ -> {:error, :study_session_not_found}
      end
    end)
  end
end
