defmodule KyuubikiWeb.Storage.ProjectScriptRecord do
  @moduledoc false
  use Ecto.Schema

  @primary_key {:project_id, :string, autogenerate: false}
  schema "kyuubiki_project_scripts" do
    field(:revision, :integer)
    field(:assets, :map)
  end
end
