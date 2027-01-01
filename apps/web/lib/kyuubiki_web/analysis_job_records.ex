defmodule KyuubikiWeb.AnalysisJobRecords do
  @moduledoc """
  Job and result persistence helpers for analysis orchestration.
  """

  import KyuubikiWeb.AnalysisJobSupport,
    only: [serialize_job: 1, serialize_payload: 1, serialize_payload: 2]

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryCoordinator
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope
  alias KyuubikiWeb.Playground.AgentClient
  alias KyuubikiWeb.Storage.FailureBoundary

  @spec fetch_job(String.t()) :: {:ok, map()} | {:error, term()}
  def fetch_job(job_id) when is_binary(job_id),
    do: FailureBoundary.run(fn -> read_job(job_id) end)

  defp read_job(job_id) do
    case Store.get(job_id) do
      {:ok, job} ->
        case AnalysisResultStore.get(job_id) do
          {:ok, result} ->
            {:ok,
             Map.put(
               serialize_payload(job, true),
               "result",
               WorkflowRecoveryEnvelope.public_result(result)
             )}

          :error ->
            {:ok, serialize_payload(job)}
        end

      :error ->
        {:error, {:job_not_found, job_id}}
    end
  end

  @spec fetch_job_status(String.t()) :: {:ok, map()} | {:error, term()}
  def fetch_job_status(job_id) when is_binary(job_id),
    do: FailureBoundary.run(fn -> read_job_status(job_id) end)

  defp read_job_status(job_id) do
    case Store.get(job_id) do
      {:ok, job} ->
        {:ok, %{"job" => serialize_job(job)}}

      :error ->
        {:error, {:job_not_found, job_id}}
    end
  end

  @spec list_jobs() :: map() | {:error, :analysis_store_unavailable}
  def list_jobs, do: FailureBoundary.run(&read_jobs/0)

  defp read_jobs do
    jobs =
      for {job, present?} <- Store.summaries(),
          do: Map.put(serialize_job(job), "has_result", present?)

    %{"jobs" => jobs}
  end

  @spec update_job(String.t(), map()) :: {:ok, map()} | {:error, term()}
  def update_job(job_id, attrs) when is_binary(job_id) and is_map(attrs) do
    with {:ok, job} <- Store.update_metadata(job_id, attrs) do
      # A committed note must not be paired with the result of a replacement job.
      case FailureBoundary.run(fn -> Store.summaries(job_id) end) do
        [{^job, present?}] -> {:ok, serialize_payload(job, present?)}
        _changed_or_unavailable -> {:ok, %{"job" => serialize_job(job)}}
      end
    end
  end

  @spec cancel_job(String.t()) :: {:ok, map()} | {:error, term()}
  def cancel_job(job_id) when is_binary(job_id) do
    case FailureBoundary.run(fn -> Store.summaries(job_id) end) do
      [{%{status: status} = job, present?}] when status in [:completed, :failed] ->
        {:ok, serialize_payload(job, present?)}

      [{_, _}] ->
        with :ok <- WorkflowRecoveryCoordinator.cancel(job_id),
             {:ok, cancellation} <- AgentClient.cancel_job(job_id),
             {:ok, payload} <- fetch_job(job_id) do
          {:ok, Map.put(payload, "cancellation", cancellation)}
        end

      [] ->
        {:error, {:job_not_found, job_id}}

      {:error, _} = error ->
        error
    end
  end

  @spec delete_job(String.t()) :: {:ok, map()} | {:error, term()}
  def delete_job(job_id) when is_binary(job_id) do
    case WorkflowRecoveryCoordinator.delete(job_id) do
      {:ok, job} -> {:ok, %{"job" => serialize_job(job), "deleted" => true}}
      {:error, _reason} = error -> error
    end
  end

  @spec list_results() :: map() | {:error, :analysis_store_unavailable}
  def list_results, do: FailureBoundary.run(&read_results/0)

  defp read_results do
    results =
      Enum.map(AnalysisResultStore.list(), fn entry ->
        Map.update(entry, "result", %{}, &WorkflowRecoveryEnvelope.public_result/1)
      end)

    %{"results" => results}
  end

  @spec fetch_result(String.t()) :: {:ok, map()} | {:error, term()}
  def fetch_result(job_id) when is_binary(job_id),
    do: FailureBoundary.run(fn -> read_result(job_id) end)

  defp read_result(job_id) do
    case AnalysisResultStore.get(job_id) do
      {:ok, result} ->
        {:ok, %{"job_id" => job_id, "result" => WorkflowRecoveryEnvelope.public_result(result)}}

      :error ->
        {:error, {:result_not_found, job_id}}
    end
  end

  @spec fetch_result_chunk(String.t(), String.t(), map()) :: {:ok, map()} | {:error, term()}
  def fetch_result_chunk(job_id, kind, params \\ %{})
      when is_binary(job_id) and is_binary(kind) and is_map(params) do
    with {:ok, result} <- fetch_raw_result(job_id),
         {:ok, items} <- fetch_chunk_source(result, kind),
         {:ok, offset} <- normalize_chunk_integer(params, "offset", 0),
         {:ok, limit} <- normalize_chunk_integer(params, "limit", 200) do
      safe_offset = min(offset, length(items))
      safe_limit = max(limit, 1)
      chunk = items |> Enum.drop(safe_offset) |> Enum.take(safe_limit)

      {:ok,
       %{
         "job_id" => job_id,
         "kind" => kind,
         "offset" => safe_offset,
         "limit" => safe_limit,
         "returned" => length(chunk),
         "total" => length(items),
         "items" => chunk
       }}
    end
  end

  @spec update_result(String.t(), map()) :: {:ok, map()} | {:error, term()}
  def update_result(job_id, result) when is_binary(job_id) and is_map(result) do
    with {:ok, committed} <- WorkflowRecoveryCoordinator.edit_result(job_id, {:replace, result}) do
      {:ok, %{"job_id" => job_id, "result" => WorkflowRecoveryEnvelope.public_result(committed)}}
    end
  end

  @spec delete_result(String.t()) :: {:ok, map()} | {:error, term()}
  def delete_result(job_id) when is_binary(job_id) do
    with {:ok, result} <- WorkflowRecoveryCoordinator.edit_result(job_id, :delete) do
      {:ok,
       %{
         "job_id" => job_id,
         "result" => WorkflowRecoveryEnvelope.public_result(result),
         "deleted" => true
       }}
    end
  end

  defp fetch_raw_result(job_id) do
    case FailureBoundary.run(fn -> AnalysisResultStore.get(job_id) end) do
      {:ok, result} -> {:ok, WorkflowRecoveryEnvelope.public_result(result)}
      :error -> {:error, {:result_not_found, job_id}}
      {:error, _} = error -> error
    end
  end

  defp fetch_chunk_source(result, "nodes") when is_map(result) do
    case Map.get(result, "nodes") do
      items when is_list(items) -> {:ok, items}
      _ -> {:error, {:unsupported_chunk_kind, "nodes"}}
    end
  end

  defp fetch_chunk_source(result, "elements") when is_map(result) do
    case Map.get(result, "elements") do
      items when is_list(items) -> {:ok, items}
      _ -> {:error, {:unsupported_chunk_kind, "elements"}}
    end
  end

  defp fetch_chunk_source(_result, kind), do: {:error, {:unsupported_chunk_kind, kind}}

  defp normalize_chunk_integer(params, key, default) do
    case Map.get(params, key, default) do
      value when is_integer(value) and value >= 0 ->
        {:ok, value}

      value when is_binary(value) ->
        case Integer.parse(value) do
          {parsed, ""} when parsed >= 0 -> {:ok, parsed}
          _ -> {:error, {:invalid_chunk_param, key}}
        end

      _ ->
        {:error, {:invalid_chunk_param, key}}
    end
  end
end
