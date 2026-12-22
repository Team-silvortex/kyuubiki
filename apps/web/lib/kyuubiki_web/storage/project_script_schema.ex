defmodule KyuubikiWeb.Storage.ProjectScriptSchema do
  @moduledoc false

  # Revision 4: one atomic asset set per project, including detached source files.
  def statements(backend) when backend in [:sqlite, :postgres] do
    json = if backend == :sqlite, do: "JSON", else: "JSONB"

    [
      """
      CREATE TABLE IF NOT EXISTS kyuubiki_project_scripts (
        project_id TEXT PRIMARY KEY REFERENCES kyuubiki_projects(project_id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        assets #{json} NOT NULL
      )
      """
    ]
  end
end
