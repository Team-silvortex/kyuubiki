defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope do
  @moduledoc """
  Durable, digest-bound execution context used to recover asynchronous workflows.

  Recovery is deliberately conservative: the first dispatch is always allowed, while a
  replay after Orchestra process loss requires an idempotent graph or a verified checkpoint.
  The coordinator additionally fences retained ambiguous Agent dispatches; this envelope
  alone cannot authorize redispatch after loss.
  """

  alias KyuubikiWeb.Orchestra.WorkflowRecoveryRecord
  alias KyuubikiWeb.Orchestra.StudySession
  alias KyuubikiWeb.Orchestra.WorkflowSolveCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowBranchCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowNativeDispatchEvidence
  alias KyuubikiWeb.Orchestra.WorkflowNativeResultCheckpoint
  alias KyuubikiWeb.Orchestra.WorkflowExecutionEnvelope
  alias KyuubikiWeb.Orchestra.WorkflowReplayPolicy
  alias KyuubikiWeb.WorkflowTaskDigestPolicy

  @active_states ["pending", "running"]
  @terminal_states ["completed", "failed", "cancelled"]

  @spec internal_key() :: String.t()
  defdelegate internal_key(), to: WorkflowRecoveryRecord

  @spec new(map(), map(), map(), map()) :: {:ok, map()} | {:error, term()}
  def new(graph, input_artifacts, orchestration_context, response_options)
      when is_map(graph) and is_map(input_artifacts) and is_map(orchestration_context) and
             is_map(response_options) do
    with {:ok, envelope, encoding} <-
           WorkflowExecutionEnvelope.pack(
             graph,
             input_artifacts,
             orchestration_context,
             response_options
           ) do
      recovery =
        graph
        |> WorkflowRecoveryRecord.prepare(envelope, encoding)
        |> WorkflowNativeDispatchEvidence.initialize(orchestration_context)

      StudySession.initialize(recovery, orchestration_context)
    end
  rescue
    _error in [Jason.EncodeError, Protocol.UndefinedError, ArgumentError] ->
      {:error, :invalid_workflow_recovery_envelope}
  end

  def new(_graph, _input_artifacts, _orchestration_context, _response_options),
    do: {:error, :invalid_workflow_recovery_envelope}

  @spec verify(map()) :: :ok | {:error, term()}
  def verify(recovery) do
    with {:ok, _execution} <- WorkflowRecoveryRecord.verified_execution(recovery), do: :ok
  end

  defdelegate execution(recovery), to: WorkflowRecoveryRecord
  defdelegate execution_value(recovery, path), to: WorkflowRecoveryRecord

  @spec claim(map(), String.t(), atom() | {:advance, map()}) ::
          {:ok, map(), map()} | {:error, term()}
  def claim(recovery, session_id, reason) do
    with {:ok, claimed, claim, _execution} <- claim_with_execution(recovery, session_id, reason),
         do: {:ok, claimed, claim}
  end

  @doc false
  @spec claim_with_execution(map(), String.t(), atom() | {:advance, map()}) ::
          {:ok, map(), map(), map()} | {:error, term()}
  def claim_with_execution(recovery, session_id, reason)
      when is_map(recovery) and is_binary(session_id) and byte_size(session_id) > 0 and
             (reason in [:initial, :process_restart, :runner_loss] or
                (is_tuple(reason) and tuple_size(reason) == 2 and elem(reason, 0) == :advance)) do
    with {:ok, execution} <- WorkflowRecoveryRecord.verified_execution(recovery),
         {:ok, recovery, reason} <- prepare_claim(recovery, reason),
         :ok <- replay_allowed(recovery, reason) do
      claimed = WorkflowRecoveryRecord.claimed(recovery, session_id, reason)
      claim = Map.take(claimed, ~w(generation owner_session_id attempt))

      {:ok, claimed, claim, execution}
    end
  end

  @spec fenced?(map(), map()) :: boolean()
  defdelegate fenced?(recovery, claim), to: WorkflowRecoveryRecord

  @spec replayable?(map()) :: boolean()
  defdelegate replayable?(recovery), to: WorkflowReplayPolicy

  @spec transition(map(), String.t(), map()) :: map()
  def transition(recovery, state, details \\ %{})
      when is_map(recovery) and is_binary(state) and is_map(details) do
    recovery
    |> WorkflowRecoveryRecord.record_state(state, details)
    |> maybe_prune_terminal_envelope(state)
  end

  @spec public_result(map()) :: map()
  def public_result(result) when is_map(result) do
    case Map.pop(result, internal_key()) do
      {recovery, public} when is_map(recovery) ->
        Map.put(public, "recovery", public_summary(recovery))

      {_missing, public} ->
        public
    end
  end

  @spec public_summary(map()) :: map()
  def public_summary(recovery) when is_map(recovery) do
    %{
      "schema_version" => Map.get(recovery, "schema_version"),
      "workflow_id" => Map.get(recovery, "workflow_id"),
      "state" => Map.get(recovery, "state"),
      "retry_safety" => Map.get(recovery, "retry_safety"),
      "checkpoint_digest" => Map.get(recovery, "checkpoint_digest"),
      "generation" => Map.get(recovery, "generation", 0),
      "attempt" => Map.get(recovery, "attempt", 0),
      "envelope_sha256" => Map.get(recovery, "envelope_sha256"),
      "envelope_retained" => is_map(Map.get(recovery, "envelope")),
      "native_task_digest_encoding" =>
        Map.get(recovery, "native_task_digest_encoding", WorkflowTaskDigestPolicy.legacy()),
      "solve_checkpoint_policy" => WorkflowSolveCheckpoint.policy(),
      "solve_checkpoint_count" => checkpoint_count(recovery, WorkflowSolveCheckpoint.key()),
      "branch_checkpoint_policy" => WorkflowBranchCheckpoint.policy(),
      "branch_checkpoint_count" => checkpoint_count(recovery, WorkflowBranchCheckpoint.key()),
      "native_dispatch_evidence_policy" => WorkflowNativeDispatchEvidence.policy(),
      "native_result_checkpoint_policy" => WorkflowNativeResultCheckpoint.policy(),
      "native_result_checkpoint_count" =>
        checkpoint_count(recovery, WorkflowNativeResultCheckpoint.key()),
      "native_dispatch_evidence_count" =>
        checkpoint_count(recovery, WorkflowNativeDispatchEvidence.key()),
      "cancellation" => KyuubikiWeb.Orchestra.WorkflowCancellationIntent.summary(recovery),
      "completion_checkpoint_policy" =>
        KyuubikiWeb.Orchestra.WorkflowCompletionCheckpoint.policy(),
      "completion_checkpoint_retained" =>
        Map.has_key?(recovery, KyuubikiWeb.Orchestra.WorkflowCompletionCheckpoint.key()),
      "updated_at" => Map.get(recovery, "updated_at"),
      "history" => public_history(Map.get(recovery, "history", []))
    }
    |> Map.merge(KyuubikiWeb.Orchestra.WorkflowResume.public_metadata(recovery))
    |> Map.merge(public_failure(recovery))
  end

  defp public_failure(%{
         "state" => "failed",
         "failure" => %{"reason_code" => code, "node_id" => node}
       })
       when is_binary(code) and is_binary(node),
       do: %{"failure" => %{"reason_code" => code, "node_id" => node}}

  defp public_failure(_), do: %{}

  defp prepare_claim(recovery, {:advance, params}) do
    with {:ok, advanced} <- StudySession.advance(recovery, params), do: {:ok, advanced, :advance}
  end

  defp prepare_claim(%{"state" => state} = recovery, reason) when state in @active_states,
    do: {:ok, recovery, reason}

  defp prepare_claim(%{"state" => state}, _), do: {:error, {:workflow_recovery_not_active, state}}
  defp prepare_claim(_, _), do: {:error, :invalid_workflow_recovery_state}

  defp replay_allowed(_recovery, :initial), do: :ok

  defp replay_allowed(recovery, _reason) do
    if replayable?(recovery),
      do: :ok,
      else: {:error, {:workflow_replay_blocked, Map.get(recovery, "retry_safety")}}
  end

  defp maybe_prune_terminal_envelope(recovery, state) when state in @terminal_states,
    do:
      Map.drop(StudySession.prune(recovery), [
        "envelope",
        KyuubikiWeb.Orchestra.WorkflowCompletionCheckpoint.key(),
        WorkflowSolveCheckpoint.key(),
        WorkflowBranchCheckpoint.key(),
        WorkflowNativeResultCheckpoint.key(),
        WorkflowNativeDispatchEvidence.key()
      ])

  defp maybe_prune_terminal_envelope(recovery, _state), do: recovery

  defp checkpoint_count(recovery, key) do
    case Map.get(recovery, key) do
      %{"entries" => entries} when is_map(entries) -> map_size(entries)
      _ -> 0
    end
  end

  defp public_history(history) when is_list(history) do
    Enum.flat_map(history, fn
      entry when is_map(entry) -> [Map.drop(entry, ["session_id"])]
      _entry -> []
    end)
  end

  defp public_history(_history), do: []
end
