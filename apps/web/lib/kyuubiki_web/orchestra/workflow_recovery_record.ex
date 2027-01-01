defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryRecord do
  @moduledoc """
  Recovery data and its identity checks. This module has no job store, dispatcher
  or checkpoint adapters. A decoded payload lives only inside its current operation.
  """

  alias KyuubikiWeb.Orchestra.{StudySession, WorkflowExecutionEnvelope, WorkflowReplayPolicy}
  alias KyuubikiWeb.Storage.DurableJson
  alias KyuubikiWeb.WorkflowTaskDigestPolicy

  @schema_version "kyuubiki.workflow-recovery/v1"
  @internal_key "_workflow_recovery"

  @spec internal_key() :: String.t()
  def internal_key, do: @internal_key

  # A blocked recovery is settled for dispatch but retains its diagnostic
  # envelope, unlike completion, failure and cancellation.
  defguard terminal?(state) when state in ["completed", "failed", "cancelled", "recovery_blocked"]

  def prepare(graph, envelope, encoding) do
    {retry_safety, checkpoint} = WorkflowReplayPolicy.for_graph(graph)
    now = timestamp()

    %{
      "schema_version" => @schema_version,
      "digest_algorithm" => "sha256",
      "envelope_sha256" => digest(envelope),
      "envelope" => envelope,
      "native_task_digest_encoding" => encoding,
      "workflow_id" => Map.get(graph, "id"),
      "retry_safety" => retry_safety,
      "checkpoint" => checkpoint,
      "checkpoint_digest" => WorkflowReplayPolicy.checkpoint_digest(checkpoint),
      "state" => "pending",
      "generation" => 0,
      "attempt" => 0,
      "owner_session_id" => nil,
      "created_at" => now,
      "updated_at" => now,
      "history" => [event("prepared", 0, 0, now, %{})]
    }
  end

  def execution(recovery), do: WorkflowExecutionEnvelope.unpack(Map.get(recovery, "envelope"))
  defdelegate execution_value(recovery, path), to: WorkflowExecutionEnvelope, as: :value

  @spec fenced?(map(), map()) :: boolean()
  def fenced?(
        %{
          "state" => "running",
          "generation" => generation,
          "attempt" => attempt,
          "owner_session_id" => owner
        },
        claim
      )
      when is_integer(generation) and generation > 0 and is_integer(attempt) and attempt > 0 and
             is_binary(owner) and owner != "" and is_map(claim) do
    Map.take(claim, ["generation", "attempt", "owner_session_id"]) ===
      %{"generation" => generation, "attempt" => attempt, "owner_session_id" => owner}
  end

  def fenced?(_recovery, _claim), do: false

  def verify_job(recovery, job_id) do
    with {:ok, execution} <- verified_execution(recovery) do
      if get_in(execution, ["orchestration_context", "job_id"]) == job_id,
        do: :ok,
        else: {:error, :stale_workflow_execution_claim}
    end
  end

  @spec verified_execution(map()) :: {:ok, map()} | {:error, term()}
  def verified_execution(recovery), do: verified_execution(recovery, nil)

  defp verified_execution(
         %{
           "schema_version" => @schema_version,
           "digest_algorithm" => "sha256",
           "envelope_sha256" => expected,
           "envelope" => %{} = envelope,
           "retry_safety" => retry_safety,
           "state" => state,
           "generation" => generation,
           "attempt" => attempt
         } = recovery,
         previous
       )
       when is_binary(expected) and
              retry_safety in [
                "idempotent",
                "checkpointed",
                "checkpoint_required"
              ] and is_binary(state) and is_integer(generation) and generation >= 0 and
              is_integer(attempt) and attempt >= 0 do
    with {:ok, execution} <- verified_payload(envelope, expected, previous),
         {:ok, encoding} <- WorkflowTaskDigestPolicy.resolve(execution["graph"]),
         :ok <- StudySession.verify(recovery, execution) do
      {expected_safety, expected_checkpoint} = WorkflowReplayPolicy.for_graph(execution["graph"])
      expected_digest = WorkflowReplayPolicy.checkpoint_digest(expected_checkpoint)

      cond do
        Map.get(recovery, "native_task_digest_encoding", WorkflowTaskDigestPolicy.legacy()) !=
            encoding ->
          {:error, :workflow_recovery_policy_mismatch}

        retry_safety != expected_safety or Map.get(recovery, "checkpoint") != expected_checkpoint ->
          {:error, :workflow_recovery_policy_mismatch}

        Map.get(recovery, "workflow_id") != get_in(execution, ["graph", "id"]) ->
          {:error, :workflow_recovery_identity_mismatch}

        Map.get(recovery, "checkpoint_digest") != expected_digest ->
          {:error, :workflow_recovery_checkpoint_mismatch}

        retry_safety == "checkpointed" and is_nil(expected_digest) ->
          {:error, :workflow_recovery_checkpoint_missing_or_invalid}

        true ->
          {:ok, execution}
      end
    end
  rescue
    _error in [Jason.EncodeError, Protocol.UndefinedError, ArgumentError] ->
      {:error, :invalid_workflow_recovery_record}
  end

  defp verified_execution(_recovery, _previous), do: {:error, :invalid_workflow_recovery_record}

  # Only the immutable payload can survive a pause. Recheck the record and session
  # on both sides of the transition, including the newly sealed receipts.
  @doc false
  @spec park(map(), String.t(), list()) :: {:ok, map()} | {:error, term()}
  def park(recovery, json, receipts) do
    with {:ok, execution} <- verified_execution(recovery),
         {:ok, saved} <- StudySession.pause(recovery, json, receipts),
         parked <- record_state(saved, "paused"),
         payload = {recovery["envelope"], recovery["envelope_sha256"], execution},
         {:ok, _} <- verified_execution(parked, payload) do
      {:ok, parked}
    end
  end

  defp verified_payload(envelope, expected, {envelope, expected, execution}),
    do: {:ok, execution}

  defp verified_payload(envelope, expected, _) do
    cond do
      not WorkflowReplayPolicy.valid_digest?(expected) ->
        {:error, :invalid_workflow_recovery_digest}

      digest(envelope) != expected ->
        {:error, :workflow_recovery_digest_mismatch}

      true ->
        WorkflowExecutionEnvelope.unpack(envelope)
    end
  end

  # This stamps metadata only. Envelope.transition/3 also prunes terminal payloads.
  @spec record_state(map(), String.t(), map()) :: map()
  def record_state(recovery, state, details \\ %{})
      when is_map(recovery) and is_binary(state) and is_map(details) do
    now = timestamp()

    recovery
    |> Map.put("state", state)
    |> Map.put("updated_at", now)
    |> append_event(
      event(
        state,
        Map.get(recovery, "generation", 0),
        Map.get(recovery, "attempt", 0),
        now,
        details
      )
    )
  end

  def claimed(recovery, owner, reason) do
    attempt = if reason == :advance, do: recovery["attempt"], else: recovery["attempt"] + 1
    generation = recovery["generation"] + 1
    now = timestamp()

    recovery
    |> Map.put("state", "running")
    |> Map.put("generation", generation)
    |> Map.put("attempt", attempt)
    |> Map.put("owner_session_id", owner)
    |> Map.put("updated_at", now)
    |> append_event(
      event("claimed", generation, attempt, now, %{
        "reason" => Atom.to_string(reason),
        "session_id" => owner
      })
    )
  end

  defp append_event(recovery, entry) do
    Map.update(recovery, "history", [entry], fn history ->
      (List.wrap(history) ++ [entry]) |> Enum.take(-16)
    end)
  end

  defp event(kind, generation, attempt, at, details) do
    %{
      "event" => kind,
      "generation" => generation,
      "attempt" => attempt,
      "at" => at
    }
    |> Map.merge(details)
  end

  defp digest(value) do
    value
    |> DurableJson.encode!()
    |> then(&:crypto.hash(:sha256, &1))
    |> Base.encode16(case: :lower)
  end

  defp timestamp, do: DateTime.utc_now(:second) |> DateTime.to_iso8601()
end
