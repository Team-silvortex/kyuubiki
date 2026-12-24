# Run from apps/web with MIX_ENV=test mix run --no-start. Never accepts an existing database.
Code.require_file("test/support/database_fixture.exs")

alias KyuubikiWeb.Storage.{DatabaseMigrations, MigrationQuery, SqliteLifecycle}
alias KyuubikiWeb.TestSupport.DatabaseFixture, as: Fixture

[output] = System.argv()
File.mkdir!(output)
File.chmod!(output, 0o700)
{:ok, _} = Application.ensure_all_started(:exqlite)
legacy = Path.join(output, "revision-three.sqlite3")
current = Path.join(output, "revision-four.sqlite3")
db = Fixture.open!(legacy)

try do
  # Mirror project_script_migration_test.exs on this newly created, synthetic file only.
  Fixture.legacy!(db)
  DatabaseMigrations.upgrade_candidate!(db, :sqlite)
  MigrationQuery.rows!(db, "DROP TABLE kyuubiki_project_scripts")
  MigrationQuery.rows!(db, "DELETE FROM kyuubiki_data_migrations WHERE version = 4")
after
  Fixture.close!(db)
end

%{"data_version" => 3, "status" => "upgrade_required"} = source = SqliteLifecycle.plan!(legacy)
receipt = SqliteLifecycle.upgrade!(legacy, current, source["source_sha256"])

%{"status" => "verified", "database" => %{"status" => "current", "data_version" => 4}} =
  verified = SqliteLifecycle.verify!(current, receipt)

^source = SqliteLifecycle.plan!(legacy)

for {name, record} <- [{"v3-plan", source}, {"upgrade", receipt}, {"verified", verified}] do
  File.write!(Path.join(output, name <> ".json"), Jason.encode!(record, pretty: true), [
    :exclusive
  ])
end

IO.puts("Verified synthetic SQLite v3 -> v4; original unchanged. No runtime activation.")
