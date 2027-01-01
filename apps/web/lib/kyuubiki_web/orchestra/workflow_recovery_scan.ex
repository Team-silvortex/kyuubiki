defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryScan do
  @moduledoc false

  require KyuubikiWeb.Jobs.Lifecycle, as: Lifecycle
  require KyuubikiWeb.Orchestra.WorkflowRecoveryRecord, as: WorkflowRecoveryRecord

  alias KyuubikiWeb.Jobs.{ProgressEvent, Store}
  alias KyuubikiWeb.Orchestra.{LeaseStore, WorkflowJobReader, WorkflowJobRunner}
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryOwnership, as: Ownership
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryTimers, as: Timers
  alias KyuubikiWeb.Storage.FailureBoundary

  def retry_registry(state, token, recover) do
    case state.registry_retry do
      %{token: ^token} ->
        next = Timers.clear_registry_retry(state)
        if Ownership.owner?(next), do: elem(recover.(next), 1), else: next

      _ ->
        state
    end
  end

  def retry_completion(state, job_id, token, recover_job) do
    case Map.get(state.completion_retries, job_id) do
      %{token: ^token} ->
        # Re-read durable evidence and ownership; never retain a stale result to publish.
        {_, next} =
          recover_job.(job_id, :completion_retry, Timers.forget_completion_retry(state, job_id))

        next

      _ ->
        state
    end
  end

  def missing_completion_runtime(state, job_id, :completion_retry) do
    case Store.get(job_id) do
      {:ok, %{status: status}} when Lifecycle.active?(status) ->
        Timers.schedule_completion_retry(state, job_id)

      _ ->
        state
    end
  end

  def missing_completion_runtime(state, _job_id, _reason), do: state

  def after_completion_block(state, job_id, reply) do
    case reply do
      {:error, {:workflow_recovery_blocked, :workflow_completion_checkpoint_invalid}} ->
        KyuubikiWeb.Orchestra.WorkflowRecoveryRunners.retire(state, job_id)

      {:error, {:completion_persistence_failed, {:invalid_payload, _}}} ->
        state

      {:error, {:completion_persistence_failed, _}} ->
        Timers.schedule_completion_retry(state, job_id)

      {:error, {:stale_job_snapshot, _}} ->
        Timers.schedule_completion_retry(state, job_id)

      {:error, :stale_analysis_result} ->
        Timers.schedule_completion_retry(state, job_id)

      {:error, {:result_not_found, ^job_id}} ->
        Timers.schedule_completion_retry(state, job_id)

      _ ->
        Ownership.after_write(state, reply)
    end
  end

  @dispatch_incomplete {:unreconciled, "workflow_recovery_dispatch_incomplete"}

  def dispatch_outcome(_job, {:ok, _pid}), do: :recovered

  def dispatch_outcome(_job, {:error, {reason, _}})
      when reason in [:workflow_replay_blocked, :workflow_recovery_blocked], do: :blocked

  def dispatch_outcome(_job, {:error, reason})
      when reason in [
             :orchestra_lease_lost,
             :orchestra_lease_store_unavailable,
             :analysis_store_unavailable
           ],
      do: :skipped

  def dispatch_outcome(job, {:error, {:stale_job_snapshot, id}}) when id == job.job_id do
    if WorkflowJobReader.now_terminal?(job), do: :skipped, else: @dispatch_incomplete
  end

  def dispatch_outcome(_job, {:error, _}), do: @dispatch_incomplete

  def reconcile_terminal(
        job,
        %{"_workflow_recovery" => %{"state" => terminal} = recovery} = runtime,
        lease
      )
      when WorkflowRecoveryRecord.terminal?(terminal) do
    update = terminal_update(job.job_id, terminal, recovery)

    case commit_runtime_state(job, runtime, update, lease) do
      {:ok, _job} -> :ok
      :already_terminal -> :ok
      error -> error
    end
  end

  def block_legacy(job, runtime, lease) do
    update = %{
      job_id: job.job_id,
      stage: "failed",
      progress: 1.0,
      message: "workflow recovery blocked: legacy active job has no durable execution envelope"
    }

    commit_runtime_state(job, runtime, update, lease)
  end

  defp commit_runtime_state(job, runtime, update, lease) do
    # SQL rolls stale writes back to the outer lease transaction. Interpret
    # the outcome only after that transaction closes, just as on JSON storage.
    result =
      LeaseStore.with_lease(lease, fn ->
        Store.apply_progress_with_result(update, job, runtime, runtime)
      end)

    case result do
      {:error, {:stale_job_snapshot, _}} = stale ->
        if WorkflowJobReader.now_terminal?(job),
          do: :already_terminal,
          else: stale

      reply ->
        reply
    end
  end

  defp terminal_update(job_id, terminal, _recovery) when terminal in ["completed", "cancelled"],
    do: %{job_id: job_id, stage: terminal, progress: 1.0}

  defp terminal_update(job_id, terminal, recovery),
    do: %{
      job_id: job_id,
      stage: "failed",
      progress: 1.0,
      message: terminal_message(terminal, recovery)
    }

  defp terminal_message(terminal, recovery) do
    event =
      case Map.get(recovery, "history") do
        history when is_list(history) -> List.last(history)
        _ -> nil
      end

    message =
      if is_map(event) do
        diagnostic_message(event["message"], "") ||
          diagnostic_message(event["reason"], "workflow recovery blocked: ")
      end

    message || "workflow execution ended in #{terminal} state"
  end

  # Diagnostics must not prevent terminal reconciliation; retain the raw history unchanged.
  defp diagnostic_message(value, prefix) when is_binary(value) do
    if byte_size(value) + byte_size(prefix) <= ProgressEvent.message_max_bytes() and
         String.valid?(value) and String.trim(value) != "",
       do: prefix <> value
  end

  defp diagnostic_message(_, _), do: nil

  def run(state, recover_job) do
    case WorkflowJobRunner.registry_status() do
      :ok -> run_available(Timers.clear_registry_retry(state), recover_job)
      {:error, reason} -> {unavailable_summary(reason), Timers.defer_registry(state)}
    end
  end

  defp run_available(state, recover_job) do
    case FailureBoundary.run(&Store.list/0) do
      {:error, :analysis_store_unavailable} ->
        {unavailable_summary(:analysis_store_unavailable),
         Ownership.lose(state, :analysis_store_unavailable)}

      jobs when is_list(jobs) ->
        if Ownership.owner?(state) do
          jobs
          |> Enum.filter(&(&1.status == :failed))
          |> Enum.map(& &1.job_id)
          |> KyuubikiWeb.Orchestra.WorkflowCancellationDelivery.kick(
            KyuubikiWeb.Orchestra.WorkflowCancellationStore.authority(state)
          )
        end

        recover(Enum.filter(jobs, &Lifecycle.active?(&1.status)), state, recover_job)
    end
  end

  defp recover(jobs, state, recover_job) do
    {counts, next, incomplete_reason} =
      Enum.reduce(
        jobs,
        {%{recovered: 0, blocked: 0, skipped: 0}, state, nil},
        fn job, {counts, acc, incomplete_reason} ->
          {outcome, updated} = recover_job.(job.job_id, :process_restart, acc)

          {key, reason} =
            case outcome do
              {:unreconciled, reason} -> {:skipped, incomplete_reason || reason}
              key -> {key, incomplete_reason}
            end

          {Map.update!(counts, key, &(&1 + 1)), updated, reason}
        end
      )

    complete? =
      Ownership.owner?(next) and is_nil(next.registry_retry) and is_nil(incomplete_reason)

    reason =
      cond do
        next.registry_retry -> "workflow_runner_registry_unavailable"
        not Ownership.owner?(next) -> Ownership.snapshot(next)["last_error"]
        true -> incomplete_reason
      end

    next = %{
      next
      | recovery_runs: next.recovery_runs + if(complete?, do: 1, else: 0),
        recovered_jobs: next.recovered_jobs + counts.recovered,
        blocked_jobs: next.blocked_jobs + counts.blocked
    }

    {%{
       "status" => if(complete?, do: "completed", else: "interrupted"),
       "reason" => reason,
       "active_jobs" => length(jobs),
       "recovered" => counts.recovered,
       "blocked" => counts.blocked,
       "skipped" => counts.skipped
     }, next}
  end

  defp unavailable_summary(reason) do
    %{
      "status" => "unavailable",
      "reason" => Atom.to_string(reason),
      "active_jobs" => nil,
      "recovered" => 0,
      "blocked" => 0,
      "skipped" => 0
    }
  end
end
