defmodule KyuubikiWeb.Library.CheckpointDocumentIdentityTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase
  alias KyuubikiWeb.Library.{CheckpointRequest, MemoryBackend}
  alias KyuubikiWeb.Storage
  alias KyuubikiWeb.Storage.{CheckpointRequestRecord, MemorySnapshot}

  @create "article-save-attempt-A"
  @append "article-save-attempt-B"

  setup do
    {:ok, project} = Library.create_project(%{"name" => "River notes"})
    parent = project["project_id"]

    {:ok, model} =
      Library.create_model(parent, %{
        "request_id" => @create,
        "name" => "Article",
        "kind" => "document",
        "payload" => %{"text" => "River notes A"}
      })

    {:ok, version} =
      Library.create_version(model["model_id"], %{
        "request_id" => @append,
        "expected_version_id" => model["latest_version_id"],
        "payload" => %{"text" => "River notes B"}
      })

    %{
      project: parent,
      model: model["model_id"],
      initial: model["latest_version_id"],
      appended: version["version_id"]
    }
  end

  for op <- [:model, :version] do
    test "first #{op} lookup refuses a different existing version of the same document", f do
      {parent, id, other} =
        case unquote(op) do
          :model -> {f.project, @create, f.appended}
          :version -> {f.model, @append, f.initial}
        end

      key = CheckpointRequest.lookup_key(unquote(op), parent, id)
      replace_receipt_fields(key, %{version_id: other})

      assert Library.get_checkpoint(unquote(op), parent, id) ==
               {:error, :checkpoint_receipt_mismatch}

      response = get(unquote(op), parent, id)
      assert response.status == 422
      assert get_resp_header(response, "cache-control") == ["no-store"]
      assert Jason.decode!(response.resp_body) == %{"error" => "checkpoint_receipt_mismatch"}
      assert {:ok, [_, _]} = Library.list_versions(f.model)
    end
  end

  test "the first saved version is independent of the current head and its text", f do
    for {operation, parent, id, version_id} <- [
          {:model, f.project, @create, f.initial},
          {:version, f.model, @append, f.appended}
        ] do
      response = get(operation, parent, id)
      assert response.status == 200
      assert %{"checkpoint" => entry} = Jason.decode!(response.resp_body)
      assert entry["version_id"] == version_id

      assert entry["write_identity"] ==
               identity(operation, parent, id, f, version_id, "committed")

      refute response.resp_body =~ "River notes"
      refute response.resp_body =~ id
    end

    assert {:ok, _} = Library.delete_version(f.appended)
    response = get(:version, f.model, @append)
    assert %{"checkpoint" => %{"status" => "deleted"} = entry} = Jason.decode!(response.resp_body)

    assert entry["write_identity"] ==
             identity(:version, f.model, @append, f, f.appended, "deleted")

    assert {:ok, [_]} = Library.list_versions(f.model)
  end

  test "without the original write metadata neither an existing nor a missing revision can be certified",
       f do
    key = CheckpointRequest.lookup_key(:version, f.model, @append)
    replace_receipt_fields(key, %{response_meta: %{}})
    assert get(:version, f.model, @append).status == 422
    assert {:ok, _} = Library.delete_version(f.appended)
    assert get(:version, f.model, @append).status == 422

    assert {:ok, %{"status" => "committed", "version_id" => version}} =
             Library.get_checkpoint(:model, f.project, @create)

    assert version == f.initial
  end

  test "a foreign owner or a different request is not evidence of deletion", f do
    key = CheckpointRequest.lookup_key(:version, f.model, @append)
    meta = %{"project_id" => f.project, "model_id" => f.model, "version_id" => f.appended}

    receipt = %{
      request_key: key,
      project_id: f.project,
      model_id: f.model,
      version_id: f.appended,
      response_meta: meta
    }

    for {saved, model, version} <- [
          {%{receipt | request_key: "another-request"}, meta, meta},
          {receipt, %{}, meta},
          {receipt, nil, meta},
          {receipt, %{meta | "project_id" => "elsewhere"}, nil},
          {receipt, meta, %{meta | "model_id" => "foreign"}},
          {receipt, meta, %{meta | "version_id" => f.initial}}
        ] do
      get_row = fn
        :receipt, ^key -> saved
        :model, _ -> model
        :version, _ -> version
      end

      assert CheckpointRequest.lookup(:version, f.model, @append, get_row) ==
               {:error, :checkpoint_receipt_mismatch}
    end
  end

  defp get(operation, parent, id) do
    conn(:get, "/api/v1/checkpoints/#{operation}/#{parent}/#{id}") |> Router.call(@opts)
  end

  defp identity(operation, parent, id, fixture, version, status) do
    key = sha([Atom.to_string(operation), parent, id])
    sha(["checkpoint-origin/v1", key, fixture.project, fixture.model, version, status])
  end

  defp sha(value) do
    :crypto.hash(:sha256, Jason.encode!(value)) |> Base.encode16(case: :lower)
  end

  # Change one source of identity at a time; do not rewrite the saved document.
  defp replace_receipt_fields(key, fields) do
    if Storage.sql?() do
      repo = Storage.repo_module!()
      row = apply(repo, :get!, [CheckpointRequestRecord, key])
      apply(repo, :update!, [Ecto.Changeset.change(row, fields)])
    else
      MemorySnapshot.update(MemoryBackend, fn state ->
        update_in(state, [:requests, key], &Map.merge(&1, fields))
      end)
    end
  end
end
