# Read-only probe: pages from the same local job the Workbench inspected.
alias KyuubikiSdk.{AgentClient, Session}

[port, id] = System.argv()
number = String.to_integer(port)
true = number in 1025..65535 and number not in [3000, 4000, 5001, 5002]
true = Regex.match?(~r/\A[a-f0-9]{16}\z/, id)
{:ok, _} = Application.ensure_all_started(:kyuubiki_sdk)
session = Session.new(base_url: "http://127.0.0.1:#{number}")

for kind <- ["nodes", "elements"],
    page <- AgentClient.stream_result_chunks(session, id, kind, page_size: 240, max_pages: 4) do
  IO.puts(Jason.encode!(page))
end
