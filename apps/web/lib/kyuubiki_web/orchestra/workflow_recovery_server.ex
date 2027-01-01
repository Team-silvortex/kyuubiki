defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryServer do
  @moduledoc """
  Owns durable workflow execution claims and recovers them after Orchestra restarts.

  All runtime writes pass through this process so a stale execution generation cannot
  overwrite a newer claim. The durable record remains in the configured result backend,
  so the same behavior is available with JSON, SQLite, and PostgreSQL storage.
  """

  alias KyuubikiWeb.Orchestra.WorkflowRecoveryCoordinator

  use GenServer, id: WorkflowRecoveryCoordinator

  require KyuubikiWeb.Orchestra.WorkflowRecoveryRecord, as: WorkflowRecoveryRecord

  alias KyuubikiWeb.Orchestra.WorkflowJobReader

  import KyuubikiWeb.Orchestra.WorkflowRecoveryStore,
    only: [cancel_recovery: 1, block_recovery: 4, put_claim: 4, park: 5]

  alias KyuubikiWeb.Orchestra.StudySession
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.LeaseStore
  alias KyuubikiWeb.Orchestra.WorkflowActivityStore
  alias KyuubikiWeb.Orchestra.WorkflowCompletionCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowCompletionStore
  alias KyuubikiWeb.Orchestra.WorkflowAdmission
  alias KyuubikiWeb.Orchestra.WorkflowJobRunner
  alias KyuubikiWeb.Orchestra.WorkflowNodeProgress
  alias KyuubikiWeb.Orchestra.WorkflowNodeProgressStore
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard, as: DispatchGuard
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryOwnership, as: Ownership
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryFailure
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryRunners, as: Runners
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryScan
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryTimers
  alias KyuubikiWeb.Orchestra.WorkflowCancellationHandoff, as: CancellationHandoff

  alias KyuubikiWeb.Orchestra.{
    WorkflowCheckpointStore,
    WorkflowSolveCheckpoint,
    WorkflowBranchCheckpoint,
    WorkflowNativeResultCheckpoint,
    WorkflowNativeDispatchEvidence
  }

  alias KyuubikiWeb.Storage.FailureBoundary

  def start_link(_opts) do
    GenServer.start_link(__MODULE__, :ok, name: WorkflowRecoveryCoordinator)
  end

  @impl true
  def init(:ok) do
    Process.flag(:trap_exit, true)
    config = Ownership.config()
    lease_ttl_ms = Ownership.positive_interval(config, :lease_ttl_ms, 15_000)
    lease_heartbeat_ms = Ownership.positive_interval(config, :lease_heartbeat_ms, 5_000)

    state = %{
      session_id: session_id(),
      instance_id: LeaseStore.instance_id(),
      max_attempts: Keyword.get(config, :max_attempts, 3),
      lease_name: Keyword.get(config, :lease_name, "workflow-recovery"),
      lease_ttl_ms: lease_ttl_ms,
      lease_heartbeat_ms: min(lease_heartbeat_ms, max(div(lease_ttl_ms, 2), 1)),
      lease_retry_ms: Ownership.positive_interval(config, :lease_retry_ms, 1_000),
      lease: nil,
      lease_session: nil,
      lease_status: :acquiring,
      lease_holder: nil,
      lease_timer_ref: nil,
      last_lease_error: nil,
      refs: %{},
      jobs: %{},
      progress: %{},
      activity: %{},
      completion_retries: %{},
      registry_retry: nil,
      cancellation_handoff: nil,
      cancellation_handoff_error: nil,
      recovery_runs: 0,
      recovered_jobs: 0,
      blocked_jobs: 0
    }

    {:ok, Ownership.acquire(state)}
  end

  @impl true
  def handle_call({:admit, attrs, graph, inputs, context, options}, _from, state) do
    result =
      Ownership.guarded_write(state, fn ->
        WorkflowAdmission.admit(attrs, graph, inputs, context, options)
      end)

    {:reply, result, Ownership.after_write(state, result)}
  end

  def handle_call({:initialize, job_id, graph, inputs, context, options}, _from, state) do
    result =
      Ownership.guarded_write(state, fn ->
        WorkflowAdmission.initialize(job_id, graph, inputs, context, options)
      end)

    {:reply, result, Ownership.after_write(state, result)}
  end

  def handle_call({:park, job_id, claim, json, receipts}, _from, state) do
    reply =
      if Ownership.owner?(state),
        do: park(job_id, claim, json, receipts, state.lease),
        else: {:error, :orchestra_standby}

    next = if reply == :ok, do: Runners.retire(state, job_id), else: state
    {:reply, reply, Ownership.after_write(next, reply)}
  end

  def handle_call({:advance, job_id, request}, _from, state) do
    {reply, next} =
      if Ownership.owner?(state),
        do: dispatch_job(job_id, {:advance, request}, state),
        else: {{:error, :orchestra_standby}, state}

    {:reply, reply, Ownership.after_write(next, reply)}
  end

  def handle_call({:dispatch, job_id}, _from, state) do
    {reply, next_state} =
      if Ownership.owner?(state),
        do: dispatch_job(job_id, :initial, state),
        else: {{:error, :orchestra_standby}, state}

    {:reply, reply, Ownership.after_write(next_state, reply)}
  end

  def handle_call(
        {:record_progress, job_id, claim, %{"event" => event, "node_id" => node_id}},
        _from,
        state
      )
      when is_binary(node_id) and event in ["operator_activity", "operator_dispatch"] do
    now = System.monotonic_time(:millisecond)
    previous = Map.get(state.activity, job_id)
    persist? = event == "operator_activity" and (is_nil(previous) or now - previous >= 1_000)

    result =
      if Ownership.owner?(state),
        do: WorkflowActivityStore.touch(job_id, claim, node_id, state.lease, persist?),
        else: {:error, :orchestra_standby}

    next = if result == :ok and persist?, do: put_in(state, [:activity, job_id], now), else: state
    {:reply, result, Ownership.after_write(next, result)}
  end

  def handle_call({:record_progress, job_id, claim, progress}, _from, state) do
    if Ownership.owner?(state) and
         WorkflowNodeProgress.persist?(progress, Map.get(state.progress, job_id)) do
      result = WorkflowNodeProgressStore.record(job_id, claim, progress, state.lease)

      next_state =
        if result == :ok,
          do: WorkflowNodeProgress.remember(state, job_id, progress),
          else: state

      {:reply, result, Ownership.after_write(next_state, result)}
    else
      # Throttling persistence must not throttle execution fencing.
      result =
        if Ownership.owner?(state),
          do: WorkflowActivityStore.touch(job_id, claim, nil, state.lease, false),
          else: {:error, :orchestra_standby}

      {:reply, result, Ownership.after_write(state, result)}
    end
  end

  def handle_call({:commit_result, job_id, claim, result}, _from, state) do
    if Ownership.owner?(state) do
      reply = WorkflowCompletionStore.commit(job_id, claim, result, state.lease)
      next_state = if reply == :ok, do: Runners.retire(state, job_id), else: state
      {:reply, reply, Ownership.after_write(next_state, reply)}
    else
      {:reply, {:error, :orchestra_standby}, state}
    end
  end

  def handle_call({:stage_result, job_id, claim, result}, _from, state) do
    reply =
      if Ownership.owner?(state),
        do: WorkflowCompletionStore.stage(job_id, claim, result, state.lease),
        else: {:error, :orchestra_standby}

    next = if reply == :ok, do: Runners.staged(state, job_id), else: state
    {:reply, reply, Ownership.after_write(next, reply)}
  end

  def handle_call({:checkpoint, checkpoint, job_id, claim, action}, _from, state)
      when checkpoint in [
             WorkflowSolveCheckpoint,
             WorkflowBranchCheckpoint,
             WorkflowNativeResultCheckpoint,
             WorkflowNativeDispatchEvidence
           ] do
    result =
      if Ownership.owner?(state),
        do: WorkflowCheckpointStore.access(job_id, claim, action, state.lease, checkpoint),
        else: {:error, :orchestra_standby}

    {:reply, result, Ownership.after_write(state, result)}
  end

  def handle_call({:fail, job_id, claim, message}, _from, state) do
    if Ownership.owner?(state) do
      reply = WorkflowRecoveryFailure.finish(job_id, claim, message, state.lease)
      next_state = if reply == :ok, do: Runners.retire(state, job_id), else: state
      {:reply, reply, Ownership.after_write(next_state, reply)}
    else
      {:reply, {:error, :orchestra_standby}, state}
    end
  end

  def handle_call({:cancel, job_id}, _from, state) do
    reply = Ownership.guarded_write(state, fn -> cancel_recovery(job_id) end)
    next = if reply == :ok, do: Runners.retire(state, job_id), else: state
    {:reply, reply, Ownership.after_write(next, reply)}
  end

  def handle_call({:fail_observed, job, message}, _from, state),
    do: WorkflowRecoveryFailure.handle_observed(job, message, state)

  def handle_call({:expire, job_id, claim, message}, _from, state),
    do: WorkflowRecoveryFailure.handle_expiry(job_id, claim, message, state)

  def handle_call({:cancellation_intent, job_id, action}, _from, state),
    do: KyuubikiWeb.Orchestra.WorkflowCancellationStore.handle(job_id, action, state)

  def handle_call({:delete, job_id}, _from, state) do
    reply = Ownership.guarded_write(state, fn -> Store.delete_with_result(job_id) end)

    if match?({:ok, _job}, reply) do
      case Map.get(state.jobs, job_id) do
        %{pid: pid} -> Process.exit(pid, :shutdown)
        nil -> :ok
      end
    end

    next = if match?({:ok, _job}, reply), do: Runners.retire(state, job_id), else: state
    {:reply, reply, Ownership.after_write(next, reply)}
  end

  def handle_call({:edit_result, job_id, action}, _from, state) do
    reply = Ownership.guarded_write(state, fn -> Store.edit_result(job_id, action) end)
    {:reply, reply, Ownership.after_write(state, reply)}
  end

  def handle_call(:recover_now, _from, state) do
    if Ownership.owner?(state) do
      {summary, next_state} = recover_active_jobs(state)
      {:reply, summary, next_state}
    else
      {:reply, Ownership.standby_summary(state), state}
    end
  end

  def handle_call(:snapshot, _from, state) do
    {:reply,
     %{
       "session_id" => state.session_id,
       "max_attempts" => state.max_attempts,
       "lease" => Ownership.snapshot(state),
       "cancellation_handoff" => CancellationHandoff.summary(state),
       "tracked_jobs" => state.jobs |> Map.keys() |> Enum.sort(),
       "pending_completion_retries" => state.completion_retries |> Map.keys() |> Enum.sort(),
       "runner_registry_retry_pending" => not is_nil(state.registry_retry),
       "recovery_runs" => state.recovery_runs,
       "recovered_jobs" => state.recovered_jobs,
       "blocked_jobs" => state.blocked_jobs
     }, state}
  end

  @impl true
  def handle_cast({:cancellation_handoff, holder, ids, authority, deadline}, state),
    do: {:noreply, CancellationHandoff.defer(state, holder, ids, authority, deadline)}

  @impl true
  def handle_info({:cancellation_handoff_ready, token}, state),
    do: {:noreply, CancellationHandoff.ready(state, token)}

  def handle_info({:cancellation_handoff_expired, token}, state),
    do: {:noreply, CancellationHandoff.expire(state, token)}

  def handle_info(:recover, state) do
    if Ownership.owner?(state) do
      {_summary, next_state} = recover_active_jobs(state)
      {:noreply, next_state}
    else
      {:noreply, state}
    end
  end

  def handle_info(:acquire_lease, state) do
    next = if Ownership.owner?(state), do: state, else: Ownership.acquire(state)
    {:noreply, next}
  end

  def handle_info({:renew_lease, fencing_token, expires_at_ms}, state) do
    {:noreply, Ownership.renew(state, fencing_token, expires_at_ms)}
  end

  def handle_info({:retry_runner_registry, token}, state) do
    {:noreply, WorkflowRecoveryScan.retry_registry(state, token, &recover_active_jobs/1)}
  end

  def handle_info({:retry_completion, job_id, token}, state) do
    {:noreply, WorkflowRecoveryScan.retry_completion(state, job_id, token, &recover_job/3)}
  end

  def handle_info({:recover_job, job_id, :runner_loss, session}, state) do
    if is_reference(session) and session == state.lease_session and Ownership.owner?(state) do
      {_outcome, next_state} = recover_job(job_id, :runner_loss, state)
      {:noreply, next_state}
    else
      {:noreply, state}
    end
  end

  # A queued notification without a lease identity cannot authorize recovery.
  def handle_info({:recover_job, _job_id, :runner_loss}, state), do: {:noreply, state}

  def handle_info({:DOWN, ref, :process, _pid, _reason}, state) do
    case CancellationHandoff.down(state, ref) do
      {:handled, next} -> {:noreply, next}
      :unhandled -> {:noreply, Runners.down(ref, state)}
    end
  end

  @impl true
  def terminate(reason, state) do
    if Ownership.graceful_shutdown?(reason) and Ownership.owner?(state),
      do: LeaseStore.release(state.lease)

    :ok
  end

  defp recover_active_jobs(state), do: WorkflowRecoveryScan.run(state, &recover_job/3)

  defp recover_job(_job_id, _reason, %{lease_status: status} = state) when status != :owner,
    do: {:skipped, state}

  defp recover_job(job_id, reason, state) do
    case FailureBoundary.run(fn -> do_recover_job(job_id, reason, state) end) do
      {:error, :analysis_store_unavailable} ->
        {:skipped, Ownership.lose(state, :analysis_store_unavailable)}

      result ->
        result
    end
  end

  defp do_recover_job(job_id, reason, state) do
    case Runners.running(job_id, state) do
      {:error, :workflow_runner_registry_unavailable} ->
        {:skipped, WorkflowRecoveryTimers.defer_registry(state, job_id, reason)}

      {:ok, pid} ->
        {:skipped, Runners.observe(job_id, pid, state, reason)}

      :error ->
        recover_untracked(job_id, reason, state)
    end
  end

  defp recover_untracked(job_id, reason, state) do
    case WorkflowJobReader.recovery_snapshot(job_id, state.lease) do
      {:ok, _job, _runtime, %{"state" => "paused"}} ->
        {:skipped, state}

      {:ok, job, runtime, %{"state" => terminal}}
      when WorkflowRecoveryRecord.terminal?(terminal) ->
        result = WorkflowRecoveryScan.reconcile_terminal(job, runtime, state.lease)

        outcome =
          if result == :ok,
            do: :skipped,
            else: {:unreconciled, "workflow_terminal_reconciliation_incomplete"}

        {outcome, Ownership.after_write(state, result)}

      {:ok, job, runtime, recovery} ->
        mode = DispatchGuard.route(reason, Runners.publication_only?(state, job_id, reason))

        {reply, next} = dispatch_snapshot(job, runtime, recovery, reason, mode, state)
        {WorkflowRecoveryScan.dispatch_outcome(job, reply), Ownership.after_write(next, reply)}

      {:legacy_workflow, job, runtime} ->
        result = WorkflowRecoveryScan.block_legacy(job, runtime, state.lease)

        outcome =
          case result do
            {:ok, _job} -> :blocked
            :already_terminal -> :skipped
            _ -> {:unreconciled, "workflow_legacy_reconciliation_incomplete"}
          end

        {outcome, Ownership.after_write(state, result)}

      {:error, _} = error ->
        {:skipped, Ownership.after_write(state, error)}

      :error ->
        {:skipped, WorkflowRecoveryScan.missing_completion_runtime(state, job_id, reason)}
    end
  end

  defp dispatch_job(job_id, reason, state) do
    case FailureBoundary.run(fn -> dispatch_available_job(job_id, reason, state) end) do
      {:error, :analysis_store_unavailable} = error ->
        {error, Ownership.after_write(state, error)}

      result ->
        result
    end
  end

  defp dispatch_available_job(job_id, reason, state) do
    case Runners.running(job_id, state) do
      {:error, :workflow_runner_registry_unavailable} = error ->
        {error, state}

      {:ok, _pid} when is_tuple(reason) and elem(reason, 0) == :advance ->
        {{:error, :study_session_conflict}, state}

      {:ok, pid} ->
        {{:ok, pid}, Runners.observe(job_id, pid, state, reason)}

      :error ->
        case DispatchGuard.route(reason, Runners.publication_only?(state, job_id, reason)) do
          {:error, _} = error -> {error, state}
          :claim -> claim_and_dispatch_job(job_id, reason, state)
          :publish_only -> publish_existing(job_id, state)
        end
    end
  end

  defp publish_existing(job_id, state) do
    case WorkflowJobReader.recovery_snapshot(job_id, state.lease) do
      {:ok, job, runtime, recovery} ->
        dispatch_snapshot(job, runtime, recovery, :initial, :publish_only, state)

      {:error, _} = error ->
        {error, Ownership.after_write(state, error)}

      _missing ->
        {{:error, {:workflow_recovery_not_found, job_id}},
         WorkflowRecoveryScan.missing_completion_runtime(state, job_id, :completion_retry)}
    end
  end

  # The runner decision and its conditional write share the same job and runtime.
  # Decode large checkpoints after releasing the read transaction.
  defp dispatch_snapshot(job, runtime, recovery, reason, mode, state) do
    job_id = job.job_id

    case WorkflowCompletionCheckpoint.read(job, recovery) do
      {:ok, claim, result} ->
        case WorkflowJobRunner.start_finalizing(job_id, claim, result) do
          {:ok, pid} ->
            {{:ok, pid}, Runners.track(job_id, pid, state, :finalizing)}

          {:error, :workflow_runner_supervisor_unavailable} = error ->
            {error, WorkflowRecoveryTimers.schedule_completion_retry(state, job_id)}

          error ->
            {error, state}
        end

      :none when mode == :inspect_completion ->
        claim_and_dispatch_runtime(job, runtime, recovery, reason, state)

      :none ->
        block_publication(job, runtime, state)

      {:error, :workflow_completion_checkpoint_invalid} ->
        block_publication(job, runtime, state)
    end
  end

  defp block_publication(job, runtime, state) do
    reply = block_recovery(job, :workflow_completion_checkpoint_invalid, state.lease, runtime)
    {reply, WorkflowRecoveryScan.after_completion_block(state, job.job_id, reply)}
  end

  defp claim_and_dispatch_job(job_id, reason, state) do
    # Capture the job before reading its runtime, but preserve the conflict
    # response for duplicate requests even if the job has since completed.
    observed = WorkflowJobReader.open_job(job_id)

    with {:ok, runtime, recovery} <- WorkflowJobReader.fetch_runtime(job_id),
         :ok <- DispatchGuard.validate_request(recovery, reason),
         {:ok, job} <- observed do
      claim_and_dispatch_runtime(job, runtime, recovery, reason, state)
    else
      {:error, _} = error ->
        {error, Ownership.after_write(state, error)}

      :error ->
        {{:error, {:workflow_recovery_not_found, job_id}}, state}

      {:legacy_workflow, _runtime} ->
        {{:error, {:legacy_workflow_recovery_unavailable, job_id}}, state}
    end
  end

  defp claim_and_dispatch_runtime(job, runtime, recovery, reason, state, recheck? \\ true) do
    job_id = job.job_id

    with {:ok, claimed, claim, execution} <-
           DispatchGuard.claim_with_execution(
             job_id,
             recovery,
             state.session_id,
             reason,
             state.max_attempts
           ),
         :ok <- put_claim(job, runtime, claimed, state.lease) do
      envelope = Map.put(execution, "study_session", StudySession.execution(claimed))

      case WorkflowJobRunner.start_claimed(job_id, claim, envelope) do
        {:ok, pid} ->
          {{:ok, pid}, Runners.track(job_id, pid, state, :executing)}

        {:error, reason} ->
          message = "workflow runner start failed: #{format_reason(reason)}"
          failure_result = WorkflowRecoveryFailure.finish(job_id, claim, message, state.lease)

          {{:error, {:workflow_runner_start_failed, reason}},
           Ownership.after_write(state, failure_result)}
      end
    else
      {:error, {:stale_job_snapshot, ^job_id}} = error
      when recheck? and reason in [:runner_loss, :process_restart] ->
        # No claim was committed. Recheck admission once, keeping the original
        # runtime CAS so a new checkpoint can never be consumed by this retry.
        with {:ok, current} <- WorkflowJobReader.active_job(job_id),
             true <- DispatchGuard.note_only?(job, current) do
          claim_and_dispatch_runtime(current, runtime, recovery, reason, state, false)
        else
          _ -> {error, state}
        end

      {:error, refusal} = error ->
        if DispatchGuard.blocks_recovery?(refusal),
          do: {block_recovery(job, refusal, state.lease, runtime), state},
          else: {error, state}
    end
  end

  defp format_reason(reason) when is_atom(reason), do: Atom.to_string(reason)
  defp format_reason(reason), do: inspect(reason)

  defp session_id do
    "orch-session:" <> (:crypto.strong_rand_bytes(16) |> Base.url_encode64(padding: false))
  end
end
