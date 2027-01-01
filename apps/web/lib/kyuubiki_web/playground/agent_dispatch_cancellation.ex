defmodule KyuubikiWeb.Playground.AgentDispatchCancellation do
  @moduledoc "Bounded cancellation of captured RPC requests, not every execution sharing a job ID."
  alias KyuubikiWeb.Playground.AgentExecutionCancellation
  alias KyuubikiWeb.Playground.AgentExecutionIdentity, as: Identity
  alias KyuubikiWeb.Playground.AgentCancellationDirectory, as: Directory

  @budget_ms 15_000

  def policy do
    %{
      max_requests: Identity.max_requests(),
      max_endpoints: Identity.max_endpoints(),
      delivery_start_budget_ms: @budget_ms,
      scope: "captured_request_and_observed_process_generation",
      job_wide_fallback: false,
      durable_delivery: false,
      execution_terminal_confirmed: false
    }
  end

  def cancel(job_id, targets, opts \\ []) do
    with {:ok, identified} <- Identity.identify_snapshot(job_id, targets) do
      clock = Keyword.get(opts, :clock, fn -> System.monotonic_time(:millisecond) end)
      deadline = clock.() + @budget_ms
      probe = Keyword.get(opts, :probe, &AgentExecutionCancellation.describe/2)
      sender = Keyword.get(opts, :send_cancel, &AgentExecutionCancellation.send_endpoint/3)

      {results, _} =
        Enum.map_reduce(identified, %{}, fn {request, key}, cache ->
          endpoint = request.endpoint

          {delivery, cache} =
            with {:ok, current, remaining} <- current_endpoint(key, opts, deadline, clock) do
              description =
                Map.get_lazy(cache, key, fn -> probe_safely(probe, current, remaining) end)

              observed =
                AgentExecutionCancellation.observe(job_id, request.request_id, description)

              delivery = deliver_current(key, observed, sender, opts, deadline, clock)
              {delivery, Map.put(cache, key, description)}
            else
              {:error, status} -> {AgentExecutionCancellation.not_sent(status), cache}
            end

          {Map.merge(delivery, %{"agent_id" => endpoint.id, "request_id" => request.request_id}),
           cache}
        end)

      {:ok, receipt(job_id, targets, results)}
    end
  catch
    :exit, _ -> {:error, :execution_cancellation_unavailable}
  end

  defp current_endpoint(key, opts, deadline, clock),
    do: Directory.lookup(key, deadline, Keyword.put(opts, :clock, clock))

  defp deliver_current(
         key,
         %{"execution_target" => %{}} = observed,
         sender,
         opts,
         deadline,
         clock
       ) do
    # Cached observations bind execution identity, not continued endpoint membership.
    with {:ok, endpoint, remaining} <- current_endpoint(key, opts, deadline, clock) do
      deliver(endpoint, observed, sender, remaining)
    else
      {:error, status} -> AgentExecutionCancellation.not_sent(status)
    end
  end

  defp deliver_current(_, observed, sender, _, deadline, clock),
    do: deliver(nil, observed, sender, deadline - clock.())

  defp deliver(_, _, _, remaining) when remaining <= 0,
    do: AgentExecutionCancellation.not_sent("delivery_budget_exhausted")

  defp deliver(endpoint, %{"execution_target" => %{} = target}, sender, remaining),
    do:
      AgentExecutionCancellation.deliver(endpoint, target, fn endpoint, target ->
        sender.(endpoint, target, remaining)
      end)

  defp deliver(_, %{"execution_target" => nil}, _, _),
    do: AgentExecutionCancellation.not_sent("execution_target_invalid")

  defp deliver(_, observation, _, _),
    do: AgentExecutionCancellation.not_sent(observation["status"])

  defp probe_safely(probe, endpoint, remaining) do
    probe.(endpoint, remaining)
  catch
    :exit, _ -> {:error, :execution_observation_unavailable}
  end

  def validate_snapshot(job_id, targets) do
    with {:ok, _} <- Identity.identify_snapshot(job_id, targets), do: :ok
  end

  defp receipt(job_id, targets, results) do
    registered = Enum.count(results, &(&1["cancel_registered"] == true))

    status =
      cond do
        results == [] and targets.queued_cancelled_count + targets.reserved_cancelled_count > 0 ->
          "cancelled_before_dispatch"

        results == [] ->
          "no_active_dispatch"

        registered == length(results) ->
          "requested"

        registered > 0 ->
          "partially_requested"

        Enum.any?(results, &(&1["status"] == "cancellation_outcome_unknown")) ->
          "cancellation_outcome_unknown"

        true ->
          "not_requested"
      end

    %{
      "schema_version" => "kyuubiki.orchestra-dispatch-cancellation/v1",
      "job_id" => job_id,
      "status" => status,
      "request_count" => length(results),
      "registered_count" => registered,
      "queued_cancelled_count" => targets.queued_cancelled_count,
      "reserved_cancelled_count" => targets.reserved_cancelled_count,
      "targets" => results,
      "execution_terminal_confirmed" => false,
      "automatic_replay_authorized" => false,
      "pending_cancellation_created" => false,
      "job_wide_fallback_performed" => false,
      "policy" => policy()
    }
  end
end
