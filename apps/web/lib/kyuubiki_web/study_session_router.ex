defmodule KyuubikiWeb.StudySessionRouter do
  @moduledoc false
  use Plug.Router
  import KyuubikiWeb.RouterSupport
  alias KyuubikiWeb.StudySessions

  plug(:match)
  plug(:dispatch)

  post "/" do
    with_auth(conn, :write, fn conn -> reply(conn, StudySessions.start(conn.body_params), 202) end)
  end

  get "/:id" do
    with_auth(conn, :read, fn conn -> reply(conn, StudySessions.read(id), 200) end)
  end

  post "/:id/advance" do
    with_auth(conn, :write, fn conn ->
      reply(conn, StudySessions.advance(id, conn.body_params), 202)
    end)
  end

  match _ do
    respond_json(conn, 404, %{"error" => "not_found"})
  end

  defp reply(conn, {:ok, snapshot}, status),
    do: respond_json(put_resp_header(conn, "cache-control", "no-store"), status, snapshot)

  defp reply(conn, {:error, {reason, _}}, _)
       when reason in [:job_already_exists, :result_already_exists],
       do: respond_json(conn, 409, %{"error" => "study_session_already_exists"})

  defp reply(conn, {:error, :study_session_conflict}, _),
    do: respond_json(conn, 409, %{"error" => "study_session_conflict"})

  defp reply(conn, {:error, {:workflow_recovery_not_found, _}}, _),
    do: respond_json(conn, 404, %{"error" => "study_session_not_found"})

  defp reply(conn, {:error, :study_session_not_found}, _),
    do: respond_json(conn, 404, %{"error" => "study_session_not_found"})

  defp reply(conn, {:error, reason}, _)
       when reason in [
              :analysis_store_unavailable,
              :orchestra_standby,
              :orchestra_lease_lost,
              :orchestra_lease_store_unavailable,
              :workflow_runner_registry_unavailable
            ],
       do: respond_json(conn, 503, %{"error" => "study_session_unavailable"})

  defp reply(conn, {:error, reason}, _), do: unprocessable(conn, reason)
end
