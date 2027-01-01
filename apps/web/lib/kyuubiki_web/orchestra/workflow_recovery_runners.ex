defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryRunners do
  @moduledoc false

  alias KyuubikiWeb.Orchestra.WorkflowJobRunner
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryOwnership, as: Ownership
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryTimers, as: Timers

  def running(job_id, state) do
    case WorkflowJobRunner.running(job_id) do
      :error ->
        # Task startup returns before registration. A live tracked process still owns
        # that startup window; absence from Registry does not authorize a second runner.
        case state.jobs[job_id] do
          %{pid: pid} -> if Process.alive?(pid), do: {:ok, pid}, else: :error
          nil -> :error
        end

      reply ->
        reply
    end
  end

  # The retry timer is consumed before the registry lookup. Its reason still
  # carries publication-only intent when that lookup finds a live runner.
  def publication_only?(state, job_id, reason) do
    reason == :completion_retry or Map.has_key?(state.completion_retries, job_id) or
      finalizing?(state, job_id)
  end

  defp finalizing?(state, job_id),
    do: match?(%{purpose: :finalizing}, state.jobs[job_id])

  def staged(state, job_id) do
    case state.jobs[job_id] do
      nil -> state
      runner -> put_in(state, [:jobs, job_id], Map.put(runner, :purpose, :finalizing))
    end
  end

  def observe(job_id, pid, state, reason) do
    purpose =
      cond do
        match?(%{purpose: :retired}, state.jobs[job_id]) -> :retired
        publication_only?(state, job_id, reason) -> :finalizing
        true -> :executing
      end

    track(job_id, pid, state, purpose)
  end

  def track(job_id, pid, state, purpose) when is_pid(pid) do
    previous = state.jobs[job_id]
    state = Timers.forget_completion_retry(state, job_id)

    case previous do
      %{pid: ^pid, ref: ref} ->
        put_in(state, [:jobs, job_id], %{pid: pid, ref: ref, purpose: purpose})

      _ ->
        refs =
          if previous do
            Process.demonitor(previous.ref, [:flush])
            Map.delete(state.refs, previous.ref)
          else
            state.refs
          end

        ref = Process.monitor(pid)
        runner = %{pid: pid, ref: ref, purpose: purpose}
        %{state | refs: Map.put(refs, ref, job_id), jobs: Map.put(state.jobs, job_id, runner)}
    end
  end

  def retire(state, job_id) do
    state = Timers.forget_completion_retry(state, job_id)

    jobs =
      case state.jobs[job_id] do
        nil -> state.jobs
        runner -> Map.put(state.jobs, job_id, Map.put(runner, :purpose, :retired))
      end

    %{
      state
      | jobs: jobs,
        progress: Map.delete(state.progress, job_id),
        activity: Map.delete(state.activity, job_id)
    }
  end

  def down(ref, state) do
    case Map.pop(state.refs, ref) do
      {nil, _} ->
        state

      {job_id, refs} ->
        publication_only? = finalizing?(state, job_id)
        retired? = match?(%{purpose: :retired}, state.jobs[job_id])

        next = %{
          state
          | refs: refs,
            jobs: Map.delete(state.jobs, job_id),
            progress: Map.delete(state.progress, job_id),
            activity: Map.delete(state.activity, job_id)
        }

        cond do
          not Ownership.owner?(next) or retired? ->
            next

          publication_only? ->
            Timers.schedule_completion_retry(next, job_id)

          true ->
            Timers.defer_runner_loss(next, job_id)
        end
    end
  end
end
