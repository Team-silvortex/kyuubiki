defmodule KyuubikiSdk.SmokeTest do
  use ExUnit.Case, async: false

  alias KyuubikiSdk.AgentClient
  alias KyuubikiSdk.ControlPlaneClient, as: Library
  alias KyuubikiSdk.Session

  setup do
    parent = self()

    {:ok, listener} =
      :gen_tcp.listen(0, [:binary, ip: {127, 0, 0, 1}, packet: 0, active: false, reuseaddr: true])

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

  test "modal project submission reaches the requested route and rejects direct-only kinds", %{base_url: url} do
    client = Library.new(url)
    assert {:ok, %{"job" => %{"job_id" => "modal-2d"}}} = Library.submit_fem_job(client, :modal_frame_2d, %{})
    assert {:ok, %{"job" => %{"job_id" => "modal-3d"}}} = Library.submit_fem_job(client, "modal_frame_3d", %{})
    assert {:error, _} = Library.submit_fem_job(client, :solid_tetra_p2, %{})
    for _ <- 1..2, do: assert_receive(:handled_request)
    refute_receive :handled_request
  end

  test "result retry uses one submission and one terminal receipt", %{base_url: url} do
    opts = [max_attempts: 2, retry_on: [:server], backoff: 0]

    assert {:ok, run} =
             AgentClient.run_study_with_retry(Session.new(base_url: url), "advection_diffusion_bar_1d", %{}, opts)

    assert run.attempt_count == 2
    assert [%{classification: :server}] = run.attempts
    assert run.result["result"]["max_stress"] == 70_000
    for _ <- 1..4, do: assert_receive(:handled_request)
    refute_receive :handled_request
  end

  test "status and result errors count against one retry budget", %{base_url: url} do
    session = Session.new(base_url: url)
    assert {:error, %{type: :validation}} =
             AgentClient.run_study_with_retry(session, "truss_3d", %{}, max_attempts: 0)

    opts = [max_attempts: 2, retry_on: [:server], backoff: 0]
    assert {:error, %{status_code: 503}} =
             AgentClient.run_study_with_retry(session, "truss_3d", %{}, opts)
    for _ <- 1..4, do: assert_receive(:handled_request)
    refute_receive :handled_request
  end

  test "an uncertain submission is never replayed", %{base_url: url} do
    opts = [max_attempts: 2, retry_on: [:server], backoff: 0]

    assert {:error, %{status_code: 503}} =
             AgentClient.run_study_with_retry(Session.new(base_url: url), "beam_1d", %{}, opts)

    assert_receive :handled_request
    refute_receive :handled_request
  end

  test "a completed job needs a result body unless only status is requested", %{base_url: url} do
    session = Session.new(base_url: url)
    opts = [max_attempts: 2, retry_on: [:rpc], backoff: 0]
    assert {:error, %{code: "result_shape"}} =
             AgentClient.run_study_with_retry(session, "heat_bar_1d", %{}, opts)

    for id <- ["absent", "array"] do
      assert {:error, %{code: "result_shape"}} = Library.fetch_result(session.control_plane, id)
    end

    assert {:ok, %{result: nil}} = AgentClient.fetch_job_bundle(session, "empty", include_result: false)
    for _ <- 1..6, do: assert_receive(:handled_request)
    refute_receive :handled_request
  end

  test "a foreign or missing receipt is indeterminate, not a successful or failed solve", %{base_url: url} do
    session = Session.new(base_url: url)
    for id <- ["wrong-terminal", "wrong-running", "missing-id"] do
      assert {:error, %{code: "job_identity"}} =
               Session.wait_for_job(session, id, poll_interval: 50, timeout: 300)
    end

    assert {:ok, %{terminal: %{"job" => %{"status" => "failed"}}}} =
             Session.wait_for_job(session, "known-failure")

    assert {:error, %{code: "job_identity"}} = Session.submit_workflow_catalog_and_wait(session, "missing-id")
    assert {:error, %{code: "job_identity"}} = AgentClient.run_study(session, "bar_1d", %{})
    assert {:error, %{code: "job_identity"}} = AgentClient.fetch_job_bundle(session, "job-axial")
    assert {:error, %{code: "job_identity"}} = AgentClient.browse_result_chunks(session, "job-axial", "nodes")
    assert {:ok, %{result: nil}} = AgentClient.fetch_job_bundle(session, "job-axial", include_result: false)

    for _ <- 1..12, do: assert_receive(:handled_request)
    refute_receive :handled_request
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

  test "a stream cannot repeat a page or splice collections", %{base_url: url} do
    session = Session.new(base_url: url)

    for id <- ~w(replay changed other-kind short) do
      pages = AgentClient.stream_result_chunks(session, "window-" <> id, "nodes", page_size: 2)
      error = assert_raise KyuubikiSdk.Error, fn -> Enum.take(pages, 2) end
      assert error.code == "result_shape"
    end

    assert {:ok, %{"items" => []}} =
             AgentClient.browse_result_chunks(session, "past-end", "nodes", offset: 5, limit: 0)
    assert [] == Enum.to_list(AgentClient.stream_result_chunks(session, "job-smoke", "nodes", max_pages: 0))
    for _ <- 1..9, do: assert_receive(:handled_request)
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

        {"POST", "/api/v1/fem/heat-bar-1d/jobs"} ->
          json_response(202, %{job: %{job_id: "empty", status: "queued"}})

        {"GET", "/api/v1/jobs/empty"} ->
          json_response(200, %{job: %{job_id: "empty", status: "completed"}})

        {"GET", "/api/v1/results/empty"} ->
          json_response(200, %{job_id: "empty", result: nil})

        {"GET", "/api/v1/results/absent"} ->
          json_response(200, %{job_id: "absent"})

        {"GET", "/api/v1/results/array"} ->
          json_response(200, %{job_id: "array", result: []})

        {"POST", "/api/v1/fem/truss-2d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-smoke", "status" => "queued"}})

        {"POST", "/api/v1/fem/axial-bar/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-axial", "status" => "queued"}})

        {"POST", "/api/v1/fem/truss-3d/jobs"} ->
          json_response(202, %{job: %{job_id: "two-errors", status: "queued"}})

        {"GET", "/api/v1/jobs/two-errors"} ->
          if Process.put(:read_status, true) do
            json_response(200, %{job: %{job_id: "two-errors", status: "completed"}})
          else
            json_response(503, %{error: "status unavailable"})
          end

        {"GET", "/api/v1/results/two-errors"} ->
          json_response(503, %{error: "result unavailable"})

        {"POST", "/api/v1/fem/beam-1d/jobs"} ->
          json_response(503, %{error: "outcome unknown"})

        {"POST", "/api/v1/fem/advection-diffusion-bar-1d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "job-transport", "status" => "queued"}})

        {"GET", "/api/v1/jobs/job-transport"} ->
          json_response(200, %{job: %{job_id: "job-transport", status: "completed"}})

        {"GET", "/api/v1/results/job-transport"} ->
          if Process.put(:read_transport_result, true) do
            json_response(200, %{job_id: "job-transport", result: %{max_stress: 70_000}})
          else
            json_response(503, %{error: "temporary"})
          end

        {"POST", "/api/v1/fem/modal-frame-2d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "modal-2d"}})

        {"POST", "/api/v1/fem/modal-frame-3d/jobs"} ->
          json_response(202, %{"job" => %{"job_id" => "modal-3d"}})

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

        {"POST", "/api/v1/workflows/catalog/missing-id/jobs"} ->
          json_response(202, %{job: %{status: "queued"}})

        {"GET", "/api/v1/jobs/wrong-running"} ->
          json_response(200, %{job: %{job_id: "previous", status: "running"}})

        {"GET", "/api/v1/jobs/wrong-terminal"} ->
          json_response(200, %{job: %{job_id: "previous", status: "completed"}})

        {"GET", "/api/v1/jobs/missing-id"} ->
          json_response(200, %{job: %{status: "completed"}})

        {"GET", "/api/v1/jobs/known-failure"} ->
          json_response(200, %{job: %{job_id: "known-failure", status: "failed"}})

        {"GET", "/api/v1/jobs/job-axial"} ->
          json_response(200, %{job: %{job_id: "job-axial", status: "completed"}})

        {"GET", path} when path in ["/api/v1/results/job-axial", "/api/v1/results/job-axial/chunks/nodes?offset=0&limit=500"] ->
          json_response(200, %{job_id: "previous", kind: "nodes", result: %{}, items: []})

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

        {"GET", "/api/v1/results/past-end/chunks/nodes?offset=5&limit=0"} ->
          json_response(200, %{job_id: "past-end", kind: "nodes", offset: 3, limit: 1, returned: 0, total: 3, items: []})

        {"GET", "/api/v1/results/window-" <> tail} ->
          [id, query] = String.split(tail, "/chunks/nodes?")
          page = %{job_id: "window-" <> id, kind: "nodes", offset: 0, limit: 2, returned: 2, total: 3, items: [0, 1]}
          payload =
            case {id, query} do
              {_, "offset=0&limit=2"} -> page
              {"replay", "offset=2&limit=2"} -> page
              {"changed", "offset=2&limit=2"} -> %{page | offset: 2, total: 4, items: [2, 3]}
              {"other-kind", "offset=2&limit=2"} -> %{page | offset: 2, kind: "elements", returned: 1, items: [2]}
              {"short", "offset=2&limit=2"} -> %{page | offset: 2, returned: 1, items: []}
            end
          json_response(200, payload)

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
