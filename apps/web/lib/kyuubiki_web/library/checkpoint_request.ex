defmodule KyuubikiWeb.Library.CheckpointRequest do
  @moduledoc false

  def normalize(attrs) do
    case Map.get(attrs, "request_id", Map.get(attrs, :request_id)) do
      nil ->
        {:ok, nil}

      id when is_binary(id) ->
        if Regex.match?(~r/\A[A-Za-z0-9_-]{16,128}\z/, id),
          do: {:ok, id},
          else: {:error, :invalid_checkpoint_request_id}

      _ ->
        {:error, :invalid_checkpoint_request_id}
    end
  end

  def identify(operation, attrs) do
    if id = attrs["request_id"] do
      parent = if operation == :model, do: attrs["project_id"], else: attrs["model_id"]
      # Unguarded requests omit the key, preserving existing receipt digests.
      content =
        Map.take(attrs, ~w(name kind material model_schema_version payload expected_version_id))

      %{
        request_key: lookup_key(operation, parent, id),
        request_digest: digest(content)
      }
    end
  end

  def guard_version(attrs, latest) do
    case Map.fetch(attrs, "expected_version_id") do
      :error -> :ok
      {:ok, ^latest} when is_binary(latest) -> :ok
      _ -> {:error, :checkpoint_superseded}
    end
  end

  def lookup_key(operation, parent, id), do: digest([Atom.to_string(operation), parent, id])

  # A read-only receipt lookup never needs or returns the submitted mesh payload.
  # Unknown means not observed yet, not permission to submit a replacement write.
  def lookup(operation, parent, id, get) do
    key = lookup_key(operation, parent, id)

    case get.(:receipt, key) do
      nil ->
        {:ok, %{"status" => "unknown"}}

      %{request_key: ^key} = receipt ->
        # The separate write-time response, not today's head or a second lookup
        # of the same index, identifies the version even after it was deleted.
        with {:ok, {project, model, version}} <- original_ids(receipt, operation, parent),
             {:ok, status} <- availability(get.(:model, model), get.(:version, version), receipt) do
          {:ok,
           %{
             "status" => status,
             "project_id" => project,
             "model_id" => model,
             "version_id" => version,
             "write_identity" =>
               digest(["checkpoint-origin/v1", key, project, model, version, status])
           }}
        end

      _ ->
        {:error, :checkpoint_receipt_mismatch}
    end
  end

  defp original_ids(receipt, operation, parent) do
    version_field = if operation == :model, do: "latest_version_id", else: "version_id"
    parent_field = if operation == :model, do: "project_id", else: "model_id"

    with %{response_meta: %{"project_id" => project, "model_id" => model} = meta} <- receipt,
         ^parent <- meta[parent_field],
         version when is_binary(version) and version != "" <- meta[version_field],
         true <- is_binary(model) and model != "" and is_binary(project) and project != "",
         %{project_id: ^project, model_id: ^model, version_id: ^version} <- receipt do
      {:ok, {project, model, version}}
    else
      _ -> {:error, :checkpoint_receipt_mismatch}
    end
  end

  defp availability(model, version, receipt) do
    cond do
      is_nil(model) and is_nil(version) ->
        {:ok, "deleted"}

      not same_owner?(model, receipt) ->
        {:error, :checkpoint_receipt_mismatch}

      is_nil(version) ->
        {:ok, "deleted"}

      same_owner?(version, receipt) and field(version, :version_id) == receipt.version_id ->
        {:ok, "committed"}

      true ->
        {:error, :checkpoint_receipt_mismatch}
    end
  end

  defp same_owner?(row, receipt) do
    is_map(row) and field(row, :project_id) == receipt.project_id and
      field(row, :model_id) == receipt.model_id
  end

  # Ecto fields are atoms; the memory store uses the wire representation.
  defp field(row, name), do: Map.get(row, name, Map.get(row, Atom.to_string(name)))

  def receipt(identity, response, operation) do
    version_id =
      if operation == :model, do: response["latest_version_id"], else: response["version_id"]

    Map.merge(identity, %{
      project_id: response["project_id"],
      model_id: response["model_id"],
      version_id: version_id,
      response_meta: without_payload(response)
    })
  end

  def replay(receipt, identity, attrs, exists?) do
    cond do
      receipt.request_digest != identity.request_digest -> {:error, :checkpoint_request_conflict}
      not exists? -> {:error, :checkpoint_result_deleted}
      true -> {:ok, with_payload(receipt.response_meta, attrs["payload"])}
    end
  end

  # Receipts keep only small response metadata, never a second copy of mesh geometry.
  defp without_payload(response) do
    response = Map.delete(response, "payload")

    if Map.has_key?(response, "versions"),
      do:
        Map.update!(
          response,
          "versions",
          &Enum.map(&1, fn version -> Map.delete(version, "payload") end)
        ),
      else: response
  end

  defp with_payload(response, payload) do
    response = Map.put(response, "payload", payload)

    if Map.has_key?(response, "versions"),
      do:
        Map.update!(
          response,
          "versions",
          &Enum.map(&1, fn version -> Map.put(version, "payload", payload) end)
        ),
      else: response
  end

  defp digest(value), do: :crypto.hash(:sha256, canonical(value)) |> Base.encode16(case: :lower)

  defp canonical(value) when is_map(value) do
    entries =
      value
      |> Enum.sort_by(fn {key, _} -> key end)
      |> Enum.map(fn {key, item} -> [Jason.encode!(key), ":", canonical(item)] end)

    ["{", Enum.intersperse(entries, ","), "}"]
  end

  defp canonical(value) when is_list(value),
    do: ["[", Enum.intersperse(Enum.map(value, &canonical/1), ","), "]"]

  defp canonical(value), do: Jason.encode!(value)
end
