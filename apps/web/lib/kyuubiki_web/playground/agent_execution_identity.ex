defmodule KyuubikiWeb.Playground.AgentExecutionIdentity do
  @moduledoc "Data-only identity and snapshot checks shared by dispatch records and Agent controls."
  alias KyuubikiWeb.Storage.DurableJson

  @max_requests 128
  @max_endpoints 32
  @max_generation 18_446_744_073_709_551_615
  @target_fields ~w(generation job_id process_instance_id request_id)

  def max_requests, do: @max_requests
  def max_endpoints, do: @max_endpoints
  def max_generation, do: @max_generation

  # The persisted fingerprint includes the Agent session, never the mutable pool metadata.
  def endpoint_fingerprint(endpoint) do
    bytes =
      DurableJson.encode!([
        endpoint[:id],
        endpoint[:host],
        endpoint[:port],
        endpoint[:agent_session_id]
      ])

    :crypto.hash(:sha256, bytes) |> Base.encode16(case: :lower)
  end

  def valid_target?(target) when is_map(target) do
    Enum.sort(Map.keys(target)) == @target_fields and
      Enum.all?(~w(job_id process_instance_id request_id), &valid_identity?(target[&1])) and
      target["process_instance_id"] != "unavailable" and is_integer(target["generation"]) and
      target["generation"] in 1..@max_generation
  end

  def valid_target?(_), do: false

  def valid_identity?(value) when is_binary(value) and byte_size(value) in 1..256,
    do:
      String.valid?(value) and String.trim(value) != "" and
        not Regex.match?(~r/[\x{0000}-\x{001f}\x{007f}-\x{009f}]/u, value)

  def valid_identity?(_), do: false

  # Preserve the capacity gate's job ID contract separately from target identity checks.
  def valid_job_id?(job_id) when is_binary(job_id) do
    byte_size(job_id) in 1..256 and String.valid?(job_id) and
      not Regex.match?(~r/\p{Cc}/u, job_id)
  end

  def valid_job_id?(_job_id), do: false

  # Keep each validated request paired with its fingerprint for this operation only.
  def identify_snapshot(job_id, %{
        requests: requests,
        queued_cancelled_count: queued,
        reserved_cancelled_count: reserved
      })
      when is_list(requests) do
    cond do
      not valid_job_id?(job_id) ->
        {:error, :invalid_execution_job_id}

      length(requests) > @max_requests ->
        {:error, :execution_cancellation_capacity_exceeded}

      not (is_integer(queued) and queued >= 0 and is_integer(reserved) and reserved >= 0) ->
        {:error, :invalid_execution_cancellation_snapshot}

      not Enum.all?(requests, &valid_request?(&1, job_id)) ->
        {:error, :invalid_execution_cancellation_snapshot}

      true ->
        identify_requests(requests)
    end
  end

  def identify_snapshot(_, _), do: {:error, :invalid_execution_cancellation_snapshot}

  defp identify_requests(requests) do
    identified = Enum.map(requests, &{&1, endpoint_fingerprint(&1.endpoint)})

    cond do
      MapSet.size(MapSet.new(identified, fn {req, key} -> {key, req.request_id} end)) !=
          length(identified) ->
        {:error, :invalid_execution_cancellation_snapshot}

      MapSet.size(MapSet.new(identified, &elem(&1, 1))) > @max_endpoints ->
        {:error, :execution_cancellation_capacity_exceeded}

      true ->
        {:ok, identified}
    end
  end

  defp valid_request?(
         %{
           endpoint: %{id: id, host: host, port: port} = endpoint,
           request_id: request,
           job_id: job
         },
         job_id
       ),
       do:
         job == job_id and valid_identity?(request) and
           valid_identity?(id) and
           valid_identity?(host) and is_integer(port) and
           port in 1..65535 and
           (is_nil(endpoint[:agent_session_id]) or
              valid_identity?(endpoint[:agent_session_id]))

  defp valid_request?(_, _), do: false
end
