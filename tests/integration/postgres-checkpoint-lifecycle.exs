# Opt-in only: from apps/web use MIX_ENV=test mix run --no-compile --no-start
# with the same disposable, loopback DATABASE_URL and KYUUBIKI_TEST_DATABASE_URL.
# See reports/coverage-p0-3103-20261223.md for the pg_dump and restore boundary.
Code.require_file("test/support/database_fixture.exs")

defmodule CheckpointLifecycle do
  alias KyuubikiWeb.{Library, Storage}
  alias KyuubikiWeb.PostgresRepo, as: Repo
  alias KyuubikiWeb.Storage.{DatabaseMigrations, MigrationQuery}

  @project "research"
  @source "kyuubiki_p0_v1"
  @copy "kyuubiki_p0_candidate"
  @create %{
    "request_id" => "create-checkpoint-0001",
    "name" => "Instrument support",
    "kind" => "truss_2d",
    "payload" => %{"load_n" => -140, "section_mm2" => 25.0}
  }

  def run([step]) when step in ~w(seed verify-source upgrade write replay) do
    true = Mix.env() == :test and Storage.postgres?()
    false = Application.fetch_env!(:kyuubiki_web, :start_http_server)
    nil = Process.whereis(KyuubikiWeb.Supervisor)
    db = if step in ~w(seed verify-source), do: @source, else: @copy
    guard_database!(db)
    Logger.configure(level: :warning)
    {:ok, _} = Application.ensure_all_started(:ecto_sql)
    {:ok, _} = Application.ensure_all_started(:postgrex)

    # Do not start the schema bootstrapper on the source or an unadopted copy.
    {:ok, pid} = Repo.start_link(pool_size: 1)

    [[^db, postgres, started]] =
      query("""
      SELECT current_database(), current_setting('server_version_num'),
             (extract(epoch from pg_postmaster_start_time()) * 1000)::bigint
      """)

    result =
      case step do
        "seed" ->
          seed()

        "verify-source" ->
          baseline!()

        "upgrade" ->
          upgrade()

        _ ->
          current!()
          :ok = Supervisor.stop(pid)
          {:ok, _} = Application.ensure_all_started(:kyuubiki_web)
          receipt = if step == "write", do: write(), else: replay()
          :ok = Application.stop(:kyuubiki_web)
          receipt
      end

    metadata = %{
      step: step,
      server_version_num: postgres,
      server_started_ms: started,
      runtime_started_ms:
        System.system_time(:millisecond) - elem(:erlang.statistics(:wall_clock), 0)
    }

    IO.puts("CHECKPOINT_EVIDENCE " <> Jason.encode!(Map.merge(result, metadata)))
  end

  defp guard_database!(db) do
    url = System.fetch_env!("KYUUBIKI_TEST_DATABASE_URL")
    uri = URI.parse(url)

    unless System.fetch_env!("DATABASE_URL") == url and uri.scheme in ~w(ecto postgres postgresql) and
             uri.host == "127.0.0.1" and uri.path == "/" <> db and is_nil(uri.query) and
             is_nil(uri.fragment) do
      raise "only the dedicated test database is allowed"
    end
  end

  defp query(sql, params \\ []), do: MigrationQuery.rows!(Repo, sql, params)
  defp plan, do: DatabaseMigrations.plan!(Repo, :postgres)

  defp seed do
    %{"status" => "empty"} = initial = plan()
    frozen = DatabaseMigrations.plan_for_target(initial, 1)

    MigrationQuery.transaction!(Repo, :postgres, fn ->
      KyuubikiWeb.TestSupport.DatabaseFixture.legacy!(Repo, :postgres)

      query("""
      CREATE TABLE kyuubiki_data_migrations (
        version INTEGER PRIMARY KEY, migration_id TEXT NOT NULL UNIQUE,
        checksum TEXT NOT NULL, minimum_reader_version INTEGER NOT NULL,
        applied_at TEXT NOT NULL)
      """)

      query(
        "INSERT INTO kyuubiki_data_migrations VALUES (1, $1, $2, 1, $3)",
        [
          frozen["migration_id"],
          frozen["migration_sha256"],
          DateTime.to_iso8601(DateTime.utc_now())
        ]
      )
    end)

    baseline!()
  end

  defp payload! do
    [
      [
        "research",
        "job-1",
        "completed",
        %{"temperature" => [273.15, 320.5], "winner" => "copper"}
      ]
    ] =
      records =
      query("""
      SELECT p.project_id, j.job_id, j.status, r.payload
      FROM kyuubiki_projects p JOIN kyuubiki_jobs j USING(project_id)
      JOIN kyuubiki_analysis_results r USING(job_id)
      """)

    [[1, checksum, applied]] =
      query("SELECT version,checksum,applied_at FROM kyuubiki_data_migrations WHERE version=1")

    true = checksum == DatabaseMigrations.checksum(:postgres, 1)
    sha([records, checksum, applied])
  end

  defp baseline! do
    %{"status" => "upgrade_required", "data_version" => 1} = before = plan()

    try do
      DatabaseMigrations.boot!(Repo, :postgres)
      raise "unexpected startup at revision 1"
    rescue
      e in RuntimeError ->
        unless e.message =~ "database upgrade required", do: reraise(e, __STACKTRACE__)
    end

    ^before = plan()
    [[0]] = query("SELECT count(*) FROM kyuubiki_models")
    %{revision: 1, retained: payload!(), startup: "refused"}
  end

  defp upgrade do
    %{retained: original} = baseline!()
    %{"status" => "current"} = DatabaseMigrations.upgrade_candidate!(Repo, :postgres)
    current!()
    ^original = payload!()

    %{
      history: [1, 2, 3, 4],
      retained: original,
      receipt_recipe: DatabaseMigrations.checksum(:postgres, 2)
    }
  end

  defp current! do
    %{"status" => "current", "data_version" => 4} = plan()
    [[1], [2], [3], [4]] = query("SELECT version FROM kyuubiki_data_migrations ORDER BY version")

    [["jsonb"]] =
      query("""
      SELECT data_type FROM information_schema.columns WHERE table_schema=current_schema()
        AND table_name='kyuubiki_checkpoint_requests' AND column_name='response_meta'
      """)
  end

  defp version(base) do
    Map.merge(@create, %{
      "request_id" => "append-checkpoint-0002",
      "expected_version_id" => base,
      "payload" => %{"load_n" => -175, "section_mm2" => 30.0}
    })
  end

  defp concurrent(callback) do
    calls =
      for _ <- 1..8,
          do:
            Task.async(fn ->
              receive do
                :go -> callback.()
              end
            end)

    Enum.each(calls, &send(&1.pid, :go))
    [{:ok, result}] = calls |> Enum.map(&Task.await(&1, 15_000)) |> Enum.uniq()
    result
  end

  defp write do
    [[0]] = query("SELECT count(*) FROM kyuubiki_checkpoint_requests")

    %{"model_id" => model, "latest_version_id" => first} =
      concurrent(fn -> Library.create_model(@project, @create) end)

    request = version(first)
    id = request["request_id"]

    # Prove the receipt, new version and latest pointer were all visible before
    # rollback, then all absent or unchanged outside that transaction.
    {:error, :test_rollback} =
      Repo.transaction(fn ->
        {:ok, %{"version_id" => temp}} = Library.create_version(model, request)
        # The normal composite reader requires its own repeatable-read snapshot.
        # Only this connection may see the not-yet-committed rows.
        [[^temp, ^temp, ^temp]] =
          query(
            """
            SELECT m.latest_version_id, v.version_id, r.version_id
            FROM kyuubiki_models m
            JOIN kyuubiki_model_versions v ON m.model_id=v.model_id AND m.latest_version_id=v.version_id
            JOIN kyuubiki_checkpoint_requests r ON r.model_id=m.model_id AND r.version_id=v.version_id
            WHERE m.model_id=$1
            """,
            [model]
          )

        Repo.rollback(:test_rollback)
      end)

    {:ok, %{"latest_version_id" => ^first}} = Library.get_model(model)
    {:ok, %{"status" => "unknown"}} = Library.get_checkpoint(:version, model, id)
    {:ok, [_]} = Library.list_versions(model)
    %{"version_id" => second} = concurrent(fn -> Library.create_version(model, request) end)
    summary(model, first, second) |> Map.merge(%{writers_per_key: 8, rolled_back: true})
  end

  defp replay do
    {:ok, %{"status" => "committed", "model_id" => model, "version_id" => first}} =
      Library.get_checkpoint(:model, @project, @create["request_id"])

    request = version(first)

    {:ok, %{"status" => "committed", "model_id" => ^model, "version_id" => second}} =
      Library.get_checkpoint(:version, model, request["request_id"])

    stable = summary(model, first, second)

    {:ok, %{"model_id" => ^model, "latest_version_id" => ^first} = created} =
      Library.create_model(@project, @create)

    true = created["payload"] == @create["payload"]
    {:ok, %{"version_id" => ^second} = saved} = Library.create_version(model, request)
    true = saved["payload"] == request["payload"]

    {:error, :checkpoint_request_conflict} =
      Library.create_version(model, put_in(request, ["payload", "load_n"], -176))

    ^stable = summary(model, first, second)
    Map.merge(stable, %{exact_replays: 2, changed_input: "conflict"})
  end

  defp summary(model, first, second) do
    {:ok, [%{"model_id" => ^model}]} = Library.list_models(@project)
    {:ok, %{"latest_version_id" => ^second} = current} = Library.get_model(model)
    true = current["payload"] == version(first)["payload"]
    {:ok, [_, _]} = Library.list_versions(model)

    [[^first], [^second]] =
      query("SELECT version_id FROM kyuubiki_model_versions ORDER BY version_number")

    rows =
      query("""
      SELECT request_key,request_digest,model_id,version_id,response_meta::text
      FROM kyuubiki_checkpoint_requests ORDER BY request_key
      """)

    2 = length(rows)

    Enum.each(rows, fn [_, _, ^model, version, metadata] ->
      true = version in [first, second]
      false = Map.has_key?(Jason.decode!(metadata), "payload")
    end)

    %{
      model: model,
      versions: [first, second],
      retained: payload!(),
      receipts_sha256: sha(rows),
      receipt_count: length(rows),
      latest_load_n: current["payload"]["load_n"]
    }
  end

  defp sha(value), do: :crypto.hash(:sha256, Jason.encode!(value)) |> Base.encode16(case: :lower)
end

CheckpointLifecycle.run(System.argv())
