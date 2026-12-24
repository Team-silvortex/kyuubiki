defmodule KyuubikiWeb.Storage.ProjectScriptMigrationTest do
  use ExUnit.Case, async: true
  alias KyuubikiWeb.Storage.{DatabaseMigrations, DatabaseShape, MigrationQuery}
  alias KyuubikiWeb.TestSupport.DatabaseFixture, as: Fixture

  setup do
    db = Fixture.open!(Path.join(Fixture.directory(), "revision-three.sqlite3"))
    on_exit(fn -> Fixture.close!(db) end)
    Fixture.legacy!(db)
    DatabaseMigrations.upgrade_candidate!(db, :sqlite)
    MigrationQuery.rows!(db, "DROP TABLE kyuubiki_project_scripts")
    MigrationQuery.rows!(db, "DELETE FROM kyuubiki_data_migrations WHERE version = 4")
    %{db: db}
  end

  test "v3 is readable by its own receipt but cannot be silently upgraded", %{db: db} do
    plan = DatabaseMigrations.plan!(db, :sqlite)
    assert plan["data_version"] == 3
    assert plan["target_data_version"] == 4
    assert plan["status"] == "upgrade_required"
    assert DatabaseMigrations.plan_for_target(plan, 3)["status"] == "current"

    assert_raise RuntimeError, ~r/upgrade required/, fn ->
      DatabaseMigrations.boot!(db, :sqlite)
    end

    assert plan == DatabaseMigrations.plan!(db, :sqlite)
    rows = MigrationQuery.rows!(db, "SELECT * FROM kyuubiki_data_migrations ORDER BY version")
    old_payload = MigrationQuery.rows!(db, "SELECT payload FROM kyuubiki_analysis_results")
    assert DatabaseMigrations.upgrade_candidate!(db, :sqlite)["data_version"] == 4
    assert DatabaseMigrations.plan!(db, :sqlite) == DatabaseMigrations.sqlite_reader_plan()

    assert MigrationQuery.rows!(
             db,
             "SELECT * FROM kyuubiki_data_migrations WHERE version <= 3 ORDER BY version"
           ) == rows

    assert MigrationQuery.rows!(db, "SELECT payload FROM kyuubiki_analysis_results") ==
             old_payload

    assert MigrationQuery.rows!(db, "SELECT * FROM kyuubiki_project_scripts") == []

    assert DatabaseShape.contracts(:postgres)["kyuubiki_project_scripts"]["assets"].type ==
             "JSONB"

    assert DatabaseMigrations.checksum(:postgres) != DatabaseMigrations.checksum(:sqlite)
  end

  test "v4 failure leaves the three original ledger entries and tables intact", %{db: db} do
    MigrationQuery.rows!(db, "CREATE INDEX kyuubiki_project_scripts ON kyuubiki_jobs(status)")
    before = MigrationQuery.rows!(db, "SELECT sql FROM sqlite_schema ORDER BY name")
    assert_raise MatchError, fn -> DatabaseMigrations.upgrade_candidate!(db, :sqlite) end
    assert MigrationQuery.rows!(db, "SELECT sql FROM sqlite_schema ORDER BY name") == before
    assert DatabaseMigrations.plan!(db, :sqlite)["data_version"] == 3
  end
end
