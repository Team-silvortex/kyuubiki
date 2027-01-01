defmodule KyuubikiWeb.Orchestra.WorkflowDependencyBoundariesTest do
  use ExUnit.Case, async: true

  alias KyuubikiWeb.Orchestra.{OperatorTaskIR, StudySession, WorkflowExecutionEnvelope}
  alias KyuubikiWeb.{WorkflowNativeOperatorRuntime, WorkflowOperatorCatalog}

  test "listing operators and reading session data never pull in the native executor" do
    for entry <- [
          WorkflowOperatorCatalog,
          KyuubikiWeb.Orchestra.OperatorExecutionProgram,
          KyuubikiWeb.Orchestra.OperatorTaskExecutionSummary,
          OperatorTaskIR,
          WorkflowExecutionEnvelope,
          StudySession
        ] do
      dependencies = imports([entry], MapSet.new())
      refute WorkflowNativeOperatorRuntime in dependencies, inspect(entry)
      refute KyuubikiWeb.WorkflowOperatorRuntime in dependencies, inspect(entry)
      refute KyuubikiWeb.Orchestra.OperatorTaskExecutor in dependencies, inspect(entry)
      refute KyuubikiWeb.Playground.AgentClient in dependencies, inspect(entry)
    end
  end

  test "planning, scheduling and checking a handoff never require the live executor" do
    alias KyuubikiWeb.{WorkflowGraphCheckpoint, WorkflowGraphPreflight, WorkflowGraphScheduler}

    for entry <- [WorkflowGraphPreflight, WorkflowGraphScheduler, WorkflowGraphCheckpoint] do
      dependencies = imports([entry], MapSet.new())

      for live <- [
            KyuubikiWeb.WorkflowGraphRunner,
            KyuubikiWeb.WorkflowSolveBatch,
            KyuubikiWeb.WorkflowOperatorRuntime,
            WorkflowNativeOperatorRuntime,
            KyuubikiWeb.Orchestra.Engine,
            KyuubikiWeb.Jobs.Store,
            KyuubikiWeb.Playground.AgentClient
          ] do
        refute live in dependencies, "#{inspect(entry)} imports #{inspect(live)}"
      end
    end

    refute WorkflowGraphCheckpoint in imports([WorkflowGraphScheduler], MapSet.new())
  end

  test "job phases and progress validation do not pull in scheduling, storage or Agent transport" do
    alias KyuubikiWeb.{Jobs, Orchestra}

    refute Jobs.Job in imports([Jobs.ProgressEvent], MapSet.new())
    dependencies = imports([Jobs.Job, Jobs.ProgressEvent, Jobs.Lifecycle], MapSet.new())

    for live <- [
          Jobs.Store,
          Jobs.Watchdog,
          Orchestra.WorkflowRecoveryDispatchGuard,
          Orchestra.WorkflowRecoveryServer,
          Orchestra.WorkflowJobRunner,
          KyuubikiWeb.Playground.AgentClient
        ] do
      refute live in dependencies, inspect(live)
    end
  end

  test "checkpoint and result validation cannot depend back on recovery orchestration" do
    alias KyuubikiWeb.Orchestra

    for entry <- [
          KyuubikiWeb.AnalysisResultMutation,
          Orchestra.WorkflowSolveCheckpoint,
          Orchestra.WorkflowBranchCheckpoint,
          Orchestra.WorkflowNativeDispatchEvidence,
          Orchestra.WorkflowNativeResultCheckpoint,
          Orchestra.WorkflowCompletionCheckpoint,
          Orchestra.WorkflowResume
        ] do
      dependencies = imports([entry], MapSet.new())
      refute Orchestra.WorkflowRecoveryEnvelope in dependencies, inspect(entry)
      refute Orchestra.WorkflowRecoveryCoordinator in dependencies, inspect(entry)
      refute Orchestra.WorkflowRecoveryServer in dependencies, inspect(entry)
    end
  end

  test "dispatch records and cancellation intents can be verified without live Agent controls" do
    alias KyuubikiWeb.{Orchestra, Playground}

    for entry <- [
          Orchestra.OperatorDispatchFiles,
          Orchestra.OperatorDispatchJournal,
          Orchestra.WorkflowCancellationIntent
        ] do
      dependencies = imports([entry], MapSet.new())

      for live <- [
            Playground.AgentDispatchCancellation,
            Playground.AgentExecutionCancellation,
            Playground.AgentExecutionGate,
            Playground.AgentRpcTransport
          ] do
        refute live in dependencies, "#{inspect(entry)} imports #{inspect(live)}"
      end
    end
  end

  test "sending recovery commands does not invoke the state machine or its backends" do
    alias KyuubikiWeb.Orchestra

    commands = imports([Orchestra.WorkflowRecoveryCoordinator], MapSet.new())

    for implementation <- [
          Orchestra.WorkflowRecoveryServer,
          Orchestra.WorkflowRecoveryFailure,
          Orchestra.WorkflowRecoveryStore,
          Orchestra.WorkflowJobRunner,
          Orchestra.LeaseStore,
          KyuubikiWeb.Jobs.Store
        ] do
      refute implementation in commands, inspect(implementation)
    end
  end

  test "losing a lease or managing a retry never calls back into a recovery scan" do
    alias KyuubikiWeb.Orchestra

    ownership = imports([Orchestra.WorkflowRecoveryOwnership], MapSet.new())
    refute Orchestra.WorkflowRecoveryScan in ownership
    refute Orchestra.WorkflowCancellationHandoff in ownership

    refute Orchestra.WorkflowRecoveryScan in imports(
             [Orchestra.WorkflowRecoveryRunners],
             MapSet.new()
           )

    delivery = imports([Orchestra.WorkflowCancellationDelivery], MapSet.new())
    refute Orchestra.WorkflowCancellationHandoff in delivery
  end

  # Inspect the compiled local call graph, including defdelegates. A config key
  # naming another module is not an invocation of that module.
  defp imports([], visited), do: visited

  defp imports([module | rest], visited) do
    if MapSet.member?(visited, module) do
      imports(rest, visited)
    else
      {:ok, {^module, [imports: calls]}} = :beam_lib.chunks(:code.which(module), [:imports])

      neighbors =
        for {target, _, _} <- calls,
            String.starts_with?(Atom.to_string(target), "Elixir.KyuubikiWeb."),
            uniq: true,
            do: target

      imports(neighbors ++ rest, MapSet.put(visited, module))
    end
  end
end
