defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelopeTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Orchestra.WorkflowRecoveryEnvelope
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryDispatchGuard, as: Guard

  test "execution fencing rejects incomplete identities and mismatched attempts" do
    valid = %{
      "state" => "running",
      "generation" => 1,
      "attempt" => 1,
      "owner_session_id" => "session"
    }

    claim = Map.drop(valid, ["state"])
    assert WorkflowRecoveryEnvelope.fenced?(valid, claim)
    refute WorkflowRecoveryEnvelope.fenced?(%{"state" => "running"}, %{})

    for key <- ["generation", "attempt", "owner_session_id"] do
      refute WorkflowRecoveryEnvelope.fenced?(Map.delete(valid, key), claim)
      refute WorkflowRecoveryEnvelope.fenced?(valid, Map.delete(claim, key))
    end

    for {key, value} <- [
          {"generation", 1.0},
          {"generation", 0},
          {"attempt", 2},
          {"attempt", 1.0},
          {"owner_session_id", ""}
        ] do
      refute WorkflowRecoveryEnvelope.fenced?(valid, Map.put(claim, key, value))
    end
  end

  test "digest-binds an idempotent workflow and fences stale generations" do
    assert {:ok, recovery} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), input_artifacts(), %{}, %{})

    assert recovery["retry_safety"] == "idempotent"
    assert :ok = WorkflowRecoveryEnvelope.verify(recovery)
    assert WorkflowRecoveryEnvelope.replayable?(recovery)

    assert {:ok, first, first_claim} =
             WorkflowRecoveryEnvelope.claim(recovery, "session-a", :initial)

    assert first["generation"] == 1
    assert first["attempt"] == 1
    assert WorkflowRecoveryEnvelope.fenced?(first, first_claim)

    assert {:ok, replayed, replay_claim} =
             WorkflowRecoveryEnvelope.claim(first, "session-b", :process_restart)

    assert replayed["generation"] == 2
    assert replayed["attempt"] == 2
    refute WorkflowRecoveryEnvelope.fenced?(replayed, first_claim)
    assert WorkflowRecoveryEnvelope.fenced?(replayed, replay_claim)
  end

  test "allows a side-effect workflow once but blocks blind replay" do
    graph =
      idempotent_graph()
      |> Map.put("recovery_policy", %{"retry_safety" => "checkpoint_required"})

    assert {:ok, recovery} = WorkflowRecoveryEnvelope.new(graph, input_artifacts(), %{}, %{})
    refute WorkflowRecoveryEnvelope.replayable?(recovery)

    assert {:ok, running, _claim} =
             WorkflowRecoveryEnvelope.claim(recovery, "session-a", :initial)

    assert {:error, {:workflow_replay_blocked, "checkpoint_required"}} =
             WorkflowRecoveryEnvelope.claim(running, "session-b", :process_restart)
  end

  test "ordinary dispatch returns the bound execution separately and rechecks each claim" do
    graph =
      put_in(idempotent_graph(), ["defaults"], %{
        "native_task_digest_encoding" => KyuubikiWeb.TaskDigestV2.encoding()
      })

    inputs = %{"input" => %{"value" => 1.0}}
    context = %{"job_id" => "parent"}
    assert {:ok, pending} = WorkflowRecoveryEnvelope.new(graph, inputs, context, %{})

    assert {:ok, running, claim, execution} =
             Guard.claim_with_execution("parent", pending, "owner", :initial, 3)

    assert execution["input_artifacts"] === inputs
    assert {:ok, ^execution} = WorkflowRecoveryEnvelope.execution(running)
    changed = ~w(state generation attempt owner_session_id updated_at history)
    assert Map.drop(running, changed) === Map.drop(pending, changed)
    assert claim == Map.take(running, ~w(generation attempt owner_session_id))
    assert {:ok, _, _} = Guard.claim("parent", running, "next", :runner_loss, 3)

    assert {:error, :workflow_recovery_identity_mismatch} =
             Guard.claim_with_execution("other", running, "next", :runner_loss, 3)

    damaged = put_in(running, ["envelope", "execution_json"], "{}")

    assert {:error, :workflow_recovery_digest_mismatch} =
             Guard.claim_with_execution("parent", damaged, "next", :runner_loss, 3)
  end

  test "only absent checkpoint buckets are optional during dispatch" do
    assert {:ok, pending} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), %{}, %{"job_id" => "parent"}, %{})

    for {key, reason} <- [
          {"solve_checkpoints", :workflow_solve_checkpoint_invalid},
          {"branch_checkpoints", :workflow_branch_checkpoint_invalid},
          {"native_result_checkpoints", :workflow_native_result_checkpoint_invalid}
        ],
        invalid <- [nil, false, %{}] do
      record = Map.put(pending, key, invalid)
      assert {:error, ^reason} = Guard.claim("parent", record, "owner", :initial, 3)
    end
  end

  test "accepts checkpointed replay only with a verified checkpoint" do
    checkpoint = %{
      "operator_task_batch_checkpoint_verification_contract" =>
        "kyuubiki.operator_task_batch_checkpoint_verification/v1",
      "status" => "verified",
      "checkpoint_digest" => String.duplicate("a", 64)
    }

    graph =
      idempotent_graph()
      |> Map.put("recovery_policy", %{
        "retry_safety" => "checkpointed",
        "checkpoint" => checkpoint
      })

    assert {:ok, recovery} = WorkflowRecoveryEnvelope.new(graph, input_artifacts(), %{}, %{})
    assert :ok = WorkflowRecoveryEnvelope.verify(recovery)
    assert WorkflowRecoveryEnvelope.replayable?(recovery)

    changed = Map.put(recovery, "checkpoint_digest", String.duplicate("b", 64))

    assert {:error, :workflow_recovery_checkpoint_mismatch} =
             WorkflowRecoveryEnvelope.verify(changed)

    for invalid <- [
          nil,
          %{checkpoint | "status" => "pending"},
          %{checkpoint | "checkpoint_digest" => "bad"}
        ] do
      graph = put_in(graph, ["recovery_policy", "checkpoint"], invalid)
      assert {:ok, record} = WorkflowRecoveryEnvelope.new(graph, input_artifacts(), %{}, %{})
      refute WorkflowRecoveryEnvelope.replayable?(record)

      assert {:error, :workflow_recovery_checkpoint_missing_or_invalid} =
               WorkflowRecoveryEnvelope.claim(record, "owner", :initial)

      assert {:error, :study_requires_replayable_workflow} =
               WorkflowRecoveryEnvelope.new(graph, %{}, %{"study_session" => %{}}, %{})
    end
  end

  test "rejects execution payload and recovery policy tampering" do
    assert {:ok, recovery} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), input_artifacts(), %{}, %{})

    payload_tamper = put_in(recovery, ["envelope", "input_artifacts", "input", "value"], 99)

    assert {:error, :workflow_recovery_digest_mismatch} =
             WorkflowRecoveryEnvelope.verify(payload_tamper)

    policy_tamper = Map.put(recovery, "retry_safety", "checkpoint_required")

    assert {:error, :workflow_recovery_policy_mismatch} =
             WorkflowRecoveryEnvelope.verify(policy_tamper)
  end

  test "normalizes JSON numbers before binding the durable envelope" do
    artifacts = %{
      "input" => %{
        "integral_float" => 1000.0,
        "fraction" => 0.01,
        "nested" => [2.0, 2.5]
      }
    }

    assert {:ok, recovery} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), artifacts, %{}, %{})

    normalized = recovery["envelope"]["input_artifacts"]["input"]
    assert normalized["integral_float"] === 1000
    assert normalized["fraction"] === 0.01
    assert normalized["nested"] === [2, 2.5]
    assert :ok = WorkflowRecoveryEnvelope.verify(recovery)
  end

  test "public results expose audit state but never the durable execution payload" do
    assert {:ok, recovery} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), input_artifacts(), %{}, %{})

    completed = WorkflowRecoveryEnvelope.transition(recovery, "completed")
    refute Map.has_key?(completed, "envelope")

    public =
      WorkflowRecoveryEnvelope.public_result(%{
        "value" => 7,
        WorkflowRecoveryEnvelope.internal_key() => completed
      })

    assert public["value"] == 7
    assert public["recovery"]["state"] == "completed"
    assert public["recovery"]["envelope_retained"] == false
    refute Map.has_key?(public, WorkflowRecoveryEnvelope.internal_key())
    refute Map.has_key?(public["recovery"], "envelope")
  end

  test "recovery digest survives JSON key normalization without conflating nil and empty" do
    artifacts = %{"input" => %{nil => 1, "" => 2, true => 3, 7 => 4}}
    assert {:ok, recovery} = WorkflowRecoveryEnvelope.new(idempotent_graph(), artifacts, %{}, %{})
    reloaded = recovery |> Jason.encode!() |> Jason.decode!()
    assert :ok = WorkflowRecoveryEnvelope.verify(reloaded)

    assert reloaded["envelope"]["input_artifacts"]["input"] == %{
             "nil" => 1,
             "" => 2,
             "true" => 3,
             "7" => 4
           }

    tampered = put_in(reloaded, ["envelope", "input_artifacts", "input", "nil"], 99)

    assert {:error, :workflow_recovery_digest_mismatch} =
             WorkflowRecoveryEnvelope.verify(tampered)
  end

  test "ambiguous JSON keys refuse preparation and replay without raising" do
    artifacts = %{"input" => %{nil => 1, "nil" => 2}}

    assert {:error, :invalid_workflow_recovery_envelope} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), artifacts, %{}, %{})

    assert {:ok, recovery} =
             WorkflowRecoveryEnvelope.new(idempotent_graph(), input_artifacts(), %{}, %{})

    ambiguous = put_in(recovery, ["envelope", "input_artifacts"], artifacts)

    assert {:error, :invalid_workflow_recovery_record} =
             WorkflowRecoveryEnvelope.verify(ambiguous)
  end

  defp idempotent_graph do
    %{
      "schema_version" => "kyuubiki.workflow-graph/v1",
      "id" => "workflow.recovery-envelope-test",
      "nodes" => [
        %{"id" => "input", "kind" => "input"},
        %{"id" => "solve", "kind" => "solve", "operator_id" => "solve.bar_1d"},
        %{"id" => "output", "kind" => "output"}
      ],
      "edges" => []
    }
  end

  defp input_artifacts, do: %{"input" => %{"value" => 1}}
end
