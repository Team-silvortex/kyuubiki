defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryTimers do
  @moduledoc """
  Lease-local retry timers and the pending cancellation monitor.
  Clearing these resources never invokes recovery or changes durable work.
  """

  def clear_all(state) do
    state
    |> clear_handoff()
    |> clear_completion_retries()
    |> clear_registry_retry()
  end

  def defer_runner_loss(state, job_id) do
    # The process and even the store fence may survive reacquisition.
    Process.send_after(self(), {:recover_job, job_id, :runner_loss, state.lease_session}, 10)
    state
  end

  def defer_registry(state, job_id \\ nil, reason \\ nil) do
    state =
      if reason == :completion_retry,
        do: schedule_completion_retry(state, job_id),
        else: state

    if is_nil(state.registry_retry) do
      token = make_ref()
      timer = Process.send_after(self(), {:retry_runner_registry, token}, state.lease_retry_ms)
      %{state | registry_retry: %{token: token, timer: timer}}
    else
      state
    end
  end

  def clear_registry_retry(state) do
    if state.registry_retry, do: Process.cancel_timer(state.registry_retry.timer)
    %{state | registry_retry: nil}
  end

  def schedule_completion_retry(state, job_id) do
    if Map.has_key?(state.completion_retries, job_id) do
      state
    else
      token = make_ref()
      message = {:retry_completion, job_id, token}
      timer = Process.send_after(self(), message, state.lease_retry_ms)
      put_in(state, [:completion_retries, job_id], %{token: token, timer: timer})
    end
  end

  def forget_completion_retry(state, job_id) do
    {retry, remaining} = Map.pop(state.completion_retries, job_id)
    if retry, do: Process.cancel_timer(retry.timer)
    %{state | completion_retries: remaining}
  end

  defp clear_completion_retries(state) do
    Enum.each(state.completion_retries, fn {_, retry} -> Process.cancel_timer(retry.timer) end)
    %{state | completion_retries: %{}}
  end

  def clear_handoff(state) do
    if pending = Map.get(state, :cancellation_handoff) do
      if pending.ref, do: Process.demonitor(pending.ref, [:flush])
      Process.cancel_timer(pending.expiry_timer)
      if pending.ready_timer, do: Process.cancel_timer(pending.ready_timer)
    end

    Map.put(state, :cancellation_handoff, nil)
  end

  def arm_handoff(state, holder, jobs, authority, deadline) do
    state = clear_handoff(state)
    token = make_ref()

    pending = %{
      holder: holder,
      jobs: jobs,
      authority: authority,
      deadline: deadline,
      token: token,
      ref: if(holder, do: Process.monitor(holder)),
      expiry_timer:
        Process.send_after(
          self(),
          {:cancellation_handoff_expired, token},
          max(deadline - System.monotonic_time(:millisecond), 0)
        ),
      # Registry removal and process-monitor delivery need not arrive in the same order.
      ready_timer:
        if(is_nil(holder),
          do: Process.send_after(self(), {:cancellation_handoff_ready, token}, 10)
        )
    }

    %{state | cancellation_handoff: pending}
  end
end
