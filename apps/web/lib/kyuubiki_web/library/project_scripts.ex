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

  # Studio editors use revision-only saves. A generated study additionally
  # ties its first binding to the exact model head it just read back.
  # A cross-model workflow belongs to the project, not just the last model.
  def validate(%{"expected_heads" => heads, "base_revision" => 0} = attrs)
      when map_size(attrs) == 3,
      do: project_update(Map.delete(attrs, "expected_heads"), heads)

  def validate(%{"append_heads" => heads, "base_revision" => base} = attrs)
      when map_size(attrs) == 3 and is_integer(base) and base > 0,
      do: project_update(Map.delete(attrs, "append_heads"), heads)

  def validate(%{"expected_head" => %{"model_id" => id, "version_id" => version} = head} = attrs)
      when map_size(attrs) == 3 and map_size(head) == 2 and
             is_binary(id) and byte_size(id) in 1..256 and is_binary(version) and
             byte_size(version) in 1..256 do
    with {:ok, 0, assets, nil} <- validate(Map.delete(attrs, "expected_head")),
         true <- String.trim(version) != "" and String.trim(id) != "",
         owners = MapSet.new(assets["bindings"], & &1["model_id"]),
         true <- MapSet.delete(owners, nil) == MapSet.new([id]) do
      {:ok, 0, assets, {id, version}}
    else
      _ -> {:error, :invalid_project_scripts}
    end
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
      {:ok, revision, assets, nil}
    else
      _ -> {:error, :invalid_project_scripts}
    end
  end

  def validate(_), do: {:error, :invalid_project_scripts}

  defp project_update(update, heads) when is_list(heads) and length(heads) in 2..8 do
    with {:ok, base, assets, nil} <- validate(update),
         true <-
           assets["scripts"] != [] and length(assets["scripts"]) == length(assets["bindings"]),
         true <- Enum.all?(assets["bindings"], &is_nil(&1["model_id"])),
         true <- Enum.all?(heads, &valid_head?/1),
         true <- MapSet.size(MapSet.new(heads, & &1["model_id"])) == length(heads),
         true <- MapSet.size(MapSet.new(heads, & &1["version_id"])) == length(heads) do
      pairs = heads |> Enum.map(&{&1["model_id"], &1["version_id"]}) |> Enum.sort()
      {:ok, base, assets, {:project, pairs}}
    else
      _ -> {:error, :invalid_project_scripts}
    end
  end

  defp project_update(_, _), do: {:error, :invalid_project_scripts}

  defp valid_head?(%{"model_id" => id, "version_id" => version} = head)
       when map_size(head) == 2 do
    Enum.all?(
      [id, version],
      &(is_binary(&1) and byte_size(&1) in 1..256 and String.trim(&1) != "")
    )
  end

  defp valid_head?(_), do: false

  def change(current, base, assets, owners, head, latest) do
    with :ok <- check_head(head, latest, owners) do
      append = base > 0 and match?({:project, _}, head)
      change_set(current, base, assets, owners, append)
    end
  end

  defp check_head(nil, _latest, _owners), do: :ok

  # Both backends call this inside their write transaction. Compare the
  # complete owner set and acquire model locks in deterministic order.
  defp check_head({:project, heads}, latest, owners) do
    if MapSet.new(heads, &elem(&1, 0)) == owners and
         Enum.all?(heads, fn {id, version} -> latest.(id) == version end),
       do: :ok,
       else: {:error, :project_script_head_changed}
  end

  defp check_head({id, version}, latest, _owners) do
    if latest.(id) == version, do: :ok, else: {:error, :project_script_head_changed}
  end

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
  defp change_set(current, base, assets, existing_owners, append) do
    cond do
      current["revision"] != base and
          not (current["revision"] == base + 1 and current["lese"] == assets) ->
        {:error, :project_scripts_conflict}

      append and current["revision"] == base and not extends?(current["lese"], assets) ->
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

  # A continuing study can add receipts, never rewrite its baseline.
  defp extends?(previous, assets) do
    Enum.all?(["scripts", "bindings"], fn key ->
      count = length(previous[key])
      count > 0 and length(assets[key]) > count and Enum.take(assets[key], count) == previous[key]
    end)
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
