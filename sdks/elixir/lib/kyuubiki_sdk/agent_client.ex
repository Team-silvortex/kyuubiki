defmodule KyuubikiSdk.AgentClient do
  @moduledoc "High-level AI-oriented client over Kyuubiki session flows."

  alias KyuubikiSdk.Error
  alias KyuubikiSdk.Session
  alias KyuubikiSdk.WorkflowResults

  def run_study(session, solve_kind, payload, opts \\ []) do
    poll_interval = Keyword.get(opts, :poll_interval, 1_000)
    timeout = Keyword.get(opts, :timeout, 300_000)
    include_result = Keyword.get(opts, :include_result, true)

    with {:ok, outcome} <-
           Session.submit_and_wait(
             session,
             solve_kind,
             payload,
             poll_interval: poll_interval,
             timeout: timeout
           ) do
      build_run_outcome(session, outcome, include_result)
    end
  end

  def run_workflow_catalog(session, workflow_id, input_artifacts \\ %{}, opts \\ []) do
    poll_interval = Keyword.get(opts, :poll_interval, 1_000)
    timeout = Keyword.get(opts, :timeout, 300_000)
    include_result = Keyword.get(opts, :include_result, true)
    graph = Keyword.get(opts, :graph) || fetch_workflow_catalog_graph(session, workflow_id)

    with {:ok, outcome} <-
           Session.submit_workflow_catalog_and_wait(
             session,
             workflow_id,
             input_artifacts,
             poll_interval: poll_interval,
             timeout: timeout
           ) do
      build_run_outcome(session, outcome, include_result, graph)
    end
  end

  def run_workflow_graph(session, graph, input_artifacts \\ %{}, opts \\ []) do
    poll_interval = Keyword.get(opts, :poll_interval, 1_000)
    timeout = Keyword.get(opts, :timeout, 300_000)
    include_result = Keyword.get(opts, :include_result, true)

    with {:ok, outcome} <-
           Session.submit_workflow_graph_and_wait(
             session,
             graph,
             input_artifacts,
             poll_interval: poll_interval,
             timeout: timeout
           ) do
      build_run_outcome(session, outcome, include_result, graph)
    end
  end

  def fetch_job_bundle(session, job_id, opts \\ []) do
    include_result = Keyword.get(opts, :include_result, true)

    with {:ok, client} <- fetch_control_plane(session),
         {:ok, job} <- KyuubikiSdk.ControlPlaneClient.fetch_job(client, job_id),
         {:ok, result} <- read_result(client, job_id, include_result) do
      {:ok, %{job: job, result: result}}
    end
  end

  def browse_result_chunks(session, job_id, kind, opts \\ []) do
    with {:ok, client} <- fetch_control_plane(session) do
      KyuubikiSdk.ControlPlaneClient.fetch_result_chunk(
        client,
        job_id,
        kind,
        offset: Keyword.get(opts, :offset, 0),
        limit: Keyword.get(opts, :limit, 500)
      )
    end
  end

  def stream_result_chunks(session, job_id, kind, opts \\ []) do
    page_size = Keyword.get(opts, :page_size, 500)
    start_offset = Keyword.get(opts, :start_offset, 0)
    max_pages = Keyword.get(opts, :max_pages)

    Stream.resource(
      fn -> %{offset: start_offset, total: nil, pages: 0, done: is_integer(max_pages) and max_pages <= 0} end,
      fn
        %{done: true} = state ->
          {:halt, state}

        %{offset: offset, pages: pages} = state ->
          page_opts = [offset: offset, limit: page_size]

          case browse_result_chunks(session, job_id, kind, page_opts) do
            {:ok, page} ->
              returned = page["returned"]
              total = page["total"]

              if state.total != nil and total != state.total do
                raise Error.rpc("result total changed during scan", code: "result_shape")
              end
              next_pages = pages + 1

              done =
                returned <= 0 or offset + returned >= total or
                  (is_integer(max_pages) and next_pages >= max_pages)

              {[page], %{state | offset: offset + returned, total: total, pages: next_pages, done: done}}

            {:error, reason} ->
              raise reason
          end
      end,
      fn _state -> :ok end
    )
  end

  def run_study_with_retry(session, solve_kind, payload, opts \\ []) do
    policy = %{
      max_attempts: Keyword.get(opts, :max_attempts, 3),
      retry_on: MapSet.new(Keyword.get(opts, :retry_on, [:timeout, :transport])),
      backoff: Keyword.get(opts, :backoff, 1_000),
      multiplier: Keyword.get(opts, :backoff_multiplier, 2.0)
    }

    wait_opts = Keyword.take(opts, [:poll_interval, :timeout])

    if is_integer(policy.max_attempts) and policy.max_attempts > 0 do
      with {:ok, submitted} <- Session.submit_job(session, solve_kind, payload),
           {:ok, waited, retry} <-
             retry_read(fn -> Session.wait_for_job(session, submitted["job"]["job_id"], wait_opts) end,
                        {policy, 1, []}),
           outcome = Map.put(waited, :submitted, submitted),
           include_result = Keyword.get(opts, :include_result, true),
           {:ok, result, {_, attempt, errors}} <-
             retry_read(fn -> build_run_outcome(session, outcome, include_result) end, retry) do
        {:ok, Map.merge(result, %{attempt_count: attempt, attempts: Enum.reverse(errors)})}
      end
    else
      {:error, %Error{type: :validation, message: "max_attempts must be positive"}}
    end
  end

  def classify_failure(opts) when is_list(opts) do
    cond do
      error = Keyword.get(opts, :error) ->
        classify_error(error)

      terminal = Keyword.get(opts, :terminal) ->
        case get_in(terminal, ["job", "status"]) do
          "completed" -> :completed
          "failed" -> :failed
          "cancelled" -> :cancelled
          _ -> :pending
        end

      true ->
        :unknown
    end
  end

  defp read_result(client, job_id, true), do: KyuubikiSdk.ControlPlaneClient.fetch_result(client, job_id)
  defp read_result(_client, _job_id, false), do: {:ok, nil}

  defp build_run_outcome(session, outcome, include_result, workflow_graph \\ nil) do
    job = outcome.terminal["job"]
    with {:ok, client} <- fetch_control_plane(session),
         {:ok, result} <- read_result(client, job["job_id"], include_result and job["status"] == "completed") do
      {:ok, run_outcome(outcome, result, workflow_graph)}
    end
  end

  defp run_outcome(outcome, result, workflow_graph) do
    terminal = outcome[:terminal]
    submitted = outcome[:submitted]
    history = outcome[:history]

    {output_manifest, validated_outputs} =
      case {workflow_graph, result} do
        {graph, payload} when is_map(graph) and is_map(payload) ->
          case {WorkflowResults.build_output_manifest(graph), WorkflowResults.validate_result_against_graph(graph, payload)} do
            {{:ok, manifest}, {:ok, validated}} -> {manifest, validated}
            _ -> {nil, nil}
          end

        _ ->
          {nil, nil}
      end

    workflow_runtime =
      case result do
        payload when is_map(payload) ->
          case WorkflowResults.normalize_runtime(payload) do
            {:ok, runtime} -> runtime
            _ -> nil
          end

        _ ->
          nil
      end

    workflow_progression =
      case WorkflowResults.normalize_progression(history, result) do
        {:ok, progression} -> progression
        _ -> nil
      end

    %{
      submitted: submitted,
      terminal: terminal,
      history: history,
      result: result,
      workflow_runtime: workflow_runtime,
      workflow_progression: workflow_progression,
      output_manifest: output_manifest,
      validated_outputs: validated_outputs
    }
  end

  defp fetch_control_plane(%Session{control_plane: nil}), do: {:error, KyuubikiSdk.Error.transport("control plane client is not configured")}
  defp fetch_control_plane(%Session{control_plane: client}), do: {:ok, client}

  defp fetch_workflow_catalog_graph(session, workflow_id) do
    case fetch_control_plane(session) do
      {:ok, client} ->
        case KyuubikiSdk.ControlPlaneClient.fetch_workflow_catalog_workflow(client, workflow_id) do
          {:ok, %{"workflow" => %{"graph" => graph}}} when is_map(graph) -> graph
          _ -> nil
        end

      _ ->
        nil
    end
  end

  # A lost submit acknowledgement cannot prove that the job was never queued.
  defp retry_read(read, {policy, attempt, errors} = retry) do
    case read.() do
      {:ok, value} ->
        {:ok, value, retry}

      {:error, %Error{code: code}} = error when code in ["job_identity", "result_shape"] ->
        error

      {:error, reason} = error ->
        classification = classify_error(reason)

        if attempt < policy.max_attempts and MapSet.member?(policy.retry_on, classification) do
          failure = %{attempt: attempt, classification: classification, message: Exception.message(reason)}
          Process.sleep(policy.backoff)
          next = %{policy | backoff: round(policy.backoff * policy.multiplier)}
          retry_read(read, {next, attempt + 1, [failure | errors]})
        else
          error
        end
    end
  end

  defp classify_error(%Error{type: :timeout}), do: :timeout
  defp classify_error(%Error{type: :transport}), do: :transport
  defp classify_error(%Error{type: :rpc}), do: :rpc
  defp classify_error(%Error{type: :http, status_code: 401}), do: :auth
  defp classify_error(%Error{type: :http, status_code: 403}), do: :auth
  defp classify_error(%Error{type: :http, status_code: 404}), do: :not_found
  defp classify_error(%Error{type: :http, status_code: status}) when is_integer(status) and status >= 500, do: :server
  defp classify_error(%Error{type: :http}), do: :http
  defp classify_error(_error), do: :unknown
end
