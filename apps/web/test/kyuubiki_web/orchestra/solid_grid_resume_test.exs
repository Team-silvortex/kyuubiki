defmodule KyuubikiWeb.Orchestra.SolidGridResumeTest do
  use ExUnit.Case, async: true
  alias KyuubikiWeb.Orchestra.{SolidGridResume, WorkflowRecoveryEnvelope, WorkflowSolveCheckpoint}

  @job %{job_id: "prior", project_id: "project", model_version_id: nil}
  @context %{"job_id" => "prior", "orch_id" => "lab"}
  @payload %{"load" => 1.0e-8}
  @build %{"executable_sha256" => String.duplicate("a", 64), "os" => "macos", "arch" => "aarch64"}
  defp receipt(i, build),
    do: %{
      "grid" => i,
      "_solver_provenance" => %{
        "operator_id" => "solve.solid_tetra_p2",
        "agent_build" => build
      }
    }

  defp grid_node(i),
    do: %{"id" => "solid_#{i}", "kind" => "solve", "operator_id" => "solve.solid_tetra_p2"}

  defp prefix(levels, output \\ &receipt(&1, @build)) do
    graph = %{
      "id" => "workflow.solid-refinement-p2-v1",
      "version" => "1.0.0",
      "nodes" => Enum.map([1, 2, 4], &grid_node/1)
    }

    {:ok, pending} = WorkflowRecoveryEnvelope.new(graph, %{}, @context, %{})
    {:ok, active, claim} = WorkflowRecoveryEnvelope.claim(pending, "owner", :initial)

    active =
      Enum.reduce(levels, active, fn i, acc ->
        req = WorkflowSolveCheckpoint.request(grid_node(i), @payload, @context)
        {:ok, saved, :retained} = WorkflowSolveCheckpoint.put(acc, req, output.(i), claim)
        saved
      end)

    SolidGridResume.retain(%{"state" => "failed"}, active, @job)
  end

  test "only contiguous completed grids are offered; a gap never becomes reusable" do
    for {saved, expected} <- [
          {[], []},
          {[2], []},
          {[1, 4], ["solid_1"]},
          {[1, 2], ["solid_1", "solid_2"]}
        ] do
      assert SolidGridResume.summary(prefix(saved)) == expected
    end
  end

  test "verify the old invocation before reuse, even for a fully retained second grid" do
    capsule = prefix([1, 2])["tet10_completed_grid_prefix"]
    ctx = Map.put(@context, "job_id", "next")
    no_dispatch = fn -> flunk("must not dispatch a retained grid") end
    resolve = SolidGridResume.resolver(capsule)
    assert {:ok, %{"grid" => 2}} = resolve.(grid_node(2), @payload, ctx, no_dispatch)

    assert {:ok, %{"grid" => 4}} =
             resolve.(grid_node(4), @payload, ctx, fn sent ->
               assert sent == Map.put(@payload, "_required_solver_build", @build)
               {:ok, receipt(4, @build)}
             end)

    for {input, context} <- [
          {%{"load" => 2.0e-8}, ctx},
          {@payload, Map.put(ctx, "orch_id", "other")}
        ] do
      assert {:error, :solid_grid_resume_invocation_mismatch} =
               resolve.(grid_node(2), input, context, no_dispatch)
    end

    corrupt = put_in(capsule, ["entries", "solid_2", "result_json"], "{}")

    assert {:error, :solid_grid_resume_invocation_mismatch} =
             SolidGridResume.solve(corrupt, grid_node(2), @payload, ctx, no_dispatch)
  end

  test "legacy, malformed and mixed producer identities cannot authorize a prefix" do
    for bad <- [
          nil,
          Map.put(@build, "executable_sha256", "unknown"),
          Map.put(@build, "arch", "x86_64")
        ] do
      ended = prefix([1, 2], fn i -> receipt(i, if(i == 1, do: @build, else: bad)) end)
      assert [] == SolidGridResume.summary(ended)
    end

    assert [] == SolidGridResume.summary(prefix([1], fn _ -> %{"grid" => 1} end))

    assert [] ==
             SolidGridResume.summary(%{
               "state" => "failed",
               "tet10_completed_grid_prefix" => %{"entries" => %{"solid_1" => %{}}}
             })
  end

  test "an Agent ignoring the dispatch pin cannot publish its result" do
    resolve = SolidGridResume.resolver(prefix([1])["tet10_completed_grid_prefix"])

    for output <- [
          %{"grid" => 2},
          receipt(2, Map.put(@build, "executable_sha256", String.duplicate("b", 64)))
        ] do
      assert {:error,
              {:classified_solve_failure, "solid_grid_resume_solver_build_mismatch",
               :solid_grid_resume_solver_build_mismatch}} =
               resolve.(grid_node(2), @payload, @context, fn _ -> {:ok, output} end)
    end
  end

  test "only an exact RPC code classifies the pinned solve, never text or transport errors" do
    resolve = SolidGridResume.resolver(prefix([1])["tet10_completed_grid_prefix"])
    code = "solid_grid_resume_solver_build_mismatch"
    run = fn error -> resolve.(grid_node(2), @payload, @context, fn _ -> {:error, error} end) end
    rpc = {:rpc_error, code, "unrelated human-readable wording"}
    assert {:error, {:classified_solve_failure, ^code, ^rpc}} = run.(rpc)

    for other <- [
          {:rpc_error, "solver_failed", code},
          {:all_agents_failed, [%{reason: code}]},
          :closed
        ] do
      assert {:error, ^other} = run.(other)
    end
  end

  test "public failure details are limited to the terminal failed state and diagnostic fields" do
    failure = %{"reason_code" => "some_code", "node_id" => "solve"}

    for state <- ~w(running pending completed cancelled recovery_blocked) do
      refute Map.has_key?(
               WorkflowRecoveryEnvelope.public_summary(%{"state" => state, "failure" => failure}),
               "failure"
             )
    end

    assert %{"failure" => ^failure} =
             WorkflowRecoveryEnvelope.public_summary(%{
               "state" => "failed",
               "failure" => Map.put(failure, "private", "ignored")
             })

    refute Map.has_key?(
             WorkflowRecoveryEnvelope.public_summary(%{"state" => "failed"}),
             "failure"
           )
  end
end
