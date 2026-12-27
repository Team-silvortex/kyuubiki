# Test-only: collect independent SDK receipts, not an Elixir policy evaluator.
defmodule PortableGateReceipts do
  alias KyuubikiSdk.{ControlPlaneClient, Session}

  def collect(port, %{
        "schema_version" => "kyuubiki.workflow-regression-suite/v1",
        "workflows" => pairs,
        "program" => %{"cases" => cases}
      })
      when port in 1025..65535 and port not in [3000, 4000, 5001, 5002] and
             length(pairs) * length(cases) in 1..6 do
    session = Session.new(base_url: "http://127.0.0.1:#{port}")

    {_, rows} =
      for {pair, index} <- Enum.with_index(pairs),
          trial <- cases,
          side <- ["before", "after"],
          reduce: {MapSet.new(), []} do
        {seen, acc} ->
          graph = pair[side]
          submitted = unwrap(Session.submit_workflow_graph_job(session, graph, trial["inputs"]))
          id = submitted["job"]["job_id"]
          false = MapSet.member?(seen, id)
          %{terminal: terminal} = unwrap(Session.wait_for_job(session, id, poll_interval: 100, timeout: 15_000))
          status = terminal["job"]["status"]

          case status do
            "completed" ->
              saved = unwrap(ControlPlaneClient.fetch_result(session.control_plane, id))["result"]
              true = saved["workflow_id"] == graph["id"] and saved == terminal["result"]

            "failed" ->
              :ok
          end

          row = %{index: index, name: trial["name"], side: side, id: id,
                  status: status, workflow_id: graph["id"]}
          {MapSet.put(seen, id), [row | acc]}
      end

    Enum.reverse(rows)
  end

  defp unwrap({:ok, value}), do: value
  defp unwrap({:error, %{code: "job_identity"}}) do
    IO.puts(:stderr, "job_identity")
    System.halt(1)
  end
end

{:ok, _} = Application.ensure_all_started(:kyuubiki_sdk)
[port] = System.argv()
suite = IO.read(:stdio, :eof) |> Jason.decode!()
PortableGateReceipts.collect(String.to_integer(port), suite) |> Jason.encode!() |> IO.puts()
