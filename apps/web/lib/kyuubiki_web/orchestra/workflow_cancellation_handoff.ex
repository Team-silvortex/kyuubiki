defmodule KyuubikiWeb.Orchestra.WorkflowCancellationHandoff do
  @moduledoc false

  alias KyuubikiWeb.Orchestra.WorkflowCancellationBatch, as: Batch
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryTimers, as: Timers
  alias KyuubikiWeb.Orchestra.WorkflowCancellationDelivery, as: Delivery
  alias KyuubikiWeb.Orchestra.WorkflowCancellationStore, as: Store
  alias KyuubikiWeb.Orchestra.WorkflowRecoveryOwnership, as: Ownership

  @registry KyuubikiWeb.Orchestra.WorkflowRunnerRegistry
  @max_jobs Batch.max_pending_jobs()
  @batch_jobs Batch.batch_jobs()
  @wait_ms Batch.max_wait_ms()

  defdelegate valid_job_id?(id), to: Batch
  defdelegate continuation_jobs(ids, visited), to: Batch

  def defer(state, holder, ids, authority, deadline) do
    cond do
      not current?(state, authority) -> state
      not is_pid(holder) or holder == self() or not is_list(ids) -> state
      not is_integer(deadline) or deadline <= now() -> error(state, :cancellation_handoff_expired)
      true -> enqueue(state, holder, ids, authority, deadline)
    end
  end

  defp enqueue(state, holder, ids, authority, deadline) do
    incoming = continuation_jobs(ids, MapSet.new())
    valid = Enum.filter(incoming, &valid_job_id?/1)

    # Timer delivery can lag behind admission of a still-valid new trigger.
    state =
      case state.cancellation_handoff do
        %{deadline: expiry, token: token} when valid != [] ->
          if expiry <= now(), do: expire(state, token), else: state

        _ ->
          state
      end

    pending = state.cancellation_handoff
    previous = if pending, do: pending.jobs, else: []
    deadline = min(deadline, if(pending, do: pending.deadline, else: now() + @wait_ms))
    jobs = Enum.uniq(previous ++ valid)

    diagnostic =
      cond do
        length(valid) > @max_jobs or length(jobs) > @max_jobs -> :cancellation_handoff_full
        length(valid) != length(incoming) -> :invalid_cancellation_handoff_jobs
        true -> state.cancellation_handoff_error
      end

    state = error(state, diagnostic)
    retained = Enum.take(jobs, @max_jobs)
    retained_ids = MapSet.new(retained)

    # Rejected overflow must not change the deadline or monitor of accepted work.
    if Enum.any?(valid, &MapSet.member?(retained_ids, &1)),
      do: Timers.arm_handoff(state, holder, retained, authority, deadline),
      else: state
  end

  def down(state, ref) do
    case state.cancellation_handoff do
      %{ref: ^ref} = pending when is_reference(ref) ->
        {:handled,
         Timers.arm_handoff(state, nil, pending.jobs, pending.authority, pending.deadline)}

      _ ->
        :unhandled
    end
  end

  def ready(state, token) do
    case state.cancellation_handoff do
      %{token: ^token, holder: nil} = pending ->
        cond do
          not current?(state, pending.authority) -> clear(state)
          now() >= pending.deadline -> expire(state, token)
          true -> launch_when_free(state, pending)
        end

      _ ->
        state
    end
  end

  def expire(state, token) do
    case state.cancellation_handoff do
      %{token: ^token} -> state |> clear() |> error(:cancellation_handoff_expired)
      _ -> state
    end
  end

  defdelegate clear(state), to: Timers, as: :clear_handoff

  def summary(state) do
    pending = state.cancellation_handoff

    %{
      "max_pending_jobs" => @max_jobs,
      "max_wait_ms" => @wait_ms,
      "batch_jobs" => @batch_jobs,
      "pending_jobs" => if(pending, do: length(pending.jobs), else: 0),
      "waiting_for_worker" => not is_nil(pending && pending.holder),
      "remaining_wait_ms" => if(pending, do: max(pending.deadline - now(), 0), else: 0),
      "last_error" =>
        state.cancellation_handoff_error && Atom.to_string(state.cancellation_handoff_error)
    }
  end

  defp launch_when_free(state, pending) do
    case lookup_slot() do
      {:ok, [{holder, _}]} ->
        Timers.arm_handoff(state, holder, pending.jobs, pending.authority, pending.deadline)

      {:ok, []} ->
        launch(state, pending)

      {:error, _} ->
        state |> clear() |> error(:workflow_runner_registry_unavailable)
    end
  end

  defp lookup_slot do
    {:ok, Registry.lookup(@registry, {Delivery, :sweep})}
  rescue
    # A prior availability check cannot protect this lookup from Registry shutdown.
    _ in ArgumentError -> {:error, :workflow_runner_registry_unavailable}
  catch
    :exit, _ -> {:error, :workflow_runner_registry_unavailable}
  end

  defp launch(state, pending) do
    {batch, remaining} = Enum.split(pending.jobs, @batch_jobs)
    state = clear(state)

    case Delivery.kick(batch, pending.authority, pending.deadline) do
      {:ok, pid} when remaining != [] ->
        Timers.arm_handoff(state, pid, remaining, pending.authority, pending.deadline)

      {:ok, _pid} ->
        state

      {:error, _} ->
        error(state, :cancellation_worker_unavailable)
    end
  end

  defp current?(state, authority),
    do: Ownership.owner?(state) and Store.authority(state) == authority

  defp error(state, reason), do: %{state | cancellation_handoff_error: reason}
  defp now, do: System.monotonic_time(:millisecond)
end
