defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard do
  @moduledoc "Checks replay admission without promoting observations into execution authority."

  alias KyuubikiWeb.Orchestra.OperatorDispatchJournal, as: Journal
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope, as: Envelope
  alias KyuubikiWeb.Orchestra.WorkflowSolveCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowBranchCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowNativeResultCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowNativeDispatchEvidence, as: Evidence
  alias KyuubikiWeb.WorkflowNativeOperatorSpec, as: Native

  @checkpoints [
    {WorkflowSolveCheckpoint, :workflow_solve_checkpoint_invalid},
    {WorkflowBranchCheckpoint, :workflow_branch_checkpoint_invalid},
    {WorkflowNativeResultCheckpoint, :workflow_native_result_checkpoint_invalid}
  ]

  # Advancing a paused study and publishing an existing result never grant
  # the same authority as replaying a lost execution.
  def route({:advance, _}, true), do: {:error, :study_session_conflict}
  def route(_reason, true), do: :publish_only
  def route({:advance, _}, false), do: :claim
  def route(:initial, false), do: :claim
  def route(_recovery, false), do: :inspect_completion

  # Compare every field, including identity, progress and any future job fields.
  # A timestamp bump alone is not proof that only a note changed.
  def note_only?(observed, current) do
    observed.message != current.message and
      %{observed | message: current.message, updated_at: current.updated_at} === current
  end

  def blocks_recovery?({:workflow_replay_blocked, _}), do: true
  def blocks_recovery?({:workflow_dispatch_journal_unavailable, _}), do: true

  def blocks_recovery?(reason) do
    reason in [
      :workflow_recovery_attempts_exhausted,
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
      :invalid_study_checkpoint,
      :invalid_workflow_recovery_record,
      :workflow_dispatch_outcome_unconfirmed
    ]
  end

  def claim(job_id, recovery, session, reason, max_attempts, journal \\ Journal) do
    with {:ok, claimed, claim, _execution} <-
           claim_with_execution(job_id, recovery, session, reason, max_attempts, journal),
         do: {:ok, claimed, claim}
  end

  @doc false
  def claim_with_execution(job_id, recovery, session, reason, max_attempts),
    do: claim_with_execution(job_id, recovery, session, reason, max_attempts, Journal)

  defp claim_with_execution(job_id, recovery, session, reason, max_attempts, journal) do
    with :ok <- validate_request(recovery, reason),
         :ok <- attempt_available(recovery, max_attempts, reason),
         {:ok, claimed, claim, execution} <-
           Envelope.claim_with_execution(recovery, session, reason),
         :ok <- verify_checkpoints(claimed, job_id),
         :ok <- verify_native_dispatch(job_id, claimed, journal, execution) do
      {:ok, claimed, claim, execution}
    end
  end

  # The claim already unpacked the execution. Only absent buckets are optional;
  # even an explicit nil must reach the original checkpoint verifier.
  defp verify_checkpoints(recovery, job_id) do
    Enum.reduce_while(@checkpoints, :ok, fn {checkpoint, invalid}, :ok ->
      if Map.has_key?(recovery, checkpoint.key()) and checkpoint.verify(recovery, job_id) != :ok,
        do: {:halt, {:error, invalid}},
        else: {:cont, :ok}
    end)
  end

  def next_action(:workflow_dispatch_outcome_unconfirmed),
    do: "inspect_original_dispatch_before_explicit_resubmit"

  def next_action({:workflow_dispatch_journal_unavailable, _reason}),
    do: "restore_dispatch_journal_before_recovery"

  def next_action(:workflow_solve_checkpoint_invalid),
    do: "inspect_solve_checkpoint_before_explicit_resubmit"

  def next_action(:workflow_branch_checkpoint_invalid),
    do: "inspect_branch_checkpoint_before_explicit_resubmit"

  def next_action(:workflow_native_dispatch_evidence_invalid),
    do: "inspect_native_dispatch_evidence_before_explicit_resubmit"

  def next_action(:workflow_native_result_checkpoint_invalid),
    do: "inspect_native_result_checkpoint_before_explicit_resubmit"

  def next_action(:workflow_completion_checkpoint_invalid),
    do: "inspect_completion_checkpoint_without_reexecuting_workflow"

  def next_action(:invalid_study_checkpoint),
    do: "inspect_study_session_without_reexecuting_workflow"

  def next_action(_reason), do: "supply_verified_checkpoint_or_resubmit"

  # Also used before ordinary failure cleanup; it does not claim or replay work.
  def verify_native_dispatch(job_id, recovery, journal \\ Journal) do
    with {:ok, execution} <- Envelope.execution(recovery),
         do: verify_native_dispatch(job_id, recovery, journal, execution)
  end

  defp verify_native_dispatch(job_id, recovery, journal, execution) do
    context = execution["orchestration_context"]

    if context["job_id"] == job_id do
      with {:ok, tasks} <- native_tasks(execution["graph"], context) do
        check_journal(job_id, tasks, recovery, journal)
      end
    else
      {:error, :workflow_recovery_identity_mismatch}
    end
  end

  defp native_tasks(graph, context) do
    nodes = Map.get(graph, "nodes", [])

    if is_list(nodes) and Enum.all?(nodes, &is_map/1) do
      native = Enum.filter(nodes, &Native.supports?(&1["kind"], &1["operator_id"]))

      if Enum.all?(native, &(is_binary(&1["id"]) and byte_size(&1["id"]) > 0)),
        do: {:ok, Enum.map(native, &Native.task_id(context, &1, &1["operator_id"]))},
        else: {:error, :invalid_workflow_execution_envelope}
    else
      {:error, :invalid_workflow_execution_envelope}
    end
  end

  defp check_journal(_job_id, [], _recovery, _journal), do: :ok

  defp check_journal(job_id, tasks, recovery, journal) do
    if Evidence.verify(recovery, job_id) == :ok do
      check_expected(job_id, tasks, Evidence.expected(recovery), journal)
    else
      {:error, :workflow_native_dispatch_evidence_invalid}
    end
  end

  defp check_expected(job_id, tasks, expected, journal) do
    case Journal.workflow_replay_fence(job_id, tasks, expected, journal) do
      :ok -> :ok
      {:error, :workflow_dispatch_outcome_unconfirmed} = blocked -> blocked
      {:error, reason} -> {:error, {:workflow_dispatch_journal_unavailable, reason}}
    end
  end

  def validate_request(%{"state" => "pending", "generation" => 0, "attempt" => 0}, :initial),
    do: :ok

  def validate_request(_recovery, :initial), do: {:error, :workflow_already_dispatched}
  def validate_request(%{"state" => "paused", "study_session" => %{}}, {:advance, _}), do: :ok
  def validate_request(_recovery, {:advance, _}), do: {:error, :study_session_conflict}
  def validate_request(%{"state" => "paused"}, _), do: {:error, :study_session_conflict}
  def validate_request(_recovery, _reason), do: :ok

  defp attempt_available(%{"attempt" => attempt}, max_attempts, {:advance, _})
       when is_integer(attempt) and attempt > 0 and attempt <= max_attempts,
       do: :ok

  defp attempt_available(%{"attempt" => attempt}, max_attempts, _reason)
       when is_integer(attempt) and attempt < max_attempts,
       do: :ok

  defp attempt_available(_recovery, _max_attempts, _reason),
    do: {:error, :workflow_recovery_attempts_exhausted}
end
