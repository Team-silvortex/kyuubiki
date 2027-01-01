defmodule KyuubikiWeb.WorkflowGraphScheduler do
  @moduledoc """
  Walks a validated plan. A step consumes one node, one skip, or a whole
  batch. Operators, Agent selection and checkpoint storage belong to callers.
  """

  alias KyuubikiWeb.WorkflowGraphInputs, as: Inputs

  def run(plan, state, cursor, stop, step) do
    # Positions are tails of this plan or a FIFO, never deserialized instructions.
    # Stop only after all outcomes from the admitted step have been consumed.
    advance = fn action, acc, position ->
      updated = step.(action, acc)

      if is_integer(stop) do
        resolved = count(updated)

        if resolved >= stop and resolved < plan.node_count,
          do: throw({__MODULE__, :drained, updated, position})
      end

      updated
    end

    result =
      case cursor do
        nil when is_nil(plan.waves) -> ordered(plan.nodes, 0, plan, tick(state), advance)
        nil -> waves(plan.waves, plan, state, advance)
        {:next, offset, rest} -> ordered(rest, offset, plan, state, advance)
        {:pending, queue} -> drain(queue, plan, state, advance)
        {:waves, remaining} -> waves(remaining, plan, state, advance, true)
      end

    if count(result) == plan.node_count,
      do: {:ok, result},
      else: {:error, {:workflow_stalled, pending_ids(plan, result)}}
  catch
    {__MODULE__, :drained, updated, position} -> {:paused, updated, position}
  end

  defp ordered([], _, plan, state, advance) do
    if count(state) in [0, plan.node_count] do
      state
    else
      drain(:queue.from_list(pending_ids(plan, state)), plan, state, advance)
    end
  end

  defp ordered([node | rest], offset, plan, state, advance) do
    updated =
      case action(node["id"], plan, state) do
        :wait -> state
        ready -> advance.(ready, state, {:next, offset + 1, rest})
      end

    ordered(rest, offset + 1, plan, updated, advance)
  end

  defp drain(queue, plan, state, advance) do
    case :queue.out(queue) do
      {:empty, _} ->
        state

      {{:value, id}, rest} ->
        state = tick(state)

        case action(id, plan, state) do
          :wait ->
            drain(rest, plan, state, advance)

          ready ->
            queued = Enum.reduce(Map.get(plan.successors, id, []), rest, &:queue.in/2)
            updated = advance.(ready, state, {:pending, queued})
            drain(queued, plan, updated, advance)
        end
    end
  end

  defp waves(remaining, plan, state, advance, resuming \\ false)
  defp waves([], _plan, state, _advance, _resuming), do: state

  defp waves([ids | rest] = remaining, plan, state, advance, resuming) do
    # Only the interrupted wave can contain previously settled siblings.
    pending = if resuming, do: Enum.reject(ids, &resolved?(state, &1)), else: ids
    state = if resuming, do: state, else: tick(state)
    position = {:waves, remaining}

    # Siblings are independent. Finish serial work (including mapped solves
    # with their own bounded batches) before assigning slots to ordinary solves.
    {state, solves} =
      Enum.reduce(pending, {state, []}, fn id, {acc, solves} ->
        case action(id, plan, state) do
          :wait ->
            {acc, solves}

          {:run, _} = ready ->
            node = plan.nodes_by_id[id]

            if node["kind"] == "solve" and not Inputs.mapped?(node) and
                 Map.has_key?(plan.incoming_edges_by_node, id) do
              {acc, [id | solves]}
            else
              {advance.(ready, acc, position), solves}
            end

          skip ->
            {advance.(skip, acc, position), solves}
        end
      end)

    state =
      solves
      |> Enum.reverse()
      |> Enum.chunk_every(plan.max_parallel_solves)
      |> Enum.reduce(state, fn
        [id], acc -> advance.({:run, id}, acc, position)
        batch, acc -> advance.({:batch, batch}, acc, position)
      end)

    waves(rest, plan, state, advance)
  end

  defp action(id, plan, state) do
    incoming = Map.get(plan.incoming_edges_by_node, id, [])

    cond do
      resolved?(state, id) ->
        :wait

      # Even first_available must wait for a preferred predecessor to settle.
      not Enum.all?(incoming, &resolved?(state, &1["from"]["node"])) ->
        :wait

      Inputs.partial_inputs?(plan.nodes_by_id[id]) ->
        cond do
          incoming == [] -> :wait
          Enum.any?(incoming, &present?(state, &1)) -> {:run, id}
          true -> {:skip, id}
        end

      Enum.all?(incoming, &present?(state, &1)) ->
        {:run, id}

      true ->
        {:skip, id}
    end
  end

  defp present?(state, edge), do: Map.has_key?(state.artifacts, Inputs.edge_from_key(edge))

  defp resolved?(state, id) do
    MapSet.member?(state.completed, id) or MapSet.member?(state.skipped, id) or
      MapSet.member?(state.failed, id)
  end

  defp pending_ids(plan, state) do
    for %{"id" => id} <- plan.nodes, not resolved?(state, id), do: id
  end

  defp count(state),
    do: MapSet.size(state.completed) + MapSet.size(state.skipped) + MapSet.size(state.failed)

  defp tick(state), do: %{state | loop_passes: state.loop_passes + 1}
end
