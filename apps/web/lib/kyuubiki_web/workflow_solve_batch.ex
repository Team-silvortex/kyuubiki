defmodule KyuubikiWeb.WorkflowSolveBatch do
  @moduledoc false

  alias KyuubikiWeb.WorkflowGraphRecovery

  def invoke({node, operator, payload, binding}, callback) do
    if is_function(callback, 4),
      do: callback.(operator, payload, node, binding),
      else: callback.(operator, payload, node)
  end

  def run_cases([{node, _, _, _} = request], callback) do
    result = invoke(request, callback)
    WorkflowGraphRecovery.check_barrier!(node["id"], result)
    {[result], 0.0}
  end

  def run_cases(requests, callback) do
    {results, overlap} = run(requests, callback)
    {Enum.map(results, &elem(&1, 1)), overlap}
  end

  # One bounded wave, never the full graph. Keep workers linked to the job owner:
  # the existing watchdog, Agent RPC deadline and dispatch guards still apply.
  def run(requests, callback) do
    results =
      requests
      |> Task.async_stream(&execute(&1, callback),
        ordered: true,
        max_concurrency: length(requests),
        timeout: :infinity
      )
      |> Enum.map(fn
        {:ok, outcome} -> outcome
        {:exit, reason} -> exit(reason)
      end)

    # Drain admitted siblings before publishing or failing. A later checkpoint
    # barrier must not be hidden behind an earlier ordinary solver failure.
    Enum.each(results, fn
      {:raised, kind, reason, stack} -> :erlang.raise(kind, reason, stack)
      _ -> :ok
    end)

    Enum.each(results, fn {id, result, _} -> WorkflowGraphRecovery.check_barrier!(id, result) end)

    {results, overlap_ms(results)}
  end

  # Count time already covered by earlier callbacks once per overlapping
  # worker. The sum of durations minus this value is the union of intervals.
  defp overlap_ms(results) do
    intervals = results |> Enum.map(&elem(&1, 2)) |> Enum.sort()
    [{_, first_end} | rest] = intervals

    {_, overlap} =
      Enum.reduce(rest, {first_end, 0}, fn {start, stop}, {last_end, total} ->
        shared = max(min(last_end, stop) - start, 0)
        {max(last_end, stop), total + shared}
      end)

    overlap / 1000.0
  end

  defp execute({node, _, _, _} = request, callback) do
    started = System.monotonic_time(:microsecond)
    result = invoke(request, callback)
    {node["id"], result, {started, System.monotonic_time(:microsecond)}}
  catch
    kind, reason -> {:raised, kind, reason, __STACKTRACE__}
  end
end
