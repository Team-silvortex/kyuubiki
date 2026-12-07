defmodule KyuubikiWeb.TestSupport.Tet10InterruptionProbe do
  @moduledoc false
  alias KyuubikiWeb.Playground.AgentClient

  # Observe real typed dispatches. Arm the existing Agent safe point only on the middle grid.
  def request("solve_solid_tetra_p2" = method, payload, progress, opts) do
    root = System.fetch_env!("KYUUBIKI_TEST_TET10_GATE")
    job = Keyword.fetch!(opts, :job_id)
    count = length(Map.fetch!(payload, "nodes"))

    if count == 27 and File.regular?(Path.join(root, "interrupt-middle")) do
      File.write!(Path.join(root, "execution.hold"), job)
    end

    trace = fn event ->
      File.write!(Path.join(root, "tet10-dispatches"), "#{job} #{count} #{event}\n", [:append])
    end

    trace.("call")
    result = AgentClient.request(method, payload, progress, opts)
    trace.(if match?({:ok, _}, result), do: "ok", else: "error")
    result
  end
end
