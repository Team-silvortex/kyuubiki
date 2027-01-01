# From apps/web: MIX_ENV=test mix run --no-start ../../scripts/orchestra-metadata-benchmark.exs
# Measures local metadata work only, not GenServer queueing, disk I/O or RPC time.
alias Exqlite.Sqlite3
alias KyuubikiWeb.Playground.AgentRegistry
alias KyuubikiWeb.Storage.{DatabaseMigrations, MigrationQuery}

measure = fn label, batch, read ->
  run = fn -> Enum.each(1..batch, fn _ -> read.() end) end
  run.()
  run.()
  samples = for _ <- 1..9, do: elem(:timer.tc(run), 0) / batch
  IO.puts("#{label} #{Float.round(Enum.at(Enum.sort(samples), 4), 2)} us/read")
end

now = DateTime.utc_now()

for n <- [32, 512] do
  agents =
    Map.new(1..n, fn i ->
      id = Integer.to_string(i)
      age = if rem(i, 4) == 0, do: 120, else: 1

      {id,
       %{
         id: id,
         last_seen_at: DateTime.add(now, -age, :second),
         control_mode: "orch_managed",
         orch_id: "local",
         orch_session_id: "single"
       }}
    end)

  leases =
    Map.new(agents, fn {id, _} ->
      {id, %{lease_id: "lease-#{id}", agent_id: id, claimed_at: DateTime.add(now, -2, :second)}}
    end)

  state = %{agents: agents, leases: leases}

  snapshot = fn ->
    {:reply, info, ^state} = AgentRegistry.handle_call(:status_snapshot, nil, state)
    info
  end

  info = snapshot.()
  true = info.stale_agents == div(n, 4)
  true = info.stale_execution_lease_count == div(n, 4)
  true = length(info.active_execution_leases) == n
  measure.("registry_#{n}", if(n == 32, do: 30, else: 5), snapshot)
end

{:ok, raw} = Sqlite3.open(":memory:")

try do
  db = {:sqlite, raw}
  plan = fn -> DatabaseMigrations.plan!(db, :sqlite) end
  %{"status" => "empty"} = plan.()
  measure.("empty", 7, plan)
  DatabaseMigrations.boot!(db, :sqlite)
  %{"status" => "current", "data_version" => 4, "managed_table_count" => 16} = plan.()
  measure.("v4", 5, plan)

  for i <- 1..64, do: MigrationQuery.rows!(db, "CREATE TABLE other_#{i} (n INTEGER)")
  %{"status" => "current", "managed_table_count" => 16} = plan.()
  measure.("v4_siblings_64", 2, plan)
after
  Sqlite3.close(raw)
end
