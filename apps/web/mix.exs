defmodule KyuubikiWeb.MixProject do
  use Mix.Project

  def project do
    [
      app: :kyuubiki_web,
      version: System.get_env("KYUUBIKI_RELEASE_VERSION", "3.10.2"),
      elixir: "~> 1.19",
      start_permanent: Mix.env() == :prod,
      test_ignore_filters: [~r{^test/support/}],
      deps: deps(),
      aliases: aliases(),
      releases: releases()
    ]
  end

  def application do
    [
      extra_applications: [:logger, :ecto_sql],
      mod: {KyuubikiWeb.Application, []}
    ]
  end

  def cli do
    [
      preferred_envs: [ci: :test]
    ]
  end

  defp aliases do
    [
      setup: ["compile"],
      ci: ["format --check-formatted", "test"]
    ]
  end

  defp releases do
    [
      kyuubiki_web: [
        include_executables_for: [:unix, :windows]
      ]
    ]
  end

  defp deps do
    [
      {:jason, "~> 1.4"},
      # Keep dynamic JSON paths and splice lists out of unbounded query caches.
      {:ecto, "~> 3.14.3"},
      {:ecto_sql, "~> 3.13"},
      {:ecto_sqlite3, "~> 0.17"},
      # Native statement cleanup must not block a scheduler behind a busy writer.
      {:exqlite, "~> 0.42.0"},
      {:postgrex, "~> 0.20"},
      {:plug, "~> 1.20.4"},
      {:bandit, "~> 1.14.1"}
    ]
  end
end
