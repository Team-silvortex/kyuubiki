defmodule KyuubikiWeb.Api.ModelArtifactTransportTest do
  use KyuubikiWeb.TestSupport.ApiRouterCase

  alias KyuubikiWeb.ModelArtifactStore
  alias KyuubikiWeb.Persistence

  test "streams a model artifact, exposes metadata, and resolves its immutable reference" do
    model = %{
      "nodes" => [%{"id" => "n0", "x" => 0.0, "y" => 0.0}],
      "elements" => [%{"id" => "e0", "node_i" => 0, "node_j" => 0}]
    }

    encoded_model = Jason.encode!(model)

    artifact = upload_model(encoded_model)
    artifact_id = artifact["artifact_id"]
    assert artifact["sha256"] == artifact_id
    assert artifact["size_bytes"] == byte_size(encoded_model)
    assert byte_size(artifact_id) == 64

    metadata =
      :get
      |> conn("/api/v1/model-artifacts/#{artifact_id}")
      |> Router.call(@opts)

    assert metadata.status == 200
    assert Jason.decode!(metadata.resp_body)["artifact"]["artifact_id"] == artifact_id

    content =
      :get
      |> conn("/api/v1/model-artifacts/#{artifact_id}/content")
      |> put_req_header("x-kyuubiki-cluster-ts", System.system_time(:millisecond) |> to_string())
      |> put_req_header("x-kyuubiki-cluster-nonce", "artifact-content-test")
      |> Router.call(@opts)

    assert content.status == 200
    assert content.resp_body == encoded_model
    assert get_resp_header(content, "x-kyuubiki-sha256") == [artifact_id]

    assert {:ok, %{"model_artifact_ref" => ^artifact}} =
             ModelArtifactStore.prepare_agent_params(%{"model_artifact_ref" => artifact})

    assert {:ok, resolved} =
             ModelArtifactStore.resolve_model_params(%{
               "model_artifact_ref" => artifact,
               "project_id" => "project-artifact"
             })

    assert resolved["nodes"] == model["nodes"]
    assert resolved["elements"] == model["elements"]
    assert resolved["project_id"] == "project-artifact"
  end

  test "rejects oversized artifact declarations before reading the body" do
    declared_size = ModelArtifactStore.descriptor()["max_artifact_bytes"] + 1

    conn =
      conn(:post, "/api/v1/model-artifacts", "{}")
      |> delete_req_header("content-length")
      |> put_req_header("content-length", Integer.to_string(declared_size))
      |> put_req_header("content-type", ModelArtifactStore.media_type())
      |> Router.call(@opts)

    assert conn.status == 413
    assert Jason.decode!(conn.resp_body)["error"] == "model_artifact_too_large"
  end

  test "version binding compares artifact identity, not size or reference display fields" do
    model = %{"nodes" => [%{"id" => "tip", "x" => 1, "load_y" => -1}], "elements" => []}
    saved = upload_model(Jason.encode!(model))
    changed = upload_model(Jason.encode!(put_in(model, ["nodes", Access.at(0), "load_y"], -2)))
    assert saved["size_bytes"] == changed["size_bytes"]
    assert saved["artifact_id"] != changed["artifact_id"]

    version = %{
      "kind" => "beam_1d",
      "payload" => %{"model_artifact_ref" => Map.take(saved, ["artifact_id"])}
    }

    compare = fn ref ->
      KyuubikiWeb.SolverVersionBinding.verify(
        version,
        "solve_beam_1d",
        %{"model_artifact_ref" => ref},
        fn _ -> flunk("an artifact should not be treated as inline input") end
      )
    end

    assert :ok = compare.(saved)
    assert {:error, :model_version_input_mismatch} = compare.(changed)
  end

  defp upload_model(encoded_model) do
    upload =
      :post
      |> conn("/api/v1/model-artifacts", encoded_model)
      |> put_req_header("content-type", ModelArtifactStore.media_type())
      |> put_req_header("content-length", Integer.to_string(byte_size(encoded_model)))
      |> Router.call(@opts)

    assert upload.status == 201
    artifact = Jason.decode!(upload.resp_body)["artifact"]
    on_exit(fn -> File.rm(artifact_path(artifact["artifact_id"])) end)
    artifact
  end

  defp artifact_path(artifact_id) do
    Persistence.data_dir()
    |> Path.join("model-artifacts/sha256")
    |> Path.join(String.slice(artifact_id, 0, 2))
    |> Path.join("#{artifact_id}.json")
  end
end
