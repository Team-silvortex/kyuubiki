defmodule KyuubikiWeb.Library.MemoryBackend do
  @moduledoc false

  use Agent
  alias KyuubikiWeb.Library.{CheckpointRequest, ProjectRequest, ProjectScripts}
  alias KyuubikiWeb.Storage.MemorySnapshot

  def start_link(_opts) do
    MemorySnapshot.start_link(
      &empty_state/0,
      name: __MODULE__
    )
  end

  def export_project_scripts do
    MemorySnapshot.get(__MODULE__, fn state ->
      rows =
        state.scripts
        |> Map.values()
        |> Enum.filter(&(&1["revision"] > 0))
        |> Enum.sort_by(& &1["project_id"])

      {:ok, rows}
    end)
  end

  def list_projects do
    MemorySnapshot.get(__MODULE__, fn state ->
      projects =
        state.projects
        |> Map.values()
        |> Enum.sort_by(& &1["updated_at"], {:desc, DateTime})
        |> Enum.map(fn project ->
          Map.put(project, "models", list_models_for_state(state, project["project_id"]))
        end)

      {:ok, projects}
    end)
  end

  def get_checkpoint(operation, parent, id) do
    MemorySnapshot.get(__MODULE__, fn state ->
      receipt = state.requests[CheckpointRequest.lookup_key(operation, parent, id)]

      exists? =
        receipt && Map.has_key?(state.models, receipt.model_id) &&
          Map.has_key?(state.versions, receipt.version_id)

      CheckpointRequest.status(receipt, exists?)
    end)
  end

  def get_project(project_id) do
    MemorySnapshot.get(__MODULE__, fn state ->
      case Map.get(state.projects, project_id) do
        nil -> :error
        project -> {:ok, Map.put(project, "models", list_models_for_state(state, project_id))}
      end
    end)
  end

  def get_project_scripts(id) do
    MemorySnapshot.get(__MODULE__, fn state ->
      if Map.has_key?(state.projects, id),
        do: {:ok, state.scripts[id] || ProjectScripts.empty(id)},
        else: :error
    end)
  end

  def save_project_scripts(id, base, assets, head) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      if Map.has_key?(state.projects, id) do
        owners =
          for {key, model} <- state.models, model["project_id"] == id, into: MapSet.new(), do: key

        current = state.scripts[id] || ProjectScripts.empty(id)

        latest = fn key ->
          if MapSet.member?(owners, key), do: state.models[key]["latest_version_id"]
        end

        with :ok <- ProjectScripts.check_head(head, latest, owners),
             {:ok, next} <- ProjectScripts.change(current, base, assets, owners) do
          {{:ok, next}, put_in(state, [:scripts, id], next)}
        else
          error -> {error, state}
        end
      else
        {:error, state}
      end
    end)
  end

  def create_project(attrs) do
    timestamp = DateTime.utc_now(:second)

    project =
      attrs
      |> Map.delete("request_id")
      |> Map.put("inserted_at", timestamp)
      |> Map.put("updated_at", timestamp)

    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      identity = ProjectRequest.identify(attrs)
      receipt = identity && Map.get(state.project_requests, identity.request_key)

      if receipt do
        {ProjectRequest.replay(
           receipt,
           identity,
           Map.has_key?(state.projects, receipt.project_id)
         ), state}
      else
        next = put_in(state, [:projects, project["project_id"]], project)

        next =
          if identity,
            do:
              put_in(
                next,
                [:project_requests, identity.request_key],
                ProjectRequest.receipt(identity, project)
              ),
            else: next

        {{:ok, project}, next}
      end
    end)
  end

  def update_project(project_id, attrs) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.projects, project_id) do
        nil ->
          {:error, state}

        project ->
          updated =
            project |> Map.merge(attrs) |> Map.put("updated_at", DateTime.utc_now(:second))

          {{:ok, updated}, put_in(state, [:projects, project_id], updated)}
      end
    end)
  end

  def delete_project(project_id) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.projects, project_id) do
        nil ->
          {:error, state}

        project ->
          model_ids =
            state.models
            |> Map.values()
            |> Enum.filter(&(&1["project_id"] == project_id))
            |> Enum.map(& &1["model_id"])

          version_ids =
            state.versions
            |> Map.values()
            |> Enum.filter(&(&1["project_id"] == project_id))
            |> Enum.map(& &1["version_id"])

          next_state =
            state
            |> update_in([:projects], &Map.delete(&1, project_id))
            |> update_in([:scripts], &Map.delete(&1, project_id))
            |> update_in([:models], fn models ->
              Enum.reduce(model_ids, models, &Map.delete(&2, &1))
            end)
            |> update_in([:versions], fn versions ->
              Enum.reduce(version_ids, versions, &Map.delete(&2, &1))
            end)
            |> update_in([:requests], fn requests ->
              Map.reject(requests, fn {_key, receipt} -> receipt.project_id == project_id end)
            end)

          {{:ok, project}, next_state}
      end
    end)
  end

  def list_models(project_id) do
    MemorySnapshot.get(__MODULE__, fn state -> {:ok, list_models_for_state(state, project_id)} end)
  end

  def get_model(model_id) do
    MemorySnapshot.get(__MODULE__, fn state ->
      case Map.get(state.models, model_id) do
        nil -> :error
        model -> {:ok, Map.put(model, "versions", list_versions_for_state(state, model_id))}
      end
    end)
  end

  def create_model(attrs) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      checkpoint(state, :model, attrs, fn state ->
        if Map.has_key?(state.projects, attrs["project_id"]) do
          timestamp = DateTime.utc_now(:second)

          model =
            attrs
            |> Map.delete("request_id")
            |> Map.put("inserted_at", timestamp)
            |> Map.put("updated_at", timestamp)

          version =
            build_version(attrs["project_id"], model, %{
              "version_id" => random_id(),
              "name" => "Initial version"
            })

          updated_model =
            model
            |> Map.put("latest_version_id", version["version_id"])
            |> Map.put("latest_version_number", version["version_number"])

          next_state =
            state
            |> put_in([:models, updated_model["model_id"]], updated_model)
            |> put_in([:versions, version["version_id"]], version)

          {{:ok, updated_model}, next_state}
        else
          {{:error, {:project_not_found, attrs["project_id"]}}, state}
        end
      end)
    end)
  end

  def update_model(model_id, attrs) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.models, model_id) do
        nil ->
          {:error, state}

        model ->
          updated = model |> Map.merge(attrs) |> Map.put("updated_at", DateTime.utc_now(:second))
          {{:ok, updated}, put_in(state, [:models, model_id], updated)}
      end
    end)
  end

  def delete_model(model_id) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.models, model_id) do
        nil ->
          {:error, state}

        model ->
          version_ids =
            state.versions
            |> Map.values()
            |> Enum.filter(&(&1["model_id"] == model_id))
            |> Enum.map(& &1["version_id"])

          next_state =
            state
            |> update_in([:scripts], fn scripts ->
              id = model["project_id"]

              if scripts[id],
                do: Map.update!(scripts, id, &ProjectScripts.detach(&1, model_id)),
                else: scripts
            end)
            |> update_in([:models], &Map.delete(&1, model_id))
            |> update_in([:versions], fn versions ->
              Enum.reduce(version_ids, versions, &Map.delete(&2, &1))
            end)

          {{:ok, model}, next_state}
      end
    end)
  end

  def list_versions(model_id) do
    MemorySnapshot.get(__MODULE__, fn state -> {:ok, list_versions_for_state(state, model_id)} end)
  end

  def get_version(version_id) do
    MemorySnapshot.get(__MODULE__, fn state ->
      case Map.get(state.versions, version_id) do
        nil -> :error
        version -> {:ok, version}
      end
    end)
  end

  def create_version(attrs) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      checkpoint(state, :version, attrs, fn state ->
        with model when not is_nil(model) <- Map.get(state.models, attrs["model_id"]),
             :ok <- CheckpointRequest.guard_version(attrs, model["latest_version_id"]) do
          version = build_version(model["project_id"], model, attrs)

          updated_model =
            model
            |> Map.put("name", attrs["name"] || model["name"])
            |> Map.put("kind", attrs["kind"] || model["kind"])
            |> Map.put("material", attrs["material"] || model["material"])
            |> Map.put(
              "model_schema_version",
              attrs["model_schema_version"] || model["model_schema_version"]
            )
            |> Map.put("payload", attrs["payload"])
            |> Map.put("latest_version_id", version["version_id"])
            |> Map.put("latest_version_number", version["version_number"])
            |> Map.put("updated_at", DateTime.utc_now(:second))

          next_state =
            state
            |> put_in([:models, updated_model["model_id"]], updated_model)
            |> put_in([:versions, version["version_id"]], version)

          {{:ok, version}, next_state}
        else
          nil -> {{:error, {:model_not_found, attrs["model_id"]}}, state}
          {:error, _} = error -> {error, state}
        end
      end)
    end)
  end

  defp checkpoint(state, operation, attrs, write) do
    case CheckpointRequest.identify(operation, attrs) do
      nil ->
        write.(state)

      identity ->
        case Map.get(state.requests, identity.request_key) do
          nil ->
            case write.(state) do
              {{:ok, response}, next_state} ->
                receipt = CheckpointRequest.receipt(identity, response, operation)
                {{:ok, response}, put_in(next_state, [:requests, identity.request_key], receipt)}

              other ->
                other
            end

          receipt ->
            exists? =
              Map.has_key?(state.models, receipt.model_id) and
                Map.has_key?(state.versions, receipt.version_id)

            {CheckpointRequest.replay(receipt, identity, attrs, exists?), state}
        end
    end
  end

  def update_version(version_id, attrs) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.versions, version_id) do
        nil ->
          {:error, state}

        version ->
          updated =
            version |> Map.merge(attrs) |> Map.put("updated_at", DateTime.utc_now(:second))

          {{:ok, updated}, put_in(state, [:versions, version_id], updated)}
      end
    end)
  end

  def delete_version(version_id) do
    MemorySnapshot.get_and_update(__MODULE__, fn state ->
      case Map.get(state.versions, version_id) do
        nil ->
          {:error, state}

        version ->
          next_state = update_in(state, [:versions], &Map.delete(&1, version_id))
          latest = List.first(list_versions_for_state(next_state, version["model_id"])) || %{}

          next_state =
            update_in(next_state, [:models, version["model_id"]], fn model ->
              model
              |> Map.put("latest_version_id", latest["version_id"])
              |> Map.put("latest_version_number", latest["version_number"] || 0)
              |> Map.put("updated_at", DateTime.utc_now(:second))
            end)

          {{:ok, version}, next_state}
      end
    end)
  end

  def reset do
    MemorySnapshot.update(__MODULE__, fn _ ->
      empty_state()
    end)

    :ok
  end

  defp empty_state,
    do: %{
      projects: %{},
      models: %{},
      versions: %{},
      requests: %{},
      project_requests: %{},
      scripts: %{}
    }

  defp list_models_for_state(state, project_id) do
    state.models
    |> Map.values()
    |> Enum.filter(&(&1["project_id"] == project_id))
    |> Enum.sort_by(& &1["updated_at"], {:desc, DateTime})
  end

  defp list_versions_for_state(state, model_id) do
    state.versions
    |> Map.values()
    |> Enum.filter(&(&1["model_id"] == model_id))
    |> Enum.sort_by(& &1["version_number"], :desc)
  end

  defp build_version(project_id, model, attrs) do
    timestamp = DateTime.utc_now(:second)
    next_number = model["latest_version_number"] || 0

    %{
      "version_id" => attrs["version_id"] || random_id(),
      "project_id" => project_id,
      "model_id" => model["model_id"],
      "name" => attrs["name"] || model["name"],
      "version_number" => next_number + 1,
      "kind" => attrs["kind"] || model["kind"],
      "material" => attrs["material"] || model["material"],
      "model_schema_version" => attrs["model_schema_version"] || model["model_schema_version"],
      "payload" => attrs["payload"] || model["payload"],
      "inserted_at" => timestamp,
      "updated_at" => timestamp
    }
  end

  defp random_id do
    :crypto.strong_rand_bytes(8) |> Base.encode16(case: :lower)
  end
end
