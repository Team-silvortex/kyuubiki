defmodule KyuubikiWeb.Orchestra.WorkflowRecoveryCoordinator do
  @moduledoc """
  Commands for the registered recovery coordinator. The supervisor starts one
  server under this name. Callers neither load its state nor choose a backend.
  """

  alias KyuubikiWeb.Orchestra.{
    WorkflowSolveCheckpoint,
    WorkflowBranchCheckpoint,
    WorkflowNativeResultCheckpoint,
    WorkflowNativeDispatchEvidence
  }

  @call_timeout 30_000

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

  def advance(job_id, request) when is_binary(job_id) and is_map(request),
    do: GenServer.call(__MODULE__, {:advance, job_id, request}, @call_timeout)

  def park(job_id, claim, json, receipts),
    do: GenServer.call(__MODULE__, {:park, job_id, claim, json, receipts}, @call_timeout)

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

  def fail_observed(%KyuubikiWeb.Jobs.Job{} = job, message) when is_binary(message),
    do: retirement_call({:fail_observed, job, message})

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

  def fail_execution(job_id, claim, {:workflow_node_error, node, {:no_matching_agent, _} = cause}) do
    fail_execution(
      job_id,
      claim,
      {:workflow_node_error, node, {:classified_solve_failure, "no_matching_agent", cause}}
    )
  end

  def fail_execution(
        job_id,
        claim,
        {:workflow_node_error, node, {:rpc_error, "invalid_params", _} = cause}
      ) do
    fail_execution(
      job_id,
      claim,
      {:workflow_node_error, node, {:classified_solve_failure, "invalid_params", cause}}
    )
  end

  def fail_execution(job_id, claim, reason), do: fail(job_id, claim, inspect(reason))

  def expire(job_id, claim, message)
      when is_binary(job_id) and is_map(claim) and is_binary(message),
      do: retirement_call({:expire, job_id, claim, message})

  defp retirement_call(command) do
    GenServer.call(__MODULE__, command, @call_timeout)
  catch
    :exit, {reason, {GenServer, :call, [__MODULE__ | _]}}
    when reason in [:noproc, :normal, :shutdown, :killed, :timeout] ->
      {:error, :workflow_coordinator_unavailable}
  end

  def cancellation_intent(job_id, action) do
    GenServer.call(__MODULE__, {:cancellation_intent, job_id, action}, @call_timeout)
  catch
    :exit, _ -> {:error, :workflow_coordinator_unavailable}
  end

  def cancellation_handoff(holder, ids, authority, deadline),
    do: GenServer.cast(__MODULE__, {:cancellation_handoff, holder, ids, authority, deadline})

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
end
