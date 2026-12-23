defmodule KyuubikiWeb.ProjectAssets do
  @moduledoc false
  import KyuubikiWeb.RouterSupport
  alias KyuubikiWeb.{Library, Workloads}

  def read(conn, project_id) do
    conn = Plug.Conn.put_resp_header(conn, "cache-control", "no-store")

    respond_library_read(
      conn,
      Library.get_project_scripts(project_id),
      "script_set",
      "project_not_found"
    )
  end

  def save(conn, project_id) do
    conn = Plug.Conn.put_resp_header(conn, "cache-control", "no-store")

    case Library.save_project_scripts(project_id, conn.body_params) do
      {:ok, scripts} ->
        respond_json(conn, 200, %{"script_set" => scripts})

      :error ->
        respond_json(conn, 404, %{"error" => "project_not_found"})

      {:error, :analysis_store_unavailable} ->
        analysis_read_unavailable(conn)

      {:error, :project_scripts_conflict} ->
        respond_json(conn, 409, %{"error" => "project_scripts_conflict"})

      {:error, :project_script_head_changed} ->
        respond_json(conn, 409, %{"error" => "project_script_head_changed"})

      {:error, :project_script_model_missing} ->
        respond_json(conn, 422, %{"error" => "project_script_model_missing"})

      {:error, :invalid_project_scripts} ->
        respond_json(conn, 422, %{"error" => "invalid_project_scripts"})
    end
  end

  def bundle(conn, project_id) do
    conn = Plug.Conn.put_resp_header(conn, "cache-control", "no-store")

    case Workloads.export_project_bundle(project_id) do
      {:ok, bundle} ->
        filename = Workloads.bundle_filename(bundle["project"])

        conn
        |> Plug.Conn.put_resp_header(
          "content-disposition",
          ~s(attachment; filename="#{filename}")
        )
        |> respond_json(200, bundle)

      {:error, :project_not_found} ->
        respond_json(conn, 404, %{"error" => "project_not_found"})

      {:error, :analysis_store_unavailable} ->
        analysis_read_unavailable(conn)

      {:error, reason} ->
        unprocessable(conn, reason)
    end
  end
end
