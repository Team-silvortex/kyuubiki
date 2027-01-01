defmodule KyuubikiWeb.StudySessionTest do
  use ExUnit.Case, async: false
  alias KyuubikiWeb.{Analysis, AnalysisResultStore, StudySessions}
  alias KyuubikiWeb.Jobs.{Store, Watchdog}
  alias KyuubikiWeb.Orchestra.{Engine, WorkflowRecoveryCoordinator, WorkflowJobRunner}

  alias KyuubikiWeb.TestSupport.{
    ProjectExecutionApi,
    StorageOutageFixture,
    WorkflowCommitFixture,
    WorkflowExecutionEvidence,
    WorkflowReportingContract
  }

  @schema "kyuubiki.study-session/v1"
  @root "/api/v1/study-sessions"

  setup do
    StorageOutageFixture.setup()
  end

  for encoding <- [
        KyuubikiWeb.WorkflowTaskDigestPolicy.legacy(),
        KyuubikiWeb.TaskDigestV2.encoding()
      ] do
    test "dispatch and park each unpack once per segment: #{encoding}" do
      encoding = unquote(encoding)

      body =
        request(WorkflowReportingContract.request(), 2)
        |> put_in(["graph", "defaults"], %{"native_task_digest_encoding" => encoding})

      id = body["session_id"]

      {first, initial} =
        trace_segment(fn ->
          call(:post, "", body, 202)
          await(id, "paused")
        end)

      {second, advanced} =
        trace_segment(fn ->
          call(:post, "/#{id}/advance", command(first, 3), 202)
          await(id, "paused")
        end)

      assert second["revision"] == 2
      assert List.starts_with?(second["receipts"], first["receipts"])
      assert length(second["receipts"]) == 3

      if ExUnit.configuration()[:trace] do
        IO.puts("#{encoding} initial=#{inspect(initial)} advance=#{inspect(advanced)}")
      end

      assert initial == %{dispatch: %{unpack: 1, verify: 1}, park: %{unpack: 1, verify: 2}}
      assert advanced == initial
    end
  end

  # Trace only call names on this test's coordinator, never arguments or runner work.
  defp trace_segment(run) do
    alias KyuubikiWeb.Orchestra.{StudySession, WorkflowExecutionEnvelope, WorkflowRecoveryStore}
    pid = Process.whereis(WorkflowRecoveryCoordinator)
    trace = :trace.session_create(__MODULE__, self(), [])

    try do
      for {module, _, _} = mfa <- [
            {WorkflowExecutionEnvelope, :unpack, 1},
            {StudySession, :verify, 2},
            {WorkflowJobRunner, :start_claimed, 3},
            {WorkflowRecoveryStore, :park, 5}
          ] do
        Code.ensure_loaded!(module)
        1 = :trace.function(trace, mfa, true, [])
      end

      1 = :trace.process(trace, pid, true, [:call, :arity])
      snapshot = run.()
      ref = :trace.delivered(trace, pid)
      assert_receive {:trace_delivered, ^pid, ^ref}, 1000
      {dispatch, [:start_claimed | rest]} = Enum.split_while(calls(pid), &(&1 != :start_claimed))
      [:park | park] = Enum.drop_while(rest, &(&1 != :park))
      {snapshot, %{dispatch: Enum.frequencies(dispatch), park: Enum.frequencies(park)}}
    after
      :trace.session_destroy(trace)
    end
  end

  defp calls(pid) do
    receive do
      {:trace, ^pid, :call, {_module, fun, _arity}} -> [fun | calls(pid)]
    after
      0 -> []
    end
  end

  test "park rechecks the current seal and newly sealed receipts before committing" do
    alias KyuubikiWeb.Orchestra.{StudySession, WorkflowRecoveryEnvelope}

    body = request(WorkflowReportingContract.request(), 1)
    id = body["session_id"]
    attrs = %{job_id: id, project_id: "study", simulation_case_id: "case", status: :solving}
    assert {:ok, job} = Store.create(attrs)
    assert {:ok, seed} = StudySession.new(body, job, body["graph"])
    context = %{"job_id" => id, "study_session" => seed}

    assert {:ok, pending} =
             WorkflowRecoveryEnvelope.new(body["graph"], body["input_artifacts"], context, %{})

    owner = WorkflowRecoveryCoordinator.snapshot()["session_id"]
    assert {:ok, running, claim} = WorkflowRecoveryEnvelope.claim(pending, owner, :initial)
    original = %{"workflow_id" => body["graph"]["id"], "_workflow_recovery" => running}
    assert :ok = AnalysisResultStore.put(id, original)
    receipt = %{"node_id" => "input", "status" => "completed"}

    for rows <- [[%{receipt | "node_id" => "foreign"}], [receipt, receipt]] do
      assert {:error, :invalid_study_checkpoint} =
               WorkflowRecoveryCoordinator.park(id, claim, "{}", rows)

      assert {:ok, ^original} = AnalysisResultStore.get(id)
      assert {:ok, ^job} = Store.get(id)
    end

    corrupt = put_in(original, ["_workflow_recovery", "study_session", "sha256"], "invalid")
    assert :ok = AnalysisResultStore.compare_and_swap(id, original, corrupt)

    assert {:error, :invalid_study_checkpoint} =
             WorkflowRecoveryCoordinator.park(id, claim, "{}", [receipt])

    assert {:ok, ^corrupt} = AnalysisResultStore.get(id)
    assert {:ok, ^job} = Store.get(id)
    assert :ok = AnalysisResultStore.compare_and_swap(id, corrupt, original)
    assert :ok = WorkflowRecoveryCoordinator.park(id, claim, "{}", [receipt])
    assert {:ok, %{"phase" => "paused", "receipts" => [^receipt]}} = StudySessions.read(id)
  end

  test "one durable job survives a coordinator restart and a racing handoff" do
    body = request(WorkflowReportingContract.request(), 3)
    id = body["session_id"]
    assert {:ok, baseline} = Engine.run_workflow_graph(body)
    assert %{"session_id" => ^id, "revision" => 1} = call(:post, "", body, 202)
    first = await(id, "paused")
    assert first["receipts"] |> Enum.map(& &1["node_id"]) == ~w(input extra field)
    assert %{"error" => "study_session_already_exists"} = call(:post, "", body, 409)
    assert {:ok, %{status: :paused, iteration: 3}} = Store.get(id)

    assert %{
             "job" => %{
               "status_detail" => %{
                 "lifecycle" => "paused",
                 "active" => false,
                 "terminal" => false
               }
             }
           } =
             ProjectExecutionApi.request(:get, "/api/v1/jobs/#{id}", nil, 200)

    assert {:error, :workflow_already_dispatched} = WorkflowJobRunner.start(id)
    assert %{timed_out: 0, stalled: 0} = Watchdog.scan_now()
    WorkflowCommitFixture.restart_coordinator()
    WorkflowRecoveryCoordinator.recover_now()
    assert ^first = call(:get, "/#{id}", nil, 200)

    next = command(first, 6)

    assert [202, 409] ==
             for(
               _ <- 1..2,
               do:
                 Task.async(fn ->
                   ProjectExecutionApi.route(:post, "#{@root}/#{id}/advance", next).status
                 end)
             )
             |> Enum.map(&Task.await/1)
             |> Enum.sort()

    second = await(id, "paused")
    assert length(second["receipts"]) == 6
    assert second["revision"] == 2
    assert second["envelope_sha256"] == first["envelope_sha256"]
    assert length(Store.list()) == 1
    assert %{"error" => "study_session_conflict"} = call(:post, "/#{id}/advance", next, 409)
    call(:post, "/#{id}/advance", command(second, 9, "workbench"), 202)
    last = await(id, "completed")
    assert Enum.map(last["segments"], & &1["controller"]) == ~w(workbench headless workbench)
    assert Enum.map(last["segments"], & &1["from"]) == [0, 3, 6]
    assert {:ok, %{"result" => result}} = Analysis.fetch_job(id)
    assert result["recovery"]["attempt"] == 1
    assert result["recovery"]["generation"] == 3
    assert_equivalent(baseline, result, last)
    assert {:ok, stored} = AnalysisResultStore.get(id)
    refute inspect(stored, limit: :infinity) =~ "checkpoint_json"
    call(:post, "/#{id}/advance", command(second, 9), 409)
    assert ^last = call(:get, "/#{id}", nil, 200)
  end

  test "public and stored session fields stay separate for both execution encodings" do
    public = schema("study-session")
    private = schema("workflow-recovery")
    assert public["properties"]["schema_version"]["const"] == @schema
    assert "paused" in private["properties"]["state"]["enum"]

    for encoding <- private["properties"]["native_task_digest_encoding"]["enum"] do
      body =
        request(WorkflowReportingContract.request(), 2)
        |> update_in(
          ["graph", "defaults"],
          &Map.put(&1 || %{}, "native_task_digest_encoding", encoding)
        )

      id = body["session_id"]
      check_fields(body, public["$defs"]["start"])
      call(:post, "", body, 202)

      for phase <- ~w(paused completed) do
        snapshot = await(id, phase)
        check_fields(snapshot, public)
        assert {:ok, %{"_workflow_recovery" => stored}} = AnalysisResultStore.get(id)
        check_fields(stored, private)
        session = stored["study_session"]
        check_fields(session, private["$defs"]["study"])
        assert stored["native_task_digest_encoding"] == encoding
        assert stored["state"] == phase
        assert stored["envelope_sha256"] == snapshot["envelope_sha256"]

        assert Map.drop(session, ~w(checkpoint_json sha256)) ==
                 Map.drop(snapshot, ~w(phase envelope_sha256 revision))

        if phase == "paused" do
          assert {:ok, %{"node_runs" => runs}} = Jason.decode(session["checkpoint_json"])
          assert length(runs) == length(snapshot["receipts"])
          next = command(snapshot, snapshot["total_nodes"])
          check_fields(next, public["$defs"]["advance"])
          call(:post, "/#{id}/advance", next, 202)
        else
          refute Map.has_key?(session, "checkpoint_json")
          refute Map.has_key?(stored, "envelope")
        end
      end
    end
  end

  test "reverse-ordered dependencies and skipped nodes survive a pause at every step" do
    for sample <- [
          WorkflowExecutionEvidence.skipped(false, :inactive, true),
          WorkflowExecutionEvidence.skipped(nil, :active, true),
          WorkflowExecutionEvidence.request(0, true)
        ] do
      body = request(sample, 1)
      id = body["session_id"]
      assert {:ok, baseline} = Engine.run_workflow_graph(body)
      call(:post, "", body, 202)

      for through <- 2..length(body["graph"]["nodes"]) do
        parked = await(id, "paused")
        assert length(parked["receipts"]) == through - 1
        call(:post, "/#{id}/advance", command(parked, through), 202)
      end

      last = await(id, "completed")
      assert {:ok, %{"result" => result}} = Analysis.fetch_job(id)
      assert_equivalent(baseline, result, last)
    end
  end

  test "no client can supply artifacts, move the cursor backwards, change identity or reuse a retired claim" do
    body = request(WorkflowReportingContract.request(), 2)
    id = body["session_id"]
    call(:post, "", body, 202)
    first = await(id, "paused")
    assert {:ok, %{"result" => public}} = Analysis.fetch_result(id)
    refute inspect([public, first], limit: :infinity) =~ "checkpoint_json"
    assert {:ok, runtime} = AnalysisResultStore.get(id)
    claim = Map.take(runtime["_workflow_recovery"], ~w(generation attempt owner_session_id))
    assert {:error, _} = WorkflowRecoveryCoordinator.park(id, claim, "{}", [])
    assert {:error, _} = WorkflowRecoveryCoordinator.commit_result(id, claim, %{})

    for bad <- [
          command(first, 2),
          command(first, 10),
          command(first, 3, "admin"),
          Map.put(command(first, 3), "receipts", []),
          Map.put(command(first, 3), "input_artifacts", %{})
        ] do
      call(:post, "/#{id}/advance", bad, 422)
    end

    call(
      :post,
      "/#{id}/advance",
      Map.put(command(first, 3), "envelope_sha256", String.duplicate("f", 64)),
      409
    )

    assert ^first = await(id, "paused")

    assert %{"job" => %{"status" => "cancelled"}} =
             ProjectExecutionApi.request(:post, "/api/v1/jobs/#{id}/cancel", %{}, 200)

    await(id, "cancelled")
    call(:post, "/#{id}/advance", command(first, 5), 409)
  end

  test "a reused client id cannot revive an old receipt even for the same project and graph" do
    body = Map.put(request(WorkflowReportingContract.request(), 2), "project_id", "study-a")
    id = body["session_id"]
    call(:post, "", body, 202)
    first = await(id, "paused")
    assert {:ok, _} = Analysis.delete_job(id)
    call(:post, "", body, 202)
    second = await(id, "paused")
    assert first["revision"] == second["revision"]
    assert first["receipts"] == second["receipts"]
    refute first["envelope_sha256"] == second["envelope_sha256"]
    call(:post, "/#{id}/advance", command(first, 4), 409)
    assert ^second = await(id, "paused")
  end

  test "ordinary progress cannot unpark a job and a metadata edit cannot rebind the study" do
    body = Map.put(request(WorkflowReportingContract.request(), 2), "project_id", "study-a")
    id = body["session_id"]
    call(:post, "", body, 202)
    first = await(id, "paused")
    assert {:ok, job} = Store.get(id)

    assert first["project_id"] == "study-a"
    assert {:ok, %{"job" => public}} = Analysis.fetch_job(id)
    job_schema = schema("job")
    check_fields(public, job_schema)

    assert public["project_id"] =~
             Regex.compile!(job_schema["properties"]["project_id"]["pattern"])

    assert "paused" in job_schema["properties"]["status"]["enum"]
    refute "paused" in schema("progress-event")["properties"]["stage"]["enum"]

    assert {:error, {:invalid_stage, :paused}} =
             Store.apply_progress(%{job_id: id, stage: :paused, progress: job.progress})

    for stage <- [:solving, :failed, :cancelled, :completed] do
      event = %{job_id: id, stage: stage, progress: 1.0}
      assert {:error, :study_session_conflict} = Store.apply_progress(event)
      assert {:error, :study_session_conflict} = Store.apply_progress_if_current(event, job)

      assert {:error, :study_session_conflict} =
               Store.apply_progress(Map.put(event, :study_boundary, true))
    end

    assert {:ok, ^job} = Store.get(id)
    assert ^first = await(id, "paused")

    for key <- ~w(project_id model_version_id simulation_case_id) do
      assert {:error, :study_session_identity_is_read_only} =
               Analysis.update_job(id, %{key => "unrelated"})
    end

    assert {:ok, _} = Analysis.update_job(id, %{"message" => "reviewed"})
    assert ^first = await(id, "paused")
    call(:post, "/#{id}/advance", command(first, 9), 202)
    done = await(id, "completed")

    assert {:error, :study_session_result_is_read_only} =
             Analysis.update_result(id, %{"artifacts" => %{}})

    assert {:error, :study_session_identity_is_read_only} =
             Analysis.update_job(id, %{"project_id" => "other"})

    assert ^done = await(id, "completed")
  end

  test "a newly published boundary can be claimed while the drained task is exiting" do
    body = request(WorkflowReportingContract.request(), 2)
    id = body["session_id"]
    call(:post, "", body, 202)
    first = await(id, "paused")
    StorageOutageFixture.eventually(fn -> WorkflowJobRunner.running(id) == :error end)

    # Keep the registry entry for the just-drained segment until the reader
    # observes it. The coordinator must remain available to other jobs.
    parent = self()

    old =
      Task.async(fn ->
        {:ok, owner} = Registry.register(KyuubikiWeb.Orchestra.WorkflowRunnerRegistry, id, %{})
        send(parent, {:registered, owner})

        receive do
          :retire -> :ok
        end
      end)

    assert_receive {:registered, owner}, 1000
    next = Task.async(fn -> StudySessions.advance(id, command(first, 5)) end)

    # The caller can receive :DOWN before Registry removes the dead PID.
    # Hold that cleanup until the first (and only) advance has returned.
    :ok = :sys.suspend(owner)

    try do
      StorageOutageFixture.eventually(fn ->
        {:monitored_by, pids} = Process.info(old.pid, :monitored_by)
        next.pid in pids
      end)

      send(old.pid, :retire)
      Task.await(old)
      assert {:ok, %{"revision" => 2}} = Task.await(next)
    after
      :sys.resume(owner)
      if Process.alive?(old.pid), do: send(old.pid, :retire)
    end

    assert length(await(id, "paused")["receipts"]) == 5
    call(:post, "/#{id}/advance", command(first, 5), 409)
  end

  test "the catalog exports typed heat datasets and explicit zero mechanical loads" do
    alias KyuubikiWeb.WorkflowCatalogSupport, as: Catalog

    {:ok, graph} =
      KyuubikiWeb.WorkflowTemplateCatalog.graph_by_id("workflow.heat-to-thermo-quad-2d")

    assert %{"schema_version" => "kyuubiki.workflow-dataset/v1", "values" => values} =
             graph["dataset_contract"]

    assert Enum.filter(values, &(&1["data_class"] == "study_model")) |> Enum.map(& &1["id"]) ==
             ["heat_model", "thermo_model"]

    for node <- graph["nodes"] do
      assert is_list(node["inputs"])
      assert is_list(node["outputs"])
    end

    for item <- graph["operator_fetch_plan"] do
      assert not Map.has_key?(item, "integrity") or match?(<<_, _::binary>>, item["integrity"])
    end

    for value <- values,
        field <- ~w(encoding schema_ref unit),
        do: refute(Map.get(value, field, :absent) == nil)

    for seed <- [
          Catalog.thermo_quad_seed_model_example(),
          Catalog.thermo_triangle_seed_model_example()
        ],
        node <- seed["nodes"] do
      assert Map.take(node, ~w(load_x load_y temperature_delta)) ==
               %{"load_x" => 0.0, "load_y" => 0.0, "temperature_delta" => 0.0}
    end
  end

  test "corrupt scheduler state cannot be treated as a fresh execution" do
    assert {:error, :invalid_study_checkpoint} =
             KyuubikiWeb.WorkflowGraphCheckpoint.restore(
               %{checkpoint: nil, receipts: [%{}]},
               %{}
             )

    body = request(WorkflowReportingContract.request(), 2)
    id = body["session_id"]
    call(:post, "", body, 202)
    first = await(id, "paused")
    assert {:ok, original} = AnalysisResultStore.get(id)
    bad = put_in(original, ["_workflow_recovery", "study_session", "checkpoint_json"], "{}")
    AnalysisResultStore.compare_and_swap(id, original, bad)
    assert {:error, :invalid_study_checkpoint} = StudySessions.read(id)
    call(:post, "/#{id}/advance", command(first, 4), 422)
    assert {:ok, %{status: :failed, iteration: 2}} = Store.get(id)
    assert :error = WorkflowJobRunner.running(id)
  end

  test "non-replayable graphs and unknown versions are rejected before admission" do
    body = request(WorkflowReportingContract.request(), 1)

    call(
      :post,
      "",
      put_in(body, ["graph", "recovery_policy"], %{"retry_safety" => "checkpoint_required"}),
      422
    )

    call(:post, "", Map.put(body, "schema_version", "future"), 422)
    call(:post, "", Map.put(body, "stop_after", 0), 422)
    call(:post, "", Map.put(body, "session_id", "bad/id"), 422)

    for key <- ~w(project_id model_version_id), invalid <- [" ", false, 42] do
      call(:post, "", Map.put(body, key, invalid), 422)
    end

    for key <- ~w(project_id control_mode orch_id orch_session_id cluster_id),
        invalid <- [nil, "  ", 1] do
      call(:post, "", Map.put(body, key, invalid), 422)
    end

    call(:get, "/#{body["session_id"]}", nil, 404)
    assert [] == Store.list()
  end

  defp schema(name) do
    Path.expand("../../../../schemas/#{name}.schema.json", __DIR__)
    |> File.read!()
    |> Jason.decode!()
  end

  defp check_fields(data, schema) do
    assert schema["additionalProperties"] == false
    assert schema["required"] -- Map.keys(data) == []
    assert Map.keys(data) -- Map.keys(schema["properties"]) == []
  end

  defp request(sample, stop) do
    Map.take(sample, ~w(graph input_artifacts))
    |> Map.merge(%{
      "schema_version" => @schema,
      "session_id" => Base.encode16(:crypto.strong_rand_bytes(16), case: :lower),
      "controller" => "workbench",
      "stop_after" => stop
    })
  end

  defp command(snapshot, stop, source \\ "headless") do
    %{
      "schema_version" => @schema,
      "controller" => source,
      "stop_after" => stop,
      "expected_revision" => snapshot["revision"],
      "envelope_sha256" => snapshot["envelope_sha256"]
    }
  end

  defp await(id, phase) do
    StorageOutageFixture.eventually(fn ->
      case StudySessions.read(id) do
        {:ok, %{"phase" => "running"}} -> false
        {:ok, %{"phase" => ^phase}} -> true
        other -> flunk("expected #{phase}, got #{inspect(other)}; job: #{inspect(Store.get(id))}")
      end
    end)

    call(:get, "/#{id}", nil, 200)
  end

  defp assert_equivalent(baseline, result, snapshot) do
    keys =
      ~w(completed_nodes failed_nodes skipped_nodes artifacts artifact_lineage branch_decisions dataset_lineage)

    assert Map.take(result, keys) == Map.take(baseline, keys)
    assert result["performance"]["loop_passes"] == baseline["performance"]["loop_passes"]

    assert snapshot["receipts"] ==
             Enum.map(baseline["node_runs"], &Map.take(&1, ~w(node_id status)))

    assert length(Enum.uniq_by(snapshot["receipts"], & &1["node_id"])) == snapshot["total_nodes"]
  end

  defp call(method, suffix, body, status),
    do: ProjectExecutionApi.request(method, @root <> suffix, body, status)
end
