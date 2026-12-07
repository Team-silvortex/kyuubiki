defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryCoordinator do
  @moduledoc """
  Owns durable workflow execution claims and recovers them after Orchestra restarts.

  All runtime writes pass through this process so a stale execution generation cannot
  overwrite a newer claim. The durable record remains in the configured result backend,
  so the same behavior is available with JSON, SQLite, and PostgreSQL storage.
  """

  use GenServer

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Jobs.Store
  alias KyuubikiWeb.Orchestra.LeaseStore
  alias KyuubikiWeb.Orchestra.WorkflowActivityStore
  alias KyuubikiWeb.Orchestra.WorkflowCompletionStore
  alias KyuubikiWeb.Orchestra.WorkflowAdmission
  alias KyuubikiWeb.Orchestra.WorkflowJobRunner
  alias KyuubikiWeb.Orchestra.WorkflowNodeProgress
  alias KyuubikiWeb.Orchestra.WorkflowNodeProgressStore
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard, as: DispatchGuard
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryOwnership, as: Ownership
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryFailure
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryRunners, as: Runners
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryScan
  alias KyuubikiWeb.Orchestra.WorkflowCancellationHandoff, as: CancellationHandoff

  alias KyuubikiWeb.Orchestra.{
    WorkflowCheckpointStore,
    WorkflowSolveCheckpoint,
    WorkflowBranchCheckpoint,
    WorkflowNativeResultCheckpoint,
    WorkflowNativeDispatchEvidence
  }

  alias KyuubikiWeb.Storage.FailureBoundary

  @active_job_statuses [:queued, :preprocessing, :partitioning, :solving, :postprocessing]
  @call_timeout 30_000

  def start_link(_opts) do
    GenServer.start_link(__MODULE__, :ok, name: __MODULE__)
  end

  @spec admit(map(), map(), map(), map(), map()) ::
          {:ok, KyuubikiWeb.Jobs.Job.t()} | {:error, term()}
  def admit(attrs, graph, inputs, context, options)
      when is_map(attrs) and is_map(graph) and is_map(inputs) and is_map(context) and
             is_map(options) do
    GenServer.call(__MODULE__, {:admit, attrs, graph, inputs, context, options}, @call_timeout)
  end

  @spec initialize(String.t(), map(), map(), map(), map()) :: :ok | {:error, term()}
  def initialize(job_id, graph, input_artifacts, orchestration_context, response_options)
      when is_binary(job_id) and is_map(graph) and is_map(input_artifacts) and
             is_map(orchestration_context) and is_map(response_options) do
    GenServer.call(
      __MODULE__,
      {:initialize, job_id, graph, input_artifacts, orchestration_context, response_options},
      @call_timeout
    )
  end

  @spec dispatch(String.t()) :: {:ok, pid()} | {:error, term()}
  def dispatch(job_id) when is_binary(job_id) do
    GenServer.call(__MODULE__, {:dispatch, job_id}, @call_timeout)
  end

  @spec record_progress(String.t(), map(), map()) :: :ok | {:error, term()}
  def record_progress(job_id, claim, progress)
      when is_binary(job_id) and is_map(claim) and is_map(progress) do
    GenServer.call(__MODULE__, {:record_progress, job_id, claim, progress}, @call_timeout)
  end

  @spec commit_result(String.t(), map(), map()) :: :ok | {:error, term()}
  def commit_result(job_id, claim, result)
      when is_binary(job_id) and is_map(claim) and is_map(result) do
    GenServer.call(__MODULE__, {:commit_result, job_id, claim, result}, @call_timeout)
  end

  def stage_result(job_id, claim, result)
      when is_binary(job_id) and is_map(claim) and is_map(result),
      do: GenServer.call(__MODULE__, {:stage_result, job_id, claim, result}, @call_timeout)

  @spec fail(String.t(), map(), String.t()) :: :ok | {:error, term()}
  def fail(job_id, claim, message)
      when is_binary(job_id) and is_map(claim) and is_binary(message) do
    GenServer.call(__MODULE__, {:fail, job_id, claim, message}, @call_timeout)
  end

  defdelegate fail_observed(job, message), to: WorkflowRecoveryFailure

  def fail_execution(
        job_id,
        claim,
        {:workflow_node_error, node, {:classified_solve_failure, code, cause}}
      )
      when is_binary(job_id) and is_map(claim) and is_binary(node) and is_binary(code) do
    message = inspect({:workflow_node_error, node, cause})
    failure = %{"reason_code" => code, "node_id" => node}

    GenServer.call(
      __MODULE__,
      {:fail, job_id, claim, {:execution_error, message, failure}},
      @call_timeout
    )
  end

  def fail_execution(job_id, claim, reason), do: fail(job_id, claim, inspect(reason))

  defdelegate expire(job_id, claim, message), to: WorkflowRecoveryFailure

  def block_native_recovery(job_id, claim, reason)
      when is_binary(job_id) and is_map(claim) do
    block_checkpoint(job_id, claim, :native_workflow_recovery_blocked, reason)
  end

  def block_solve_checkpoint(job_id, claim, reason)
      when is_binary(job_id) and is_map(claim) do
    block_checkpoint(job_id, claim, :workflow_solve_checkpoint_blocked, reason)
  end

  def block_branch_checkpoint(job_id, claim, reason)
      when is_binary(job_id) and is_map(claim) do
    block_checkpoint(job_id, claim, :workflow_branch_checkpoint_blocked, reason)
  end

  defp block_checkpoint(job_id, claim, tag, reason) do
    GenServer.call(__MODULE__, {:fail, job_id, claim, {tag, reason}}, @call_timeout)
  end

  def solve_checkpoint(job_id, claim, action)
      when is_binary(job_id) and is_map(claim) do
    GenServer.call(
      __MODULE__,
      {:checkpoint, WorkflowSolveCheckpoint, job_id, claim, action},
      @call_timeout
    )
  end

  def branch_checkpoint(job_id, claim, action)
      when is_binary(job_id) and is_map(claim) do
    GenServer.call(
      __MODULE__,
      {:checkpoint, WorkflowBranchCheckpoint, job_id, claim, action},
      @call_timeout
    )
  end

  def native_result_checkpoint(job_id, claim, action)
      when is_binary(job_id) and is_map(claim) do
    GenServer.call(
      __MODULE__,
      {:checkpoint, WorkflowNativeResultCheckpoint, job_id, claim, action},
      @call_timeout
    )
  end

  def native_dispatch_evidence(job_id, claim, action)
      when is_binary(job_id) and is_map(claim) do
    GenServer.call(
      __MODULE__,
      {:checkpoint, WorkflowNativeDispatchEvidence, job_id, claim, action},
      @call_timeout
    )
  end

  @spec cancel(String.t()) :: :ok | {:error, term()}
  def cancel(job_id) when is_binary(job_id) do
    GenServer.call(__MODULE__, {:cancel, job_id}, @call_timeout)
  end

  @spec delete(String.t()) :: {:ok, KyuubikiWeb.Jobs.Job.t()} | {:error, term()}
  def delete(job_id) when is_binary(job_id) do
    GenServer.call(__MODULE__, {:delete, job_id}, @call_timeout)
  end

  @spec edit_result(String.t(), :delete | {:replace, map()}) :: {:ok, map()} | {:error, term()}
  def edit_result(job_id, action) when is_binary(job_id) do
    GenServer.call(__MODULE__, {:edit_result, job_id, action}, @call_timeout)
  end

  @spec recover_now() :: map()
  def recover_now do
    GenServer.call(__MODULE__, :recover_now, @call_timeout)
  end

  @spec snapshot() :: map()
  def snapshot do
    GenServer.call(__MODULE__, :snapshot)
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
        do: touch_activity_if_owned(job_id, claim, node_id, state.lease, persist?),
        else: {:error, :orchestra_standby}

    next = if result == :ok and persist?, do: put_in(state, [:activity, job_id], now), else: state
    {:reply, result, Ownership.after_write(next, result)}
  end

  def handle_call({:record_progress, job_id, claim, progress}, _from, state) do
    if Ownership.owner?(state) and
         WorkflowNodeProgress.persist?(progress, Map.get(state.progress, job_id)) do
      result = record_progress_if_owned(job_id, claim, progress, state.lease)

      next_state =
        if result == :ok,
          do: WorkflowNodeProgress.remember(state, job_id, progress),
          else: state

      {:reply, result, Ownership.after_write(next_state, result)}
    else
      # Throttling persistence must not throttle execution fencing.
      result =
        if Ownership.owner?(state),
          do: touch_activity_if_owned(job_id, claim, nil, state.lease, false),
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
      reply = fail_if_owned(job_id, claim, message, state.lease)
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

  def handle_info({:recover_job, job_id, reason}, state) do
    if Ownership.owner?(state) do
      {_outcome, next_state} = recover_job(job_id, reason, state)
      {:noreply, next_state}
    else
      {:noreply, state}
    end
  end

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
        {:skipped, WorkflowRecoveryScan.defer_registry(state, job_id, reason)}

      {:ok, pid} ->
        {:skipped, Runners.track(job_id, pid, state)}

      :error ->
        case fetch_runtime(job_id) do
          {:ok, runtime, %{"state" => terminal}}
          when terminal in ["completed", "failed", "cancelled", "recovery_blocked"] ->
            result =
              Ownership.guarded_write(state, fn ->
                WorkflowRecoveryScan.reconcile_terminal(job_id, runtime)
              end)

            outcome =
              if result == :ok,
                do: :skipped,
                else: {:unreconciled, "workflow_terminal_reconciliation_incomplete"}

            {outcome, Ownership.after_write(state, result)}

          {:ok, _runtime, _recovery} ->
            case dispatch_job(job_id, reason, state) do
              {{:ok, _pid}, updated} ->
                {:recovered, updated}

              {{:error, {:workflow_replay_blocked, _}}, updated} ->
                {:blocked, updated}

              {{:error, {:workflow_recovery_blocked, _}}, updated} ->
                {:blocked, updated}

              {{:error, lease_error} = error, updated}
              when lease_error in [:orchestra_lease_lost, :orchestra_lease_store_unavailable] ->
                {:skipped, Ownership.after_write(updated, error)}

              {{:error, {:workflow_job_terminal, _status}}, updated} ->
                {:skipped, updated}

              {{:error, _reason}, updated} ->
                {{:unreconciled, "workflow_recovery_dispatch_incomplete"}, updated}
            end

          {:legacy_workflow, runtime} ->
            result =
              Ownership.guarded_write(state, fn ->
                WorkflowRecoveryScan.block_legacy(job_id, runtime)
              end)

            outcome =
              case result do
                {:ok, _job} -> :blocked
                :already_terminal -> :skipped
                _ -> {:unreconciled, "workflow_legacy_reconciliation_incomplete"}
              end

            {outcome, Ownership.after_write(state, result)}

          :error ->
            {:skipped, WorkflowRecoveryScan.missing_completion_runtime(state, job_id, reason)}
        end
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
    # Once finalization is known, neither manual dispatch nor a retry grants replay authority.
    publication_only? =
      reason == :completion_retry or Map.has_key?(state.completion_retries, job_id) or
        Runners.finalizing?(state, job_id)

    case Runners.running(job_id, state) do
      {:error, :workflow_runner_registry_unavailable} = error ->
        next =
          if reason == :initial,
            do: state,
            else: WorkflowRecoveryScan.defer_registry(state, job_id, reason)

        {error, next}

      {:ok, pid} ->
        {{:ok, pid}, Runners.track(job_id, pid, state)}

      :error when reason == :initial and not publication_only? ->
        claim_and_dispatch_job(job_id, reason, state)

      :error ->
        case WorkflowCompletionStore.pending(job_id, state.lease, publication_only?) do
          {:ok, claim, result} ->
            case WorkflowJobRunner.start_finalizing(job_id, claim, result) do
              {:ok, pid} ->
                {{:ok, pid}, Runners.track(job_id, pid, state, :finalizing)}

              {:error, :workflow_runner_supervisor_unavailable} = error ->
                {error, WorkflowRecoveryScan.schedule_completion_retry(state, job_id)}

              error ->
                {error, state}
            end

          {:block, job, runtime} ->
            reply = WorkflowCompletionStore.block_pending(job, runtime, state.lease)
            {reply, WorkflowRecoveryScan.after_completion_block(state, job_id, reply)}

          :none ->
            claim_and_dispatch_job(job_id, reason, state)

          {:error, {:workflow_recovery_not_found, _}} when not publication_only? ->
            claim_and_dispatch_job(job_id, reason, state)

          {:error, {:workflow_recovery_not_found, _}} = error ->
            {error,
             WorkflowRecoveryScan.missing_completion_runtime(state, job_id, :completion_retry)}

          error ->
            {error, Ownership.after_write(state, error)}
        end
    end
  end

  defp claim_and_dispatch_job(job_id, reason, state) do
    case fetch_runtime(job_id) do
      {:ok, runtime, recovery} ->
        claim_and_dispatch_runtime(job_id, runtime, recovery, reason, state)

      :error ->
        {{:error, {:workflow_recovery_not_found, job_id}}, state}

      {:legacy_workflow, _runtime} ->
        {{:error, {:legacy_workflow_recovery_unavailable, job_id}}, state}
    end
  end

  defp claim_and_dispatch_runtime(job_id, runtime, recovery, reason, state) do
    with {:ok, claimed, claim} <-
           DispatchGuard.claim(job_id, recovery, state.session_id, reason, state.max_attempts),
         {:ok, envelope} <- WorkflowRecoveryEnvelope.execution(claimed),
         :ok <- put_runtime_recovery(job_id, runtime, claimed, state.lease) do
      case WorkflowJobRunner.start_claimed(job_id, claim, envelope) do
        {:ok, pid} ->
          {{:ok, pid}, Runners.track(job_id, pid, state, :executing)}

        {:error, reason} ->
          message = "workflow runner start failed: #{format_reason(reason)}"
          failure_result = fail_if_owned(job_id, claim, message, state.lease)

          {{:error, {:workflow_runner_start_failed, reason}},
           Ownership.after_write(state, failure_result)}
      end
    else
      {:error, {:workflow_replay_blocked, _safety} = reason} ->
        {block_recovery(job_id, reason, state.lease, runtime), state}

      {:error, :workflow_recovery_attempts_exhausted = reason} ->
        {block_recovery(job_id, reason, state.lease, runtime), state}

      {:error, {:workflow_dispatch_journal_unavailable, _error} = reason} ->
        {block_recovery(job_id, reason, state.lease, runtime), state}

      {:error, integrity_reason}
      when integrity_reason in [
             :invalid_workflow_recovery_digest,
             :workflow_recovery_digest_mismatch,
             :invalid_workflow_execution_envelope,
             :workflow_recovery_policy_mismatch,
             :workflow_recovery_identity_mismatch,
             :workflow_recovery_checkpoint_mismatch,
             :workflow_recovery_checkpoint_missing_or_invalid,
             :workflow_solve_checkpoint_invalid,
             :workflow_branch_checkpoint_invalid,
             :workflow_native_result_checkpoint_invalid,
             :workflow_native_dispatch_evidence_invalid,
             :invalid_workflow_recovery_record,
             :workflow_dispatch_outcome_unconfirmed
           ] ->
        {block_recovery(job_id, integrity_reason, state.lease, runtime), state}

      {:error, _reason} = error ->
        {error, state}
    end
  end

  defp touch_activity_if_owned(job_id, claim, node_id, lease, persist?),
    do: WorkflowActivityStore.touch(job_id, claim, node_id, lease, persist?)

  defp record_progress_if_owned(job_id, claim, update, lease),
    do: WorkflowNodeProgressStore.record(job_id, claim, update, lease)

  defp fail_if_owned(job_id, claim, message, lease),
    do: WorkflowRecoveryFailure.finish(job_id, claim, message, lease)

  defp cancel_recovery(job_id) do
    case active_job(job_id) do
      {:ok, job} ->
        attrs = %{
          stage: "cancelled",
          progress: job.progress,
          message: "job cancelled by operator"
        }

        case fetch_runtime(job_id) do
          {:ok, runtime, recovery} ->
            cancelled = WorkflowRecoveryEnvelope.transition(recovery, "cancelled")
            update_recovery(job, runtime, cancelled, attrs)

          _ ->
            Store.apply_progress_if_current(Map.put(attrs, :job_id, job_id), job)
            |> progress_reply()
        end

      {:error, {:workflow_job_terminal, _status}} ->
        :ok

      error ->
        error
    end
  end

  defp block_recovery(job_id, reason, lease, runtime) do
    recovery = runtime[WorkflowRecoveryEnvelope.internal_key()]

    blocked =
      WorkflowRecoveryEnvelope.transition(recovery, "recovery_blocked", %{
        "reason" => format_reason(reason),
        "next_action" => DispatchGuard.next_action(reason)
      })

    # A refusal belongs to the checked snapshot, never a replacement read after validation.
    LeaseStore.with_lease(lease, fn ->
      with {:ok, job} <- active_job(job_id),
           :ok <-
             update_recovery(job, runtime, blocked, %{
               stage: "failed",
               progress: 1.0,
               message: "workflow recovery blocked: #{format_reason(reason)}"
             }) do
        {:error, normalize_block_reason(reason)}
      end
    end)
  end

  defp fetch_runtime(job_id) do
    case AnalysisResultStore.get(job_id) do
      {:ok, runtime} when is_map(runtime) ->
        case Map.get(runtime, WorkflowRecoveryEnvelope.internal_key()) do
          recovery when is_map(recovery) ->
            {:ok, runtime, recovery}

          _ ->
            if is_binary(Map.get(runtime, "workflow_id")),
              do: {:legacy_workflow, runtime},
              else: :error
        end

      _ ->
        :error
    end
  end

  defp put_runtime_recovery(job_id, runtime, recovery, lease) do
    LeaseStore.with_lease(lease, fn ->
      with {:ok, job} <- active_job(job_id), do: update_recovery(job, runtime, recovery)
    end)
  end

  defp update_recovery(job, runtime, recovery, changes \\ %{}) do
    attrs = Map.merge(%{job_id: job.job_id, stage: job.status, progress: job.progress}, changes)
    replacement = Map.put(runtime, WorkflowRecoveryEnvelope.internal_key(), recovery)
    Store.apply_progress_with_result(attrs, job, runtime, replacement) |> progress_reply()
  end

  defp progress_reply({:ok, _job}), do: :ok
  defp progress_reply(error), do: error

  defp active_job(job_id) do
    case Store.get(job_id) do
      {:ok, %{status: status} = job} when status in @active_job_statuses -> {:ok, job}
      {:ok, job} -> {:error, {:workflow_job_terminal, job.status}}
      :error -> {:error, {:job_not_found, job_id}}
    end
  end

  defp normalize_block_reason({:workflow_replay_blocked, safety}),
    do: {:workflow_replay_blocked, safety}

  defp normalize_block_reason(reason), do: {:workflow_recovery_blocked, reason}
  defp format_reason(reason) when is_atom(reason), do: Atom.to_string(reason)
  defp format_reason(reason), do: inspect(reason)

  defp session_id do
    "orch-session:" <> (:crypto.strong_rand_bytes(16) |> Base.url_encode64(padding: false))
  end
end
