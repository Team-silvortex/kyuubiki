# Synchronous observation of the real SQLite write. Nothing outside the
# explicitly isolated live test process loads this file or receives a gate.
defmodule KyuubikiWeb.TestSupport.InstalledCheckpointCut do
  @moduledoc false
  alias KyuubikiWeb.{SqliteRepo, Storage}

  def arm!(mode) do
    root = System.fetch_env!("TMPDIR")
    database = Path.join(root, "research.sqlite3")
    true = Mix.env() == :test and Storage.sqlite?()
    SqliteRepo = Storage.repo_module!()
    true = Regex.match?(~r/\Akyuubiki-study-[A-Za-z0-9]{6}\z/, Path.basename(root))
    true = database == System.fetch_env!("SQLITE_DATABASE_PATH")
    config = SqliteRepo.config()
    true = Path.expand(Keyword.fetch!(config, :database)) == Path.expand(database)
    marker = Path.join(root, "receipt-in-transaction.json")

    case mode do
      "pause" ->
        false = File.exists?(marker)
        event = Keyword.fetch!(config, :telemetry_prefix) ++ [:query]
        :ok = :telemetry.attach(__MODULE__, event, &__MODULE__.observe/4, {SqliteRepo, marker})
        0

      "resume" ->
        true = File.regular?(marker)
        port = System.fetch_env!("KYUUBIKI_TEST_CHECKPOINT_PORT") |> String.to_integer()
        true = port in 1025..65535 and port not in [3000, 4000, 5001, 5002]
        port
    end
  end

  def observe(_, _, %{repo: repo, query: query, result: {:ok, _}}, {repo, marker}) do
    if String.starts_with?(query, ~s(INSERT INTO "kyuubiki_checkpoint_requests")) and
         repo.in_transaction?() do
      # Use the writer's own connection. A second, independent connection
      # must still see only the original project until COMMIT.
      [[projects, models, versions, receipts]] =
        Ecto.Adapters.SQL.query!(
          repo,
          """
          SELECT (SELECT count(*) FROM kyuubiki_projects),
                 (SELECT count(*) FROM kyuubiki_models),
                 (SELECT count(*) FROM kyuubiki_model_versions),
                 (SELECT count(*) FROM kyuubiki_checkpoint_requests)
          """,
          [],
          telemetry_event: nil
        ).rows

      data = %{
        pid: System.pid(),
        counts: [projects, models, versions, receipts],
        at: System.system_time(:millisecond)
      }

      File.write!(marker <> ".next", Jason.encode!(data), [:exclusive])
      File.rename!(marker <> ".next", marker)
      Process.sleep(15_000)
    end
  end

  def observe(_, _, _, _), do: :ok
end
