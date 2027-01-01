defmodule KyuubikiWeb.Router do
  @moduledoc false

  use Plug.Router

  alias KyuubikiWeb.Analysis
  alias KyuubikiWeb.AssetStore
  alias KyuubikiWeb.Library
  alias KyuubikiWeb.ModelArtifactStore
  alias KyuubikiWeb.Orchestra.HeadlessHandoffRegistry
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryCoordinator
  alias KyuubikiWeb.Protocol
  alias KyuubikiWeb.ResultArtifactStore
  alias KyuubikiWeb.Security
  alias KyuubikiWeb.Workloads
  import KyuubikiWeb.RouterSupport

  plug(Plug.Logger)
  plug(KyuubikiWeb.RequestSizeGuard)
  plug(KyuubikiWeb.ContentArtifactStore)

  plug(Plug.Parsers,
    parsers: [KyuubikiWeb.InlineJsonParser],
    pass: [
      "application/json",
      KyuubikiWeb.ModelArtifactStore.media_type(),
      KyuubikiWeb.ResultArtifactStore.media_type()
    ],
    json_decoder: Jason,
    length: KyuubikiWeb.RequestSizeGuard.max_inline_json_bytes()
  )

  plug(:match)
  plug(:dispatch)

  get "/" do
    respond_json(conn, 200, %{
      "service" => "kyuubiki-orchestrator",
      "ui" => "http://127.0.0.1:3000",
      "status" => "ok"
    })
  end

  get "/api/v1/project-asset-formats" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, %{
        "lese" => Library.ProjectScripts.schema(),
        "lese_expected_head" => true,
        "lese_expected_heads" => true,
        "lese_append_heads" => true
      })
    end)
  end

  get "/api/health" do
    with_auth(conn, :read, fn conn ->
      agent_endpoints = KyuubikiWeb.Playground.AgentPool.endpoints()
      watchdog = KyuubikiWeb.Jobs.Watchdog.status_snapshot()
      storage_ready = watchdog.available and not match?(%{available: false}, watchdog.last_scan)

      respond_json(conn, 200, %{
        "service" => "kyuubiki-orchestrator",
        "status" => if(storage_ready, do: "ok", else: "degraded"),
        "protocol" => Protocol.descriptor(),
        "security" => Security.descriptor(),
        "deployment" => KyuubikiWeb.Playground.AgentPool.deployment_info(),
        "remote_solver_registry" => KyuubikiWeb.Playground.AgentRegistry.status_snapshot(),
        "agent_execution_gate" =>
          KyuubikiWeb.Playground.AgentExecutionGate.snapshot(agent_endpoints),
        "workflow_recovery" => WorkflowRecoveryCoordinator.snapshot(),
        "watchdog" => watchdog,
        "transport" => %{
          "http" => 4000,
          "model_artifacts" => ModelArtifactStore.descriptor(),
          "result_artifacts" => ResultArtifactStore.descriptor(),
          "request_body" => KyuubikiWeb.RequestSizeGuard.descriptor(),
          "solver_agent_tcp" => (List.first(agent_endpoints) || %{})[:port] || 5001,
          "solver_agents" => agent_endpoints
        },
        "solver_agents" => agent_endpoints
      })
    end)
  end

  get "/api/v1/orchestra/lease" do
    with_auth(conn, :read, fn conn ->
      recovery = WorkflowRecoveryCoordinator.snapshot()
      respond_json(conn, 200, %{"lease" => recovery["lease"]})
    end)
  end

  get "/api/v1/protocol" do
    with_auth(conn, :read, fn conn -> respond_json(conn, 200, Protocol.descriptor()) end)
  end

  get "/api/v1/protocol/control-plane" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, Protocol.control_plane_protocol())
    end)
  end

  get "/api/v1/protocol/solver-rpc" do
    with_auth(conn, :read, fn conn -> respond_json(conn, 200, Protocol.solver_rpc_protocol()) end)
  end

  get "/api/v1/protocol/agents" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, %{"agents" => Protocol.describe_agents()})
    end)
  end

  get "/api/v1/headless/handoff" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, %{"handoffs" => HeadlessHandoffRegistry.list()})
    end)
  end

  post "/api/v1/headless/handoff" do
    with_auth(conn, :write, fn conn ->
      case HeadlessHandoffRegistry.register(conn.body_params) do
        {:ok, receipt} ->
          respond_json(conn, 201, receipt)

        {:error, message} ->
          respond_json(conn, 400, %{"error" => "invalid_handoff", "message" => message})
      end
    end)
  end

  get "/api/v1/headless/handoff/:handoff_id" do
    with_auth(conn, :read, fn conn ->
      case HeadlessHandoffRegistry.status(handoff_id) do
        {:ok, status} -> respond_json(conn, 200, status)
        :error -> handoff_not_found(conn, handoff_id)
      end
    end)
  end

  get "/api/v1/headless/handoff/:handoff_id/snapshot" do
    with_auth(conn, :read, fn conn ->
      case HeadlessHandoffRegistry.snapshot(handoff_id) do
        {:ok, snapshot} -> respond_json(conn, 200, snapshot)
        :error -> handoff_not_found(conn, handoff_id)
      end
    end)
  end

  post "/api/v1/model-artifacts" do
    with_auth(conn, :write, fn conn ->
      case ModelArtifactStore.put_conn(conn) do
        {:ok, conn, artifact} -> respond_json(conn, 201, %{"artifact" => artifact})
        {:error, conn, status, payload} -> respond_json(conn, status, payload)
      end
    end)
  end

  get "/api/v1/model-artifacts/:artifact_id" do
    with_auth(conn, :read, fn conn ->
      case ModelArtifactStore.metadata(artifact_id) do
        {:ok, artifact} -> respond_json(conn, 200, %{"artifact" => artifact})
        :error -> respond_json(conn, 404, %{"error" => "model_artifact_not_found"})
      end
    end)
  end

  get "/api/v1/model-artifacts/:artifact_id/content" do
    with_auth(conn, :cluster, fn conn ->
      case ModelArtifactStore.send_content(conn, artifact_id) do
        {:ok, conn} -> conn
        :error -> respond_json(conn, 404, %{"error" => "model_artifact_not_found"})
      end
    end)
  end

  post "/api/v1/result-artifacts" do
    with_auth(conn, :cluster, fn conn ->
      case ResultArtifactStore.put_conn(conn) do
        {:ok, conn, artifact} -> respond_json(conn, 201, %{"artifact" => artifact})
        {:error, conn, status, payload} -> respond_json(conn, status, payload)
      end
    end)
  end

  get "/api/v1/result-artifacts/:artifact_id" do
    with_auth(conn, :read, fn conn ->
      case ResultArtifactStore.metadata(artifact_id) do
        {:ok, artifact} -> respond_json(conn, 200, %{"artifact" => artifact})
        :error -> respond_json(conn, 404, %{"error" => "result_artifact_not_found"})
      end
    end)
  end

  get "/api/v1/result-artifacts/:artifact_id/content" do
    with_auth(conn, :read, fn conn ->
      case ResultArtifactStore.send_content(conn, artifact_id) do
        {:ok, conn} -> conn
        :error -> respond_json(conn, 404, %{"error" => "result_artifact_not_found"})
      end
    end)
  end

  get "/api/v1/agents" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, %{
        "agents" => KyuubikiWeb.Playground.AgentRegistry.public_agents(),
        "summary" => KyuubikiWeb.Playground.AgentRegistry.status_snapshot()
      })
    end)
  end

  post "/api/v1/agents/register" do
    with_auth(conn, :cluster, fn conn ->
      body_params =
        conn
        |> then(&with_cluster_fingerprint(&1, conn.body_params))
        |> then(&with_cluster_agent_session(conn, &1))

      case Security.validate_cluster_registration_identity(conn, body_params) do
        :ok ->
          case KyuubikiWeb.Playground.AgentRegistry.register(body_params) do
            {:ok, agent} ->
              _ = KyuubikiWeb.Playground.AgentPool.reload()

              respond_json(conn, 201, %{
                "agent" => KyuubikiWeb.Playground.AgentRegistry.public_agent(agent)
              })

            {:error, {:invalid_agent_field, field}} ->
              respond_json(conn, 422, %{"error" => "invalid_agent_field", "field" => field})

            {:error, reason} ->
              unprocessable(conn, reason)
          end

        {:error, status, payload} ->
          respond_json(conn, status, payload)
      end
    end)
  end

  post "/api/v1/agents/:agent_id/heartbeat" do
    with_auth(conn, :cluster, fn conn ->
      body_params =
        conn
        |> then(&with_cluster_fingerprint(&1, conn.body_params))
        |> then(&with_cluster_agent_session(conn, &1))

      with :ok <- Security.validate_cluster_agent_identity(conn, agent_id, body_params),
           :ok <- validate_registered_fingerprint(conn, agent_id),
           {:ok, agent} <- KyuubikiWeb.Playground.AgentRegistry.heartbeat(agent_id, body_params) do
        _ = KyuubikiWeb.Playground.AgentPool.reload()

        respond_json(conn, 200, %{
          "agent" => KyuubikiWeb.Playground.AgentRegistry.public_agent(agent)
        })
      else
        {:error, {:invalid_agent_field, field}} ->
          respond_json(conn, 422, %{"error" => "invalid_agent_field", "field" => field})

        {:error, status, payload} when is_integer(status) ->
          respond_json(conn, status, payload)

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  delete "/api/v1/agents/:agent_id" do
    with_auth(conn, :cluster, fn conn ->
      with :ok <- Security.validate_cluster_agent_identity(conn, agent_id),
           :ok <- validate_registered_fingerprint(conn, agent_id),
           :ok <-
             KyuubikiWeb.Playground.AgentRegistry.unregister(
               agent_id,
               cluster_agent_session(conn)
             ) do
        _ = KyuubikiWeb.Playground.AgentPool.reload()
        respond_json(conn, 200, %{"agent_id" => agent_id, "status" => "removed"})
      else
        {:error, status, payload} when is_integer(status) -> respond_json(conn, status, payload)
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  for {path, submit_fun} <- KyuubikiWeb.FemSubmitRoutes.routes() do
    post path do
      with_auth(conn, :write, fn conn ->
        conn
        |> run_submit(unquote(submit_fun), conn.body_params)
        |> respond_submit()
      end)
    end
  end

  post "/api/v1/workflows/graph/run" do
    with_auth(conn, :write, fn conn ->
      conn
      |> run_analysis(:run_workflow_graph, [conn.body_params])
      |> respond_success(200)
    end)
  end

  post "/api/v1/workflows/graph/jobs" do
    with_auth(conn, :write, fn conn ->
      conn
      |> run_submit(:submit_workflow_graph, conn.body_params)
      |> respond_submit()
    end)
  end

  get "/api/v1/workflows/catalog" do
    with_auth(conn, :read, fn conn ->
      conn = fetch_query_params(conn)
      respond_json(conn, 200, Analysis.list_workflow_catalog(conn.query_params))
    end)
  end

  get "/api/v1/workflows/catalog/:workflow_id" do
    with_auth(conn, :read, fn conn ->
      case Analysis.fetch_workflow_catalog_entry(workflow_id) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:workflow_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "workflow_not_found", "workflow_id" => workflow_id})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  post "/api/v1/workflows/catalog/:workflow_id/jobs" do
    with_auth(conn, :write, fn conn ->
      case Analysis.submit_catalog_workflow(workflow_id, conn.body_params) do
        {:ok, payload} ->
          respond_json(conn, 202, payload)

        {:error, {:workflow_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "workflow_not_found", "workflow_id" => workflow_id})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  forward("/api/v1/operator-tasks", to: KyuubikiWeb.OperatorTaskRouter)
  forward("/api/v1/study-sessions", to: KyuubikiWeb.StudySessionRouter)

  get "/api/v1/operators" do
    with_auth(conn, :read, fn conn ->
      conn = fetch_query_params(conn)
      respond_json(conn, 200, Analysis.list_operator_catalog(conn.query_params))
    end)
  end

  get "/api/v1/operators/:operator_id" do
    with_auth(conn, :read, fn conn ->
      case Analysis.fetch_operator_catalog_entry(operator_id) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:operator_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "operator_not_found", "operator_id" => operator_id})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/store" do
    with_auth(conn, :read, fn conn ->
      conn = fetch_query_params(conn)
      respond_json(conn, 200, AssetStore.catalog(conn.query_params))
    end)
  end

  get "/api/v1/store/sources" do
    with_auth(conn, :read, fn conn ->
      respond_json(conn, 200, %{"sources" => AssetStore.sources()})
    end)
  end

  get "/api/v1/store/:kind/:entry_id" do
    with_auth(conn, :read, fn conn ->
      case AssetStore.fetch(kind, entry_id) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:store_entry_not_found, _kind, _id}} ->
          respond_json(conn, 404, %{
            "error" => "store_entry_not_found",
            "kind" => kind,
            "id" => entry_id
          })
      end
    end)
  end

  forward("/api/v1/central", to: KyuubikiWeb.CentralStoreRouter)

  get "/api/v1/jobs" do
    with_auth(conn, :read, fn conn -> respond_analysis_read(conn, Analysis.list_jobs()) end)
  end

  get "/api/v1/jobs/:job_id" do
    with_auth(conn, :read, fn conn ->
      conn |> run_analysis(:fetch_job, [job_id]) |> respond_success(200)
    end)
  end

  get "/api/v1/jobs/:job_id/status" do
    with_auth(conn, :read, fn conn ->
      conn |> run_analysis(:fetch_job_status, [job_id]) |> respond_success(200)
    end)
  end

  patch "/api/v1/jobs/:job_id" do
    with_auth(conn, :write, fn conn ->
      case Analysis.update_job(job_id, conn.body_params) do
        {:ok, payload} -> respond_json(conn, 200, payload)
        {:error, {:job_not_found, _}} -> respond_json(conn, 404, %{"error" => "job_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  post "/api/v1/jobs/:job_id/cancel" do
    with_auth(conn, :write, fn conn ->
      case Analysis.cancel_job(job_id) do
        {:ok, payload} -> respond_json(conn, 200, payload)
        {:error, {:job_not_found, _}} -> respond_json(conn, 404, %{"error" => "job_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  delete "/api/v1/jobs/:job_id" do
    with_auth(conn, :write, fn conn ->
      case Analysis.delete_job(job_id) do
        {:ok, payload} -> respond_json(conn, 200, payload)
        {:error, {:job_not_found, _}} -> respond_json(conn, 404, %{"error" => "job_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/results" do
    with_auth(conn, :read, fn conn -> respond_analysis_read(conn, Analysis.list_results()) end)
  end

  get "/api/v1/results/:job_id" do
    with_auth(conn, :read, fn conn ->
      case Analysis.fetch_result(job_id) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:result_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "result_not_found"})

        {:error, :analysis_store_unavailable} ->
          analysis_read_unavailable(conn)

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/results/:job_id/chunks/:kind" do
    with_auth(conn, :read, fn conn ->
      case Analysis.fetch_result_chunk(job_id, kind, conn.query_params) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:result_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "result_not_found"})

        {:error, :analysis_store_unavailable} ->
          analysis_read_unavailable(conn)

        {:error, {:unsupported_chunk_kind, _}} ->
          respond_json(conn, 422, %{"error" => "unsupported_chunk_kind"})

        {:error, {:invalid_chunk_param, key}} ->
          respond_json(conn, 422, %{"error" => "invalid_chunk_param", "field" => key})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  patch "/api/v1/results/:job_id" do
    with_auth(conn, :write, fn conn ->
      case Map.get(conn.body_params, "result") do
        result when is_map(result) ->
          conn |> run_analysis(:update_result, [job_id, result]) |> respond_success(200)

        _ ->
          respond_json(conn, 422, %{"error" => "missing_result_payload"})
      end
    end)
  end

  delete "/api/v1/results/:job_id" do
    with_auth(conn, :write, fn conn ->
      case Analysis.delete_result(job_id) do
        {:ok, payload} ->
          respond_json(conn, 200, payload)

        {:error, {:result_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "result_not_found"})

        {:error, {:job_not_found, _}} ->
          respond_json(conn, 404, %{"error" => "job_not_found"})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/export/database" do
    with_auth(conn, :read, fn conn ->
      respond_analysis_read(
        put_resp_header(conn, "cache-control", "no-store"),
        Analysis.export_database()
      )
    end)
  end

  get "/api/v1/export/security-events" do
    with_auth(conn, :read, fn conn ->
      respond_analysis_read(conn, Analysis.export_security_events(conn.query_params))
    end)
  end

  get "/api/v1/export/security-events.csv" do
    with_auth(conn, :read, fn conn ->
      respond_analysis_text_read(
        conn,
        Analysis.export_security_events_csv(conn.query_params),
        "text/csv"
      )
    end)
  end

  get "/api/v1/security-events" do
    with_auth(conn, :read, fn conn ->
      respond_analysis_read(conn, Analysis.list_security_events(conn.query_params))
    end)
  end

  get "/api/v1/workloads/catalog" do
    with_auth(conn, :read, fn conn ->
      respond_analysis_read(conn, Workloads.workload_catalog(request_base_url(conn)))
    end)
  end

  post "/api/v1/security-events" do
    with_auth(conn, :write, fn conn ->
      case Analysis.create_security_event(conn.body_params) do
        {:ok, payload} ->
          respond_json(conn, 201, payload)

        {:error, {:invalid_security_event_field, field}} ->
          respond_json(conn, 422, %{"error" => "invalid_security_event_field", "field" => field})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/projects" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.list_projects(), "projects")
    end)
  end

  post "/api/v1/projects" do
    with_auth(conn, :write, fn conn ->
      case Library.create_project(conn.body_params) do
        {:ok, project} ->
          respond_json(conn, 201, %{"project" => project})

        {:error, reason} when reason in [:project_request_conflict, :project_result_deleted] ->
          respond_json(conn, 409, %{"error" => Atom.to_string(reason)})

        {:error, reason} ->
          unprocessable(conn, reason)
      end
    end)
  end

  get "/api/v1/projects/:project_id" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.get_project(project_id), "project", "project_not_found")
    end)
  end

  get "/api/v1/projects/:project_id/bundle" do
    with_auth(conn, :read, &KyuubikiWeb.ProjectAssets.bundle(&1, project_id))
  end

  get "/api/v1/projects/:project_id/lese" do
    with_auth(conn, :read, &KyuubikiWeb.ProjectAssets.read(&1, project_id))
  end

  patch "/api/v1/projects/:project_id/lese" do
    with_auth(conn, :write, &KyuubikiWeb.ProjectAssets.save(&1, project_id))
  end

  patch "/api/v1/projects/:project_id" do
    with_auth(conn, :write, fn conn ->
      case Library.update_project(project_id, conn.body_params) do
        {:ok, project} -> respond_json(conn, 200, %{"project" => project})
        :error -> respond_json(conn, 404, %{"error" => "project_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  delete "/api/v1/projects/:project_id" do
    with_auth(conn, :write, fn conn ->
      case Library.delete_project(project_id) do
        {:ok, project} -> respond_json(conn, 200, %{"project" => project})
        :error -> respond_json(conn, 404, %{"error" => "project_not_found"})
      end
    end)
  end

  get "/api/v1/checkpoints/:operation/:parent_id/:request_id" do
    conn = put_resp_header(conn, "cache-control", "no-store")

    with_auth(conn, :read, fn conn ->
      kind =
        case operation do
          "model" -> :model
          "version" -> :version
          _ -> nil
        end

      respond_library_read(
        conn,
        Library.get_checkpoint(kind, parent_id, request_id),
        "checkpoint"
      )
    end)
  end

  get "/api/v1/projects/:project_id/models" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.list_models(project_id), "models")
    end)
  end

  post "/api/v1/projects/:project_id/models" do
    with_auth(conn, :write, fn conn ->
      respond_checkpoint(conn, "model", Library.create_model(project_id, conn.body_params))
    end)
  end

  get "/api/v1/models/:model_id" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.get_model(model_id), "model", "model_not_found")
    end)
  end

  patch "/api/v1/models/:model_id" do
    with_auth(conn, :write, fn conn ->
      case Library.update_model(model_id, conn.body_params) do
        {:ok, model} -> respond_json(conn, 200, %{"model" => model})
        :error -> respond_json(conn, 404, %{"error" => "model_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  delete "/api/v1/models/:model_id" do
    with_auth(conn, :write, fn conn ->
      case Library.delete_model(model_id) do
        {:ok, model} -> respond_json(conn, 200, %{"model" => model})
        :error -> respond_json(conn, 404, %{"error" => "model_not_found"})
      end
    end)
  end

  get "/api/v1/models/:model_id/versions" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.list_versions(model_id), "versions")
    end)
  end

  post "/api/v1/models/:model_id/versions" do
    with_auth(conn, :write, fn conn ->
      respond_checkpoint(conn, "version", Library.create_version(model_id, conn.body_params))
    end)
  end

  # A distinct path prevents old servers silently ignoring the precondition.
  post "/api/v1/models/:model_id/versions/after/:base" do
    with_auth(conn, :write, fn conn ->
      if Map.get(conn.body_params, "expected_version_id", base) == base do
        input = Map.put(conn.body_params, "expected_version_id", base)
        respond_checkpoint(conn, "version", Library.create_version(model_id, input))
      else
        unprocessable(conn, :invalid_expected_version_id)
      end
    end)
  end

  get "/api/v1/model-versions/:version_id" do
    with_auth(conn, :read, fn conn ->
      respond_library_read(conn, Library.get_version(version_id), "version", "version_not_found")
    end)
  end

  patch "/api/v1/model-versions/:version_id" do
    with_auth(conn, :write, fn conn ->
      case Library.update_version(version_id, conn.body_params) do
        {:ok, version} -> respond_json(conn, 200, %{"version" => version})
        :error -> respond_json(conn, 404, %{"error" => "version_not_found"})
        {:error, reason} -> unprocessable(conn, reason)
      end
    end)
  end

  delete "/api/v1/model-versions/:version_id" do
    with_auth(conn, :write, fn conn ->
      case Library.delete_version(version_id) do
        {:ok, version} -> respond_json(conn, 200, %{"version" => version})
        :error -> respond_json(conn, 404, %{"error" => "version_not_found"})
      end
    end)
  end

  post "/api/playground/run" do
    with_auth(conn, :write, fn conn ->
      conn
      |> run_submit(:submit_axial_bar, conn.body_params)
      |> respond_submit()
    end)
  end

  match _ do
    Plug.Conn.send_resp(conn, 404, "not found")
  end

  defp respond_checkpoint(conn, key, {:ok, value}), do: respond_json(conn, 201, %{key => value})

  defp respond_checkpoint(conn, _, {:error, reason})
       when reason in [
              :checkpoint_request_conflict,
              :checkpoint_result_deleted,
              :checkpoint_superseded
            ],
       do: respond_json(conn, 409, %{"error" => Atom.to_string(reason)})

  defp respond_checkpoint(conn, _, {:error, reason}), do: unprocessable(conn, reason)

  defp run_submit(conn, submit_fun, params) do
    {conn, apply(Analysis, submit_fun, [params])}
  end

  defp run_analysis(conn, fun, args) do
    {conn, apply(Analysis, fun, args)}
  end

  defp respond_submit({conn, {:ok, payload}}), do: respond_json(conn, 202, payload)
  defp respond_submit({conn, {:error, reason}}), do: unprocessable(conn, reason)

  defp respond_success({conn, {:ok, payload}}, status), do: respond_json(conn, status, payload)

  defp respond_success({conn, {:error, {:job_not_found, _job_id}}}, _status),
    do: respond_json(conn, 404, %{"error" => "job_not_found"})

  defp respond_success({conn, {:error, {:result_not_found, _job_id}}}, _status),
    do: respond_json(conn, 404, %{"error" => "result_not_found"})

  defp respond_success({%{method: "GET"} = conn, {:error, :analysis_store_unavailable}}, _status),
    do: analysis_read_unavailable(conn)

  defp respond_success({conn, {:error, reason}}, _status), do: unprocessable(conn, reason)

  defp handoff_not_found(conn, handoff_id) do
    respond_json(conn, 404, %{
      "error" => "handoff_not_found",
      "message" => "handoff '#{handoff_id}' is not registered in the current runtime"
    })
  end
end
