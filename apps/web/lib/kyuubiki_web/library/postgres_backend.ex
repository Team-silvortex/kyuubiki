defmodule KyuubikiWeb.Library.PostgresBackend do
  @moduledoc false

  import Ecto.Query

  alias KyuubikiWeb.Storage
  alias KyuubikiWeb.Library.{CheckpointRequest, ProjectScripts}

  alias KyuubikiWeb.Storage.{
    CheckpointRequestRecord,
    ModelRecord,
    ModelVersionRecord,
    ProjectRecord,
    ProjectRequestRecord,
    ProjectScriptRecord
  }

  def list_projects do
    query =
      ProjectRecord
      |> order_by([project], desc: project.updated_at)

    projects =
      query
      |> repo_all()
      |> Enum.map(&serialize_project/1)
      |> Enum.map(fn project ->
        Map.put(project, "models", list_models_for_project(project["project_id"]))
      end)

    {:ok, projects}
  end

  def get_project(project_id) do
    case repo_get(ProjectRecord, project_id) do
      nil ->
        :error

      project ->
        {:ok,
         project |> serialize_project() |> Map.put("models", list_models_for_project(project_id))}
    end
  end

  def export_project_scripts do
    {:ok,
     ProjectScriptRecord
     |> order_by(asc: :project_id)
     |> repo_all()
     |> Enum.map(&serialize_scripts/1)}
  end

  defp serialize_scripts(record),
    do: %{
      "project_id" => record.project_id,
      "revision" => record.revision,
      "lese" => record.assets
    }

  def get_project_scripts(id) do
    if repo_get(ProjectRecord, id), do: {:ok, scripts(id)}, else: :error
  end

  def save_project_scripts(id, base, assets, head) do
    transaction(fn ->
      if lock_project(id) do
        current = scripts(id)

        owners =
          from(m in ModelRecord, where: m.project_id == ^id, select: m.model_id)
          |> repo_all()
          |> MapSet.new()

        # Same project -> model lock order as deletion. A version cannot
        # advance between this comparison and the script commit.
        latest = fn key ->
          if MapSet.member?(owners, key) do
            case lock_model(key) do
              %ModelRecord{project_id: ^id} = row -> row.latest_version_id
              _ -> nil
            end
          end
        end

        with :ok <- ProjectScripts.check_head(head, latest, owners),
             {:ok, next} <- ProjectScripts.change(current, base, assets, owners) do
          persist_scripts(current, next)
          {:ok, next}
        end
      else
        :error
      end
    end)
  end

  defp scripts(id) do
    case repo_get(ProjectScriptRecord, id) do
      nil -> ProjectScripts.empty(id)
      record -> serialize_scripts(record)
    end
  end

  defp persist_scripts(same, same), do: :ok

  defp persist_scripts(current, next) do
    attrs = %{revision: next["revision"], assets: next["lese"]}

    if current["revision"] == 0 do
      %ProjectScriptRecord{project_id: current["project_id"]}
      |> Ecto.Changeset.change(attrs)
      |> repo_insert!()
    else
      repo_get!(ProjectScriptRecord, current["project_id"])
      |> Ecto.Changeset.change(attrs)
      |> repo_update!()
    end
  end

  def create_project(attrs) do
    transaction(fn ->
      KyuubikiWeb.Library.ProjectRequestSql.create(attrs, fn -> insert_project(attrs) end)
    end)
  end

  defp insert_project(attrs) do
    record =
      %ProjectRecord{}
      |> Ecto.Changeset.change(%{
        project_id: attrs["project_id"],
        name: attrs["name"],
        description: attrs["description"]
      })
      |> repo_insert!()

    {:ok, serialize_project(record)}
  end

  def update_project(project_id, attrs) do
    case repo_get(ProjectRecord, project_id) do
      nil ->
        :error

      record ->
        updated =
          record
          |> Ecto.Changeset.change(normalize_attrs(attrs))
          |> repo_update!()

        {:ok, serialize_project(updated)}
    end
  end

  def delete_project(project_id) do
    case repo_get(ProjectRecord, project_id) do
      nil -> :error
      record -> {:ok, serialize_project(repo_delete!(record))}
    end
  end

  def list_models(project_id) do
    {:ok, list_models_for_project(project_id)}
  end

  def get_model(model_id) do
    case repo_get(ModelRecord, model_id) do
      nil ->
        :error

      model ->
        {:ok,
         model |> serialize_model() |> Map.put("versions", list_versions_for_model(model_id))}
    end
  end

  def create_model(attrs) do
    transaction(fn ->
      # The parent lock serializes request lookup, model creation and its receipt.
      query = where(ProjectRecord, [project], project.project_id == ^attrs["project_id"])
      query = if Storage.postgres?(), do: lock(query, "FOR UPDATE"), else: query

      case apply(repo(), :one, [query]) do
        nil -> {:error, {:project_not_found, attrs["project_id"]}}
        _ -> checkpoint(:model, attrs, fn -> create_model_with_initial_version(attrs) end)
      end
    end)
  end

  defp create_model_with_initial_version(attrs) do
    case repo_get(ProjectRecord, attrs["project_id"]) do
      nil ->
        {:error, {:project_not_found, attrs["project_id"]}}

      _project ->
        model =
          %ModelRecord{}
          |> Ecto.Changeset.change(%{
            model_id: attrs["model_id"],
            project_id: attrs["project_id"],
            name: attrs["name"],
            kind: attrs["kind"],
            material: attrs["material"],
            model_schema_version: attrs["model_schema_version"],
            payload: attrs["payload"],
            latest_version_number: 0
          })
          |> repo_insert!()

        {:ok, version} = insert_version(model, %{"name" => "Initial version"}, true)

        {:ok,
         repo_get!(ModelRecord, model.model_id)
         |> serialize_model()
         |> Map.put("versions", [version])}
    end
  end

  def update_model(model_id, attrs) do
    case repo_get(ModelRecord, model_id) do
      nil ->
        :error

      record ->
        updated =
          record
          |> Ecto.Changeset.change(normalize_attrs(attrs))
          |> repo_update!()

        {:ok, serialize_model(updated)}
    end
  end

  def delete_model(model_id) do
    transaction(fn ->
      # All binding mutations lock the project before inspecting or deleting an owner.
      with %ModelRecord{project_id: id} <- repo_get(ModelRecord, model_id),
           %ProjectRecord{} <- lock_project(id),
           %ModelRecord{project_id: ^id} = record <- lock_model(model_id) do
        current = scripts(id)
        persist_scripts(current, ProjectScripts.detach(current, model_id))
        {:ok, serialize_model(repo_delete!(record))}
      else
        _ -> :error
      end
    end)
  end

  def list_versions(model_id) do
    {:ok, list_versions_for_model(model_id)}
  end

  def get_version(version_id) do
    case repo_get(ModelVersionRecord, version_id) do
      nil -> :error
      version -> {:ok, serialize_version(version)}
    end
  end

  def create_version(attrs) do
    transaction(fn ->
      case lock_model(attrs["model_id"]) do
        nil ->
          {:error, {:model_not_found, attrs["model_id"]}}

        model ->
          # Replays must resolve the original receipt even if the head advanced.
          checkpoint(:version, attrs, fn ->
            with :ok <- CheckpointRequest.guard_version(attrs, model.latest_version_id) do
              insert_version(model, attrs, false)
            end
          end)
      end
    end)
  end

  def get_checkpoint(operation, parent, id) do
    receipt =
      repo_get(CheckpointRequestRecord, CheckpointRequest.lookup_key(operation, parent, id))

    exists? =
      receipt && repo_get(ModelRecord, receipt.model_id) != nil &&
        repo_get(ModelVersionRecord, receipt.version_id) != nil

    CheckpointRequest.status(receipt, exists?)
  end

  defp checkpoint(operation, attrs, write) do
    case CheckpointRequest.identify(operation, attrs) do
      nil ->
        write.()

      identity ->
        case repo_get(CheckpointRequestRecord, identity.request_key) do
          nil ->
            with {:ok, response} <- write.() do
              %CheckpointRequestRecord{}
              |> Ecto.Changeset.change(CheckpointRequest.receipt(identity, response, operation))
              |> repo_insert!()

              {:ok, response}
            end

          receipt ->
            exists? =
              repo_get(ModelRecord, receipt.model_id) != nil and
                repo_get(ModelVersionRecord, receipt.version_id) != nil

            CheckpointRequest.replay(receipt, identity, attrs, exists?)
        end
    end
  end

  defp insert_version(model, attrs, initial?) do
    version_number = (model.latest_version_number || 0) + 1
    timestamp = DateTime.utc_now()

    version =
      %ModelVersionRecord{}
      |> Ecto.Changeset.change(%{
        version_id: attrs["version_id"] || random_id(),
        project_id: model.project_id,
        model_id: model.model_id,
        name: attrs["name"] || model.name,
        version_number: version_number,
        kind: attrs["kind"] || model.kind,
        material: attrs["material"] || model.material,
        model_schema_version: attrs["model_schema_version"] || model.model_schema_version,
        payload: attrs["payload"] || model.payload,
        inserted_at: timestamp,
        updated_at: timestamp
      })
      |> repo_insert!()

    model
    |> Ecto.Changeset.change(%{
      name: if(initial?, do: model.name, else: attrs["name"] || model.name),
      kind: version.kind,
      material: version.material,
      model_schema_version: version.model_schema_version,
      payload: version.payload,
      latest_version_id: version.version_id,
      latest_version_number: version.version_number,
      updated_at: timestamp
    })
    |> repo_update!()

    {:ok, serialize_version(version)}
  end

  def update_version(version_id, attrs) do
    case repo_get(ModelVersionRecord, version_id) do
      nil ->
        :error

      version ->
        updated =
          version
          |> Ecto.Changeset.change(normalize_attrs(attrs))
          |> repo_update!()

        {:ok, serialize_version(updated)}
    end
  end

  def delete_version(version_id) do
    case repo_get(ModelVersionRecord, version_id) do
      nil ->
        :error

      version ->
        transaction(fn ->
          # Lock the parent first, matching checkpoint creation, then recheck the target.
          model = lock_model(version.model_id)

          case repo_get(ModelVersionRecord, version_id) do
            nil ->
              :error

            current ->
              deleted = repo_delete!(current)
              latest = latest_version_reference(version.model_id) || %{}

              model
              |> Ecto.Changeset.change(%{
                latest_version_id: latest["version_id"],
                latest_version_number: latest["version_number"] || 0
              })
              |> repo_update!()

              {:ok, serialize_version(deleted)}
          end
        end)
    end
  end

  defp transaction(callback) do
    options = if Storage.sqlite?(), do: [mode: :immediate], else: []

    case apply(repo(), :transaction, [callback, options]) do
      {:ok, result} -> result
      {:error, reason} -> {:error, reason}
    end
  end

  defp lock_project(id) do
    query = where(ProjectRecord, [p], p.project_id == ^id)
    query = if Storage.postgres?(), do: lock(query, "FOR UPDATE"), else: query
    apply(repo(), :one, [query])
  end

  defp lock_model(model_id) do
    query = where(ModelRecord, [model], model.model_id == ^model_id)
    query = if Storage.postgres?(), do: lock(query, "FOR UPDATE"), else: query
    apply(repo(), :one, [query])
  end

  defp latest_version_reference(model_id) do
    query =
      ModelVersionRecord
      |> where([version], version.model_id == ^model_id)
      |> order_by([version], desc: version.version_number)
      |> limit(1)
      |> select([version], %{
        "version_id" => version.version_id,
        "version_number" => version.version_number
      })

    apply(repo(), :one, [query])
  end

  def reset do
    repo_delete_all(ProjectScriptRecord)
    repo_delete_all(ProjectRequestRecord)
    repo_delete_all(CheckpointRequestRecord)
    repo_delete_all(ModelVersionRecord)
    repo_delete_all(ModelRecord)
    repo_delete_all(ProjectRecord)
    :ok
  end

  defp list_models_for_project(project_id) do
    query =
      ModelRecord
      |> where([model], model.project_id == ^project_id)
      |> order_by([model], desc: model.updated_at)

    repo_all(query)
    |> Enum.map(&serialize_model/1)
  end

  defp list_versions_for_model(model_id) do
    query =
      ModelVersionRecord
      |> where([version], version.model_id == ^model_id)
      |> order_by([version], desc: version.version_number)

    repo_all(query)
    |> Enum.map(&serialize_version/1)
  end

  defp serialize_project(record) do
    %{
      "project_id" => record.project_id,
      "name" => record.name,
      "description" => record.description,
      "inserted_at" => DateTime.to_iso8601(record.inserted_at),
      "updated_at" => DateTime.to_iso8601(record.updated_at)
    }
  end

  defp serialize_model(record) do
    %{
      "model_id" => record.model_id,
      "project_id" => record.project_id,
      "name" => record.name,
      "kind" => record.kind,
      "material" => record.material,
      "model_schema_version" => record.model_schema_version,
      "payload" => record.payload,
      "latest_version_id" => record.latest_version_id,
      "latest_version_number" => record.latest_version_number,
      "inserted_at" => DateTime.to_iso8601(record.inserted_at),
      "updated_at" => DateTime.to_iso8601(record.updated_at)
    }
  end

  defp serialize_version(record) do
    %{
      "version_id" => record.version_id,
      "project_id" => record.project_id,
      "model_id" => record.model_id,
      "name" => record.name,
      "version_number" => record.version_number,
      "kind" => record.kind,
      "material" => record.material,
      "model_schema_version" => record.model_schema_version,
      "payload" => record.payload,
      "inserted_at" => DateTime.to_iso8601(record.inserted_at),
      "updated_at" => DateTime.to_iso8601(record.updated_at)
    }
  end

  defp random_id do
    :crypto.strong_rand_bytes(8) |> Base.encode16(case: :lower)
  end

  defp normalize_attrs(attrs) do
    Enum.into(attrs, %{}, fn
      {key, value} when is_binary(key) -> {String.to_existing_atom(key), value}
      {key, value} -> {key, value}
    end)
  end

  defp repo do
    Storage.repo_module!()
  end

  defp repo_get(schema, id), do: apply(repo(), :get, [schema, id])
  defp repo_get!(schema, id), do: apply(repo(), :get!, [schema, id])
  defp repo_all(queryable), do: apply(repo(), :all, [queryable])
  defp repo_insert!(changeset), do: apply(repo(), :insert!, [changeset])
  defp repo_update!(changeset), do: apply(repo(), :update!, [changeset])
  defp repo_delete!(struct), do: apply(repo(), :delete!, [struct])
  defp repo_delete_all(queryable), do: apply(repo(), :delete_all, [queryable])
end
