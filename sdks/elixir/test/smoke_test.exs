defmodule KyuubikiSdk.SmokeTest do
  use ExUnit.Case, async: false

  alias KyuubikiSdk.AgentClient
  alias KyuubikiSdk.ControlPlaneClient, as: Library
  alias KyuubikiSdk.Session

  setup do
    parent = self()

    {:ok, listener} =
      :gen_tcp.listen(0, [:binary, packet: 0, active: false, reuseaddr: true])

    {:ok, port} = :inet.port(listener)

    acceptor =
      spawn_link(fn ->
        accept_loop(listener, parent)
      end)

    on_exit(fn ->
      Process.exit(acceptor, :kill)
      :gen_tcp.close(listener)
    end)

    {:ok, base_url: "http://127.0.0.1:#{port}"}
  end

  test "library receipts are read-only and guarded writes never fall back", %{base_url: url} do
    c = Library.new(url)
    id = "save-request-123456"
    data = %{request_id: id, payload: %{tip_force: 140}}
    assert {:ok, %{"projects" => []}} = Library.list_projects(c)
    assert {:ok, %{"project" => "p1"}} = Library.create_project(c, data)
    assert {:ok, %{"model" => "m1"}} = Library.create_model(c, "p1", data)
    assert {:ok, %{"checkpoint" => "m1"}} = Library.fetch_checkpoint(c, :model, "p1", id)
    assert {:ok, %{"version" => "v2"}} = Library.create_model_version(c, "m1", "v1", data)
    assert {:ok, %{"checkpoint" => "v2"}} = Library.fetch_checkpoint(c, "version", "m1", id)
    assert {:ok, %{"version" => "v2"}} = Library.fetch_model_version(c, "v2")
    assert {:ok, %{"models" => ["m1"]}} = Library.fetch_project_bundle(c, "p1")

    for _ <- 1..8, do: assert_receive(:handled_request)

    for {base, code} <- [{"stale", 409}, {"unsupported", 404}] do
      assert {:error, %{status_code: ^code}} = Library.create_model_version(c, "m1", base, data)
      assert_receive :handled_request
    end

    refute_receive :handled_request
  end

  test "invalid or ambiguous library ids are refused before transport", %{base_url: url} do
    c = Library.new(url)
    id = "save-request-123456"
    body = %{"request_id" => id}

    for reply <- [
          Library.create_project(c, %{}),
          Library.create_project(c, Map.put(body, :request_id, id)),
          Library.create_model(c, "p1/p2", body),
          Library.create_model_version(c, "m1", "", body),
          Library.create_model_version(c, "m1", "v1", Map.put(body, :expected_version_id, "v2")),
          Library.create_model_version(
            c,
            "m1",
            "v1",
            Map.merge(body, %{"expected_version_id" => "v1", expected_version_id: "v1"})
          ),
          Library.fetch_checkpoint(c, "project", "p1", id),
          Library.fetch_checkpoint(c, :version, "m1", String.duplicate("s", 15)),
          Library.fetch_checkpoint(c, :version, "m1", String.duplicate("s", 129)),
          Library.fetch_model_version(c, "v1?other"),
          Library.fetch_project_bundle(c, "..")
        ],
        do: assert({:error, %{type: :validation}} = reply)

    refute_receive :handled_request
  end

  test "agent client runs a study and browses chunks", %{base_url: base_url} do
    session = Session.new(base_url: base_url)

    {:ok, outcome} =
      AgentClient.run_study(session, "truss_2d", %{"nodes" => [], "elements" => []},
        timeout: 5_000
      )

    assert get_in(outcome, [:terminal, "job", "status"]) == "completed"
    assert is_map(outcome.result)

    {:ok, page} =
      AgentClient.browse_result_chunks(session, "job-smoke", "nodes", offset: 0, limit: 2)

    assert page["returned"] == 2
    assert page["total"] == 3
  end

  test "control plane lists and fetches workflow operators", %{base_url: base_url} do
    client = KyuubikiSdk.ControlPlaneClient.new(base_url)

    {:ok, operators} = KyuubikiSdk.ControlPlaneClient.list_workflow_operators(client)
    assert Enum.at(operators["operators"], 0)["id"] == "solver.truss_2d"

    {:ok, workflow} =
      KyuubikiSdk.ControlPlaneClient.fetch_workflow_catalog_workflow(
        client,
        "workflow.test-graph"
      )

    assert workflow["workflow"]["graph"]["id"] == "workflow.test-graph"

    {:ok, filtered} =
      KyuubikiSdk.ControlPlaneClient.list_workflow_operators(client,
        domain: "structural",
        family: "solver"
      )

    assert Enum.at(filtered["operators"], 0)["family"] == "solver"

    {:ok, operator} =
      KyuubikiSdk.ControlPlaneClient.fetch_workflow_operator(client, "solver.truss_2d")

    assert operator["operator"]["kind"] == "solver"
  end

  test "agent client runs workflow jobs", %{base_url: base_url} do
    session = Session.new(base_url: base_url)

    {:ok, catalog_outcome} =
      AgentClient.run_workflow_catalog(
        session,
        "workflow.test-graph",
        %{"mesh" => %{"project_id" => "demo"}},
        timeout: 5_000
      )

    assert get_in(catalog_outcome, [:terminal, "job", "status"]) == "completed"

    assert get_in(catalog_outcome, [:result, "result", "artifacts", "mesh.result", "artifact_id"]) ==
             "artifact.catalog.result"

    assert get_in(catalog_outcome, [
             :validated_outputs,
             "artifacts",
             "output.mesh_result",
             "artifact_id"
           ]) ==
             "artifact.catalog.result"

    assert get_in(catalog_outcome, [:workflow_runtime, "run_id"]) == "run-workflow-catalog"

    assert get_in(catalog_outcome, [
             :workflow_progression,
             "snapshots",
             Access.at(0),
             "current_node"
           ]) == "output"

    graph_definition = %{
      "schema_version" => "kyuubiki.workflow-graph/v1",
      "id" => "workflow.test-inline",
      "name" => "Inline Graph",
      "version" => "1.0.0",
      "entry_nodes" => ["input"],
      "output_nodes" => ["output"],
      "nodes" => [
        %{
          "id" => "input",
          "kind" => "input",
          "inputs" => [],
          "outputs" => [%{"id" => "mesh", "artifact_type" => "mesh.input"}]
        },
        %{
          "id" => "solve",
          "kind" => "solve",
          "operator_id" => "solver.truss_2d",
          "inputs" => [],
          "outputs" => []
        },
        %{
          "id" => "output",
          "kind" => "output",
          "inputs" => [%{"id" => "mesh_result", "artifact_type" => "mesh.result"}],
          "outputs" => []
        }
      ],
      "edges" => []
    }

    {:ok, graph_outcome} =
      AgentClient.run_workflow_graph(
        session,
        graph_definition,
        %{"mesh" => %{"project_id" => "demo"}},
        timeout: 5_000
      )

    assert get_in(graph_outcome, [:terminal, "job", "status"]) == "completed"

    assert get_in(graph_outcome, [:result, "result", "artifacts", "mesh.result", "artifact_id"]) ==
             "artifact.graph.result"

    assert get_in(graph_outcome, [:output_manifest, "graph_id"]) == "workflow.test-inline"

    assert get_in(graph_outcome, [
             :validated_outputs,
             "artifacts",
             "output.mesh_result",
             "artifact_id"
           ]) ==
             "artifact.graph.result"

    assert get_in(graph_outcome, [:workflow_runtime, "current_node"]) == "output"

    assert get_in(graph_outcome, [:workflow_progression, "latest", "run_id"]) ==
             "run-workflow-graph"
  end

  test "session supports expanded solve kinds", %{base_url: base_url} do
    session = Session.new(base_url: base_url)

    {:ok, axial} =
      Session.submit_job(session, "axial_bar_1d", %{"nodes" => [], "elements" => []})

    assert axial["job"]["job_id"] == "job-axial"

    {:ok, transport} =
      Session.submit_job(session, "advection_diffusion_bar_1d", %{"nodes" => [], "elements" => []})

    assert transport["job"]["job_id"] == "job-transport"

    {:ok, thermal_frame} =
      Session.submit_job(session, "thermal_frame_3d", %{"nodes" => [], "elements" => []})

    assert thermal_frame["job"]["job_id"] == "job-thermal-frame-3d"
  end

  test "session supports direct rpc for advanced solve kinds" do
    {:ok, listener} =
      :gen_tcp.listen(0, [:binary, packet: 0, active: false, reuseaddr: true])

    {:ok, port} = :inet.port(listener)

    server =
      spawn_link(fn ->
        for expected <- [
              "solve_modal_frame_2d",
              "solve_nonlinear_spring_1d",
              "solve_contact_gap_1d",
              "solve_acoustic_bar_1d",
              "solve_stokes_flow_plane_quad_2d",
              "solve_stokes_flow_plane_triangle_2d",
              "solve_advection_diffusion_bar_1d",
              "release_operator_package_job"
            ] do
          {:ok, socket} = :gen_tcp.accept(listener)
          {:ok, <<size::unsigned-big-32>>} = :gen_tcp.recv(socket, 4)
          {:ok, payload} = :gen_tcp.recv(socket, size)
          request = Jason.decode!(payload)
          assert request["method"] == expected

          response =
            Jason.encode!(%{
              ok: true,
              result: %{
                "solver" => String.replace_prefix(expected, "solve_", ""),
                "input" => request["params"]
              }
            })

          :ok = :gen_tcp.send(socket, <<byte_size(response)::unsigned-big-32, response::binary>>)
          :gen_tcp.close(socket)
        end
      end)

    on_exit(fn ->
      Process.exit(server, :kill)
      :gen_tcp.close(listener)
    end)

    session = Session.new(rpc_host: "127.0.0.1", rpc_port: port)

    {:ok, modal} =
      Session.solve_direct(session, "modal_frame_2d", %{"nodes" => [], "elements" => []})

    {:ok, nonlinear} =
      Session.solve_direct(session, "nonlinear_spring_1d", %{"nodes" => [], "elements" => []})

    {:ok, contact} =
      Session.solve_direct(session, "contact_gap_1d", %{
        "nodes" => [],
        "elements" => [],
        "contacts" => []
      })

    {:ok, acoustic} =
      Session.solve_direct(session, "acoustic_bar_1d", %{"nodes" => [], "elements" => []})

    {:ok, stokes} =
      Session.solve_direct(session, "stokes_flow_quad_2d", %{"nodes" => [], "elements" => []})

    {:ok, stokes_triangle} =
      Session.solve_direct(session, "stokes_flow_triangle_2d", %{
        "nodes" => [],
        "elements" => []
      })

    {:ok, transport} =
      Session.solve_direct(session, "advection_diffusion_bar_1d", %{
        "nodes" => [],
        "elements" => []
      })

    {:ok, release} =
      KyuubikiSdk.SolverRpcClient.release_operator_package_job(
        session.solver_rpc,
        "operator-job-42"
      )

    assert modal["solver"] == "modal_frame_2d"
    assert nonlinear["solver"] == "nonlinear_spring_1d"
    assert contact["solver"] == "contact_gap_1d"
    assert acoustic["solver"] == "acoustic_bar_1d"
    assert stokes["solver"] == "stokes_flow_plane_quad_2d"
    assert stokes_triangle["solver"] == "stokes_flow_plane_triangle_2d"
    assert transport["solver"] == "advection_diffusion_bar_1d"
    assert release.result["input"]["job_id"] == "operator-job-42"
  end

  defp accept_loop(listener, parent) do
    {:ok, socket} = :gen_tcp.accept(listener)
    handle_socket(socket)
    send(parent, :handled_request)
    accept_loop(listener, parent)
  end

  defp handle_socket(socket) do
    {:ok, request} = :gen_tcp.recv(socket, 0)
    [request_line | _rest] = String.split(request, "\r\n")
    [method, path, _version] = String.split(request_line, " ")

    response =
      case {method, path} do
        {"GET", "/api/v1/projects"} ->
          json_response(200, %{projects: []})

        {"POST", "/api/v1/projects"} ->
          json_response(201, %{project: "p1"})

        {"POST", "/api/v1/projects/p1/models"} ->
          json_response(201, %{model: "m1"})

        {"GET", "/api/v1/checkpoints/model/p1/save-request-123456"} ->
          json_response(200, %{checkpoint: "m1"})

        {"POST", "/api/v1/models/m1/versions/after/v1"} ->
          json_response(201, %{version: "v2"})

        {"POST", "/api/v1/models/m1/versions/after/stale"} ->
          json_response(409, %{error: "checkpoint_superseded"})

        {"GET", "/api/v1/checkpoints/version/m1/save-request-123456"} ->
          json_response(200, %{checkpoint: "v2"})

        {"GET", "/api/v1/model-versions/v2"} ->
          json_response(200, %{version: "v2"})

        {"GET", "/api/v1/projects/p1/bundle"} ->
          json_response(200, %{models: ["m1"]})

        {"POST", "/api/v1/fem/truss-2d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-smoke", "status" => "queued"}})

        {"POST", "/api/v1/fem/axial-bar/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-axial", "status" => "queued"}})

        {"POST", "/api/v1/fem/advection-diffusion-bar-1d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-transport", "status" => "queued"}})

        {"POST", "/api/v1/fem/thermal-frame-3d/jobs"} ->
          json_response(202, %{
            "job" => %{"job_id" => "job-thermal-frame-3d", "status" => "queued"}
          })

        {"POST", "/api/v1/workflows/catalog/workflow.test-graph/jobs"} ->
          json_response(202, %{
            "job" => %{"job_id" => "workflow-catalog-job", "status" => "queued"}
          })

        {"GET", "/api/v1/workflows/catalog/workflow.test-graph"} ->
          json_response(200, %{
            "workflow" => %{
              "id" => "workflow.test-graph",
              "graph" => %{
                "schema_version" => "kyuubiki.workflow-graph/v1",
                "id" => "workflow.test-graph",
                "name" => "Test Graph",
                "version" => "1.0.0",
                "entry_nodes" => ["input"],
                "output_nodes" => ["output"],
                "nodes" => [
                  %{
                    "id" => "input",
                    "kind" => "input",
                    "inputs" => [],
                    "outputs" => [%{"id" => "mesh", "artifact_type" => "mesh.input"}]
                  },
                  %{
                    "id" => "output",
                    "kind" => "output",
                    "inputs" => [%{"id" => "mesh_result", "artifact_type" => "mesh.result"}],
                    "outputs" => []
                  }
                ],
                "edges" => []
              }
            }
          })

        {"POST", "/api/v1/workflows/graph/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "workflow-graph-job", "status" => "queued"}})

        {"GET", "/api/v1/operators"} ->
          json_response(200, %{
            "operators" => [
              %{
                "id" => "solver.truss_2d",
                "version" => "1.0.0",
                "domain" => "structural",
                "family" => "solver",
                "kind" => "solver",
                "summary" => "Smoke operator"
              }
            ]
          })

        {"GET", "/api/v1/operators?domain=structural&family=solver"} ->
          json_response(200, %{
            "operators" => [
              %{
                "id" => "solver.truss_2d",
                "version" => "1.0.0",
                "domain" => "structural",
                "family" => "solver",
                "kind" => "solver",
                "summary" => "Smoke operator"
              }
            ]
          })

        {"GET", "/api/v1/operators/solver.truss_2d"} ->
          json_response(200, %{
            "operator" => %{
              "id" => "solver.truss_2d",
              "version" => "1.0.0",
              "domain" => "structural",
              "family" => "solver",
              "kind" => "solver",
              "summary" => "Smoke operator"
            }
          })

        {"GET", "/api/v1/jobs/job-smoke"} ->
          json_response(200, %{
            "job" => %{"job_id" => "job-smoke", "status" => "completed", "progress" => 1.0}
          })

        {"GET", "/api/v1/jobs/workflow-catalog-job"} ->
          json_response(200, %{
            "job" => %{
              "job_id" => "workflow-catalog-job",
              "status" => "completed",
              "progress" => 1.0,
              "current_node" => "output",
              "completed_nodes" => ["input", "output"],
              "progress_events" => [%{"node_id" => "output", "status" => "completed"}]
            }
          })

        {"GET", "/api/v1/jobs/workflow-graph-job"} ->
          json_response(200, %{
            "job" => %{
              "job_id" => "workflow-graph-job",
              "status" => "completed",
              "progress" => 1.0,
              "current_node" => "output",
              "completed_nodes" => ["input", "solve", "output"],
              "progress_events" => [%{"node_id" => "solve", "status" => "completed"}]
            }
          })

        {"GET", "/api/v1/results/job-smoke"} ->
          json_response(200, %{
            "job_id" => "job-smoke",
            "result" => %{
              "nodes" => [
                %{"index" => 0, "id" => "n0"},
                %{"index" => 1, "id" => "n1"},
                %{"index" => 2, "id" => "n2"}
              ],
              "elements" => [%{"index" => 0, "id" => "e0"}],
              "max_displacement" => 1.0e-6,
              "max_stress" => 7.0e4
            }
          })

        {"GET", "/api/v1/results/workflow-catalog-job"} ->
          json_response(200, %{
            "job_id" => "workflow-catalog-job",
            "result" => %{
              "workflow_id" => "workflow.test-graph",
              "run_id" => "run-workflow-catalog",
              "status" => "completed",
              "current_node" => "output",
              "completed_nodes" => ["input", "output"],
              "progress_events" => [%{"node_id" => "output", "status" => "completed"}],
              "artifacts" => %{"mesh.result" => %{"artifact_id" => "artifact.catalog.result"}}
            }
          })

        {"GET", "/api/v1/results/workflow-graph-job"} ->
          json_response(200, %{
            "job_id" => "workflow-graph-job",
            "result" => %{
              "workflow_id" => "workflow.test-inline",
              "run_id" => "run-workflow-graph",
              "status" => "completed",
              "current_node" => "output",
              "completed_nodes" => ["input", "solve", "output"],
              "progress_events" => [%{"node_id" => "solve", "status" => "completed"}],
              "artifacts" => %{"mesh.result" => %{"artifact_id" => "artifact.graph.result"}}
            }
          })

        {"GET", "/api/v1/results/job-smoke/chunks/nodes?offset=0&limit=2"} ->
          json_response(200, %{
            "job_id" => "job-smoke",
            "kind" => "nodes",
            "offset" => 0,
            "limit" => 2,
            "returned" => 2,
            "total" => 3,
            "items" => [%{"index" => 0, "id" => "n0"}, %{"index" => 1, "id" => "n1"}]
          })

        _ ->
          json_response(404, %{"error" => "not_found"})
      end

    :ok = :gen_tcp.send(socket, response)
    :gen_tcp.close(socket)
  end

  defp json_response(status, payload) do
    body = Jason.encode!(payload)

    reason =
      case status do
        200 -> "OK"
        202 -> "Accepted"
        404 -> "Not Found"
        _ -> "OK"
      end

    [
      "HTTP/1.1 ",
      Integer.to_string(status),
      " ",
      reason,
      "\r\nServer: kyuubiki-smoke\r\nDate: Tue, 15 Apr 2026 00:00:00 GMT\r\nContent-Type: application/json\r\nContent-Length: ",
      Integer.to_string(byte_size(body)),
      "\r\nConnection: close\r\n\r\n",
      body
    ]
    |> IO.iodata_to_binary()
  end
end
