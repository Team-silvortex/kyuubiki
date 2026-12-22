defmodule KyuubikiWeb.Library.ProjectScripts do
  @moduledoc false

  @schema "kyuubiki.project-lese/v1"
  @guid ~r/\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/
  @name ~r/\A[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.lese\z/
  @device ~r/\A(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i
  @paste ~r/\b(?:api[_-]?key|access[_-]?token|password|authorization)\b["']?\s*[:=]\s*["']\S|\bbearer[ \t]+\S+|\bsk-[\w-]{16,}/i

  def schema, do: @schema

  def empty(project_id) do
    %{
      "project_id" => project_id,
      "revision" => 0,
      "lese" => %{"schema_version" => @schema, "scripts" => [], "bindings" => []}
    }
  end

  def validate(
        %{
          "base_revision" => revision,
          "lese" =>
            %{
              "schema_version" => @schema,
              "scripts" => scripts,
              "bindings" => bindings
            } = assets
        } = update
      )
      when map_size(update) == 2 and map_size(assets) == 3 and
             is_integer(revision) and revision >= 0 and is_list(scripts) and length(scripts) <= 32 and
             is_list(bindings) and length(bindings) <= 256 do
    with true <- Enum.all?(scripts, &valid_script?/1),
         true <- Enum.sum(Enum.map(scripts, &byte_size(&1["source"]))) <= 262_144,
         ids = MapSet.new(scripts, & &1["guid"]),
         true <- MapSet.size(ids) == length(scripts),
         true <- MapSet.size(MapSet.new(scripts, &String.downcase(&1["name"]))) == length(scripts),
         true <- Enum.all?(bindings, &valid_binding?(&1, ids)),
         true <- MapSet.size(MapSet.new(bindings)) == length(bindings) do
      {:ok, revision, assets}
    else
      _ -> {:error, :invalid_project_scripts}
    end
  end

  def validate(_), do: {:error, :invalid_project_scripts}

  defp valid_script?(%{"guid" => guid, "name" => name, "source" => source} = script)
       when map_size(script) == 3 and is_binary(guid) and is_binary(name) and
              is_binary(source) and byte_size(source) <= 65_536 do
    Regex.match?(@guid, guid) and Regex.match?(@name, name) and not Regex.match?(@device, name) and
      String.valid?(source) and String.trim(source) != "" and not String.contains?(source, <<0>>) and
      not Regex.match?(@paste, source)
  end

  defp valid_script?(_), do: false

  defp valid_binding?(%{"script_guid" => guid, "model_id" => owner} = link, ids)
       when map_size(link) == 2 and
              (is_nil(owner) or (is_binary(owner) and byte_size(owner) in 1..256)),
       do: MapSet.member?(ids, guid)

  defp valid_binding?(_, _), do: false

  # A repeated request after a lost response is safe only if the committed asset set matches.
  def change(current, base, assets, existing_owners) do
    cond do
      current["revision"] != base and
          not (current["revision"] == base + 1 and current["lese"] == assets) ->
        {:error, :project_scripts_conflict}

      current["lese"] == assets ->
        {:ok, current}

      Enum.all?(
        assets["bindings"],
        &(is_nil(&1["model_id"]) or MapSet.member?(existing_owners, &1["model_id"]))
      ) ->
        {:ok, %{current | "revision" => base + 1, "lese" => assets}}

      true ->
        {:error, :project_script_model_missing}
    end
  end

  def detach(current, model_id) do
    links = current["lese"]["bindings"]
    kept = Enum.reject(links, &(&1["model_id"] == model_id))

    if kept == links do
      current
    else
      current
      |> put_in(["lese", "bindings"], kept)
      |> Map.update!("revision", &(&1 + 1))
    end
  end
end
