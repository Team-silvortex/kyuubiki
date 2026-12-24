defmodule KyuubikiSdk.MixProject do
  use Mix.Project

  def project do
    [
      app: :kyuubiki_sdk,
      version: "3.10.4",
      description: "Headless study, workflow and control-plane client for Kyuubiki",
      package: [
        licenses: ["MIT"],
        links: %{"Source" => "https://github.com/Team-silvortex/kyuubiki"}
      ],
      elixir: "~> 1.19",
      start_permanent: Mix.env() == :prod,
      deps: deps()
    ]
  end

  def application do
    [
      extra_applications: [:logger, :inets, :ssl, :public_key, :crypto]
    ]
  end

  defp deps do
    [
      {:jason, "~> 1.4"}
    ]
  end
end
