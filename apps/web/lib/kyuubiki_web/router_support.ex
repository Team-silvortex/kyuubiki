defmodule KyuubikiWeb.RouterSupport do
  @moduledoc false

  alias KyuubikiWeb.Security

  def respond_json(conn, status, payload) do
    conn
    |> Plug.Conn.put_resp_content_type("application/json")
    |> Plug.Conn.send_resp(status, Jason.encode!(payload))
  end

  def respond_text(conn, status, content_type, payload) do
    conn
    |> Plug.Conn.put_resp_content_type(content_type)
    |> Plug.Conn.send_resp(status, payload)
  end

  def unprocessable(conn, reason), do: respond_json(conn, 422, encode_unprocessable(reason))

  def analysis_read_unavailable(conn),
    do: respond_json(conn, 503, %{"error" => "analysis_store_unavailable"})

  def respond_analysis_read(%{method: "GET"} = conn, payload) when is_map(payload),
    do: respond_json(conn, 200, payload)

  def respond_analysis_read(%{method: "GET"} = conn, {:error, :analysis_store_unavailable}),
    do: analysis_read_unavailable(conn)

  def respond_analysis_read(%{method: "GET"} = conn, {:error, reason}),
    do: unprocessable(conn, reason)

  def respond_library_read(conn, result, key, missing \\ nil)

  def respond_library_read(%{method: "GET"} = conn, {:ok, payload}, key, _missing),
    do: respond_json(conn, 200, %{key => payload})

  def respond_library_read(%{method: "GET"} = conn, :error, _key, missing)
      when is_binary(missing),
      do: respond_json(conn, 404, %{"error" => missing})

  def respond_library_read(%{method: "GET"} = conn, {:error, _} = error, _key, _missing),
    do: respond_analysis_read(conn, error)

  def respond_analysis_text_read(%{method: "GET"} = conn, payload, content_type)
      when is_binary(payload),
      do: respond_text(conn, 200, content_type, payload)

  def respond_analysis_text_read(%{method: "GET"} = conn, {:error, _} = error, _content_type),
    do: respond_analysis_read(conn, error)

  def request_base_url(conn) do
    trust_forwarded? = Application.get_env(:kyuubiki_web, :trust_forwarded_headers, false)

    scheme =
      if trust_forwarded? do
        case Plug.Conn.get_req_header(conn, "x-forwarded-proto") do
          [value | _] -> value
          _ -> Atom.to_string(conn.scheme)
        end
      else
        Atom.to_string(conn.scheme)
      end

    host =
      if trust_forwarded? do
        case Plug.Conn.get_req_header(conn, "x-forwarded-host") do
          [value | _] -> value
          _ -> conn.host
        end
      else
        conn.host
      end

    port =
      if trust_forwarded? do
        case Plug.Conn.get_req_header(conn, "x-forwarded-port") do
          [value | _] ->
            case Integer.parse(value) do
              {parsed, ""} -> parsed
              _ -> conn.port
            end

          _ ->
            case scheme do
              "https" -> 443
              "http" -> 80
              _ -> conn.port
            end
        end
      else
        conn.port
      end

    if (scheme == "http" and port == 80) or (scheme == "https" and port == 443) do
      "#{scheme}://#{host}"
    else
      "#{scheme}://#{host}:#{port}"
    end
  end

  def with_cluster_fingerprint(conn, attrs) when is_map(attrs) do
    case Security.cluster_fingerprint(conn) do
      {:ok, fingerprint} -> Map.put(attrs, "fingerprint", fingerprint)
      :error -> attrs
    end
  end

  def with_cluster_agent_session(conn, attrs) when is_map(attrs) do
    case cluster_agent_session(conn) do
      %{"agent_session_id" => session_id} -> Map.put(attrs, "agent_session_id", session_id)
      %{} -> attrs
    end
  end

  def cluster_agent_session(conn) do
    case Plug.Conn.get_req_header(conn, "x-kyuubiki-agent-session-id") do
      [session_id] when session_id != "" -> %{"agent_session_id" => session_id}
      _ -> %{}
    end
  end

  def validate_registered_fingerprint(conn, agent_id) do
    case Enum.find(KyuubikiWeb.Playground.AgentRegistry.agents(), &(&1.id == agent_id)) do
      %{fingerprint: registered} when is_binary(registered) and registered != "" ->
        case Security.cluster_fingerprint(conn) do
          {:ok, ^registered} ->
            :ok

          _ ->
            {:error, 401,
             %{
               "error" => "invalid_cluster_identity",
               "message" => "cluster fingerprint does not match the registered agent identity"
             }}
        end

      _ ->
        :ok
    end
  end

  def with_auth(conn, scope, fun) do
    case Security.authorize(conn, scope) do
      :ok -> fun.(conn)
      {:error, status, payload} -> respond_json(conn, status, payload)
    end
  end

  defp encode_unprocessable({:agent_identity_conflict, conflict}) when is_map(conflict) do
    %{
      "error" => "agent_identity_conflict",
      "conflict" => %{
        "agent_id" => Map.get(conflict, :agent_id),
        "current_agent_id" => Map.get(conflict, :current_agent_id),
        "entity_key" => encode_entity_key(Map.get(conflict, :entity_key)),
        "current" => Map.get(conflict, :current),
        "attempted" => Map.get(conflict, :attempted)
      }
    }
  end

  defp encode_unprocessable({:agent_session_conflict, conflict}) when is_map(conflict) do
    %{
      "error" => "agent_session_conflict",
      "conflict" => %{
        "agent_id" => Map.get(conflict, :agent_id),
        "current_agent_session_id" => Map.get(conflict, :current_agent_session_id),
        "attempted_agent_session_id" => Map.get(conflict, :attempted_agent_session_id)
      }
    }
  end

  defp encode_unprocessable(:invalid_material_envelope_catalog_request),
    do: %{"error" => "invalid_material_envelope_catalog_request"}

  defp encode_unprocessable(:checkpoint_receipt_mismatch),
    do: %{"error" => "checkpoint_receipt_mismatch"}

  defp encode_unprocessable(reason), do: %{"error" => inspect(reason)}

  defp encode_entity_key({:fingerprint, value}), do: %{"kind" => "fingerprint", "value" => value}

  defp encode_entity_key({:endpoint, host, port}) do
    %{"kind" => "endpoint", "host" => host, "port" => port}
  end

  defp encode_entity_key(_), do: nil
end
