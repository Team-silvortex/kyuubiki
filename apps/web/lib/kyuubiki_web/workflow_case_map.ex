defmodule KyuubikiWeb.WorkflowCaseMap do
  @moduledoc """
  Bounded expansion of a solve template. The graph owns routing and the
  operator; each upstream case supplies only the model and its identity.
  """
  alias KyuubikiWeb.Storage.DurableJson

  alias KyuubikiWeb.{
    WorkflowGraphRecovery,
    WorkflowJsonBudget,
    WorkflowSolveBatch,
    WorkflowSweepJoin
  }

  alias KyuubikiWeb.WorkflowReportingChecks, as: Check
  alias KyuubikiWeb.WorkflowSweepChecks, as: Sweep
  alias KyuubikiWeb.WorkflowSweepResultChecks, as: Result

  @max_cases 32
  @max_plan_bytes 8 * 1024 * 1024

  def mapped?(%{"config" => %{"map_cases" => _}}), do: true
  def mapped?(_), do: false

  def validate(nodes) do
    Check.run("map_cases", fn ->
      count =
        Enum.reduce(nodes, 0, fn node, total ->
          if mapped?(node), do: total + validate_template(node), else: total + 1
        end)

      if count > 2048, do: Check.fail("expanded workflow exceeds 2048 nodes")
    end)
    |> case do
      {:ok, _} -> :ok
      error -> error
    end
  end

  defp validate_template(node) do
    id = node["id"]
    settings = Check.object(node["config"]["map_cases"], "node #{id}.config.map_cases")

    unless node["kind"] == "solve" and map_size(settings) == 2 and
             settings["max_cases"] in 1..@max_cases do
      Check.fail("node #{id} requires a solve with fields and max_cases in 1..#{@max_cases}")
    end

    fields = Check.list(settings["fields"], "node #{id}.map_cases.fields")

    unless length(fields) in 1..16 and Enum.uniq(fields) == fields,
      do: Check.fail("node #{id} requires 1..16 unique fields")

    Enum.each(fields, fn field ->
      unless is_binary(field) and byte_size(field) in 1..128 and String.trim(field) == field and
               field != "",
             do: Check.fail("node #{id} requires nonblank metric names")

      Result.metric_field(field, "node #{id}.map_cases.fields")
    end)

    settings["max_cases"]
  end

  # '~' cannot occur in a declared node ID. Reconstruct the exact child from
  # the persisted template rather than trusting a checkpoint-supplied node.
  def checkpoint_node(nodes, id) when is_binary(id) do
    case String.split(id, "~", parts: 2) do
      [parent, slot] when byte_size(slot) in 1..2 ->
        with %{"kind" => "solve", "config" => %{"map_cases" => %{"max_cases" => limit}}} = node
             when limit in 1..@max_cases <- Enum.find(nodes, &(&1["id"] == parent)),
             {index, ""} when index >= 0 and index < limit <- Integer.parse(slot),
             %{"id" => ^id} = child <- child_node(node, index) do
          child
        else
          _ -> nil
        end

      [_] ->
        Enum.find(nodes, &(&1["id"] == id and not mapped?(&1)))

      _ ->
        nil
    end
  end

  def checkpoint_node(_, _), do: nil

  defp child_node(node, index), do: %{node | "id" => "#{node["id"]}~#{index}"}

  def run({node, operator, payload, binding}, callback, limit) do
    settings = node["config"]["map_cases"]

    with {:ok, cases} <- admit(payload, settings["max_cases"]),
         {:ok, summaries, overlap} <-
           dispatch(cases, node, operator, binding, settings["fields"], callback, limit),
         {:ok, joined} <-
           WorkflowSweepJoin.run(%{"cases" => cases, "results" => summaries}, %{"strict" => true}) do
      stats = %{
        "node_id" => node["id"],
        "case_count" => length(cases),
        "batch_count" => div(length(cases) + limit - 1, limit),
        "parallel_batches" => if(limit == 1, do: 0, else: div(length(cases) + limit - 2, limit)),
        "callback_overlap_ms" => overlap,
        "max_batch_size" => min(length(cases), limit)
      }

      # Timings must never enter downstream inputs or their replay digests.
      {:ok, joined, stats}
    end
  end

  defp admit(payload, max_cases) do
    Check.run("map_cases", fn ->
      payload = Check.object(payload, "payload")
      cases = Check.list(payload["cases"], "payload.cases")

      unless length(cases) in 1..max_cases and payload["case_count"] === length(cases),
        do: Check.fail("case_count must match the cases and be in 1..#{max_cases}")

      {budget, exceeded} = Sweep.budget(payload)
      declared = Sweep.count(Map.get(budget, "max_cases", max_cases), "sweep_budget.max_cases")

      if exceeded or length(cases) > declared or not Sweep.flag(payload, "expansion_enabled") or
           not Sweep.flag(payload, "expansion_budget_ready") or
           not Sweep.flag(payload, "sweep_enabled"),
         do: Check.fail("sweep expansion disabled or blocked")

      Result.complete(payload)

      unless WorkflowJsonBudget.within_encoded_budget?(cases, @max_plan_bytes, 500_000),
        do: Check.fail("case collection exceeds the 8 MiB planning budget")

      ids = Sweep.case_ids(cases)

      Enum.zip_with(cases, ids, fn item, id ->
        unless item["id"] == id and byte_size(id) <= 128 and id == String.trim(id),
          do: Check.fail("each case requires an explicit id of at most 128 bytes")

        Result.success(item, "result_status", "result_error", "case #{id}")
        Check.object(item["model"], "case #{id}.model")
        Map.take(item, ~w(id label parameters model metadata))
      end)
    end)
  end

  defp dispatch(cases, node, operator, binding, fields, callback, limit) do
    # Bind every slot to the whole ordered expansion. Reordering an otherwise
    # identical set of models must not attach a different case's evidence.
    plan = DurableJson.encode!(%{"source" => binding, "cases" => cases})
    case_binding = :crypto.hash(:sha256, plan) |> Base.encode16(case: :lower)

    cases
    |> Enum.with_index()
    |> Enum.chunk_every(limit)
    |> Enum.reduce_while({:ok, [], 0.0}, fn batch, {:ok, acc, elapsed} ->
      requests =
        Enum.map(batch, fn {item, index} ->
          {child_node(node, index), operator, item["model"], case_binding}
        end)

      {results, overlap} = solve_batch(requests, callback)

      Enum.zip(batch, results)
      |> Enum.reduce_while({:ok, acc}, fn {{item, _}, result}, {:ok, summaries} ->
        case summarize(item["id"], result, fields) do
          {:ok, summary} -> {:cont, {:ok, [summary | summaries]}}
          {:error, reason} -> {:halt, {:error, {:workflow_case_failed, item["id"], reason}}}
        end
      end)
      |> case do
        {:ok, summaries} -> {:cont, {:ok, summaries, elapsed + overlap}}
        error -> {:halt, error}
      end
    end)
  end

  defp solve_batch([{node, _, _, _} = request], callback) do
    result = WorkflowSolveBatch.invoke(request, callback)
    WorkflowGraphRecovery.check_barrier!(node["id"], result)
    {[result], 0.0}
  end

  defp solve_batch(requests, callback) do
    {results, overlap} = WorkflowSolveBatch.run(requests, callback)
    {Enum.map(results, &elem(&1, 1)), overlap}
  end

  defp summarize(id, {:ok, output}, fields) do
    with :ok <- WorkflowJsonBudget.validate_output(output, "case #{id}") do
      Check.run("case #{id}", fn ->
        Check.object(output, "result")
        Result.success(output, "status", "error", "result")
        for field <- fields, do: Check.number(output[field], "result.#{field}")
        %{"case_id" => id, "summary" => Map.take(output, fields)}
      end)
    end
  end

  defp summarize(_, {:error, _} = error, _), do: error
  defp summarize(_, _, _), do: {:error, :invalid_operator_result}
end
