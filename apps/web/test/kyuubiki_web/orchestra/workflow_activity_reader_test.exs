defmodule KyuubikiWeb.Orchestra.WorkflowActivityReaderTest do
  use ExUnit.Case, async: false

  alias KyuubikiWeb.AnalysisResultStore
  alias KyuubikiWeb.Orchestra.{WorkflowRecoveryCoordinator, WorkflowRecoveryEnvelope}
  alias KyuubikiWeb.Storage.WorkflowActivityReader
  alias KyuubikiWeb.TestSupport.WorkflowCommitFixture, as: Fixture

  setup do
    Fixture.setup_coordinator()
  end

  @dispatch %{"event" => "operator_dispatch", "node_id" => "beam~0"}

  defp check(fixture) do
    WorkflowRecoveryCoordinator.record_progress(fixture.id, fixture.claim, @dispatch)
  end

  test "a fresh read returns just the claim and immediately fences replacement owners" do
    f = Fixture.claimed_job()
    key = WorkflowRecoveryEnvelope.internal_key()
    runtime = put_in(f.runtime, ["artifacts", "mesh"], String.duplicate("sample", 100_000))
    assert :ok = AnalysisResultStore.put(f.id, runtime)
    assert {:ok, fence} = WorkflowActivityReader.read(f.id)
    assert fence === Map.put(f.claim, "state", "running")
    assert :ok = check(f)

    for {field, value} <- [
          {"state", "cancelled"},
          {"generation", 2},
          {"attempt", 2},
          {"owner_session_id", "other"},
          {"owner_session_id", f.claim["owner_session_id"] <> "\u0000other"},
          {"attempt", true},
          {"generation", 1.0},
          {"attempt", "1"},
          {"generation", nil}
        ] do
      changed = put_in(runtime, [key, field], value)
      assert :ok = AnalysisResultStore.put(f.id, changed)
      assert {:ok, projected} = WorkflowActivityReader.read(f.id)
      assert projected[field] === value
      refute WorkflowRecoveryEnvelope.fenced?(projected, f.claim)
      assert {:error, :stale_workflow_execution_claim} = check(f)
    end

    assert :ok = AnalysisResultStore.put(f.id, f.runtime)
    assert :ok = check(f)
    Fixture.unchanged(f)
  end

  test "missing, malformed and legacy records never count as a live claim" do
    f = Fixture.claimed_job()
    assert :error = WorkflowActivityReader.read(f.id <> "-missing")
    assert :ok = AnalysisResultStore.put(f.id, %{"_workflow_recovery" => []})
    assert :error = check(f)
    legacy = %{"workflow_id" => f.id, "previous" => "old"}
    assert :ok = AnalysisResultStore.put(f.id, legacy)
    assert {:legacy_workflow, ^legacy} = check(f)
  end
end
