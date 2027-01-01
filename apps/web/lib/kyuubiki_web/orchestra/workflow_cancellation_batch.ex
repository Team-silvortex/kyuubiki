defmodule KyuubikiWeb.Orchestra.WorkflowCancellationBatch do
  @moduledoc "Shared bounds and valid-ID selection for idle sweeps and queued continuations."

  @max_jobs 128
  @batch_jobs 16
  @wait_ms 30_000

  def max_pending_jobs, do: @max_jobs
  def batch_jobs, do: @batch_jobs
  def max_wait_ms, do: @wait_ms

  def valid_job_id?(id), do: is_binary(id) and byte_size(id) in 1..1024

  def continuation_jobs(ids, visited) do
    {jobs, _seen, invalid?} =
      Enum.reduce_while(ids, {[], MapSet.new(), false}, fn id, {jobs, seen, invalid?} = acc ->
        cond do
          not valid_job_id?(id) ->
            {:cont, {jobs, seen, true}}

          MapSet.member?(visited, id) or MapSet.member?(seen, id) ->
            {:cont, acc}

          true ->
            seen = MapSet.put(seen, id)
            next = {[id | jobs], seen, invalid?}
            if MapSet.size(seen) > @max_jobs, do: {:halt, next}, else: {:cont, next}
        end
      end)

    # Keep one valid overflow sentinel and one invalid marker, never raw malformed input.
    Enum.reverse(jobs, if(invalid?, do: [nil], else: []))
  end
end
