defmodule KyuubikiSdk.ModelTaskCompletion do
  @moduledoc false
  alias KyuubikiSdk.ModelPlanApproval

  @executed_runtimes ~w(agent_native_builtin_executed agent_engine_solver_executed external_operator_package_executed)

  # Orchestra.OperatorTaskBatchRun binds these fields, not the run envelope.
  @digest_fields ~w(quality_execution_batch_contract operator_id task_count case_index tasks
    source_plan_contract coupled_readiness optimization_hint repair_strategy
    repair_focus sweep_enabled sweep_action sweep_blocking_reason source_ranking_complete
    source_rejected_candidates selected_candidate_ready sweep_budget converged stability_result
    expansion_enabled expansion_budget_ready metadata case_metadata)

  def check("operator_task_execute", payload, output),
    do: completed(payload["task"], output, :single)

  def check("operator_task_batch_execute", payload, output),
    do: batch(payload["batch"], output)

  # Preparation and asynchronous submission are not completed computations.
  def check(_action, _payload, _output), do: :ok

  defp completed(task, receipt, kind) when is_map(receipt) do
    field = if kind == :agent, do: "operator_task_ir_status", else: "status"
    expected = if kind == :batch, do: "ok", else: "executed"

    with :ok <- identity(task, receipt, kind),
         :ok <- completion_status(receipt[field], expected),
         true <- kind == :single or Map.has_key?(receipt, "execution_readiness"),
         :ok <- success(receipt) do
      case receipt["result"] do
        %{"operator_task_ir_status" => _} = agent -> completed(task, agent, :agent)
        %{"execution_runtime_status" => _} -> invalid("missing operator_task_ir_status")
        %{} -> :ok
        _ -> invalid("success receipt has no result object")
      end
    else
      false -> invalid("missing execution_readiness")
      error -> error
    end
  end

  defp completed(_, _, _), do: invalid("missing task execution receipt")

  defp completion_status(value, value), do: :ok

  defp completion_status(status, _) when status in ~w(blocked verified_pending_execution
    verified_pending_engine_execution ready_for_package_resolution),
    do: blocked()

  defp completion_status(status, _) when status in ~w(failed error cancelled),
    do: {:error, "operator_task_execution_failed: inspect retained task receipt"}

  defp completion_status(_, _), do: invalid("missing or unknown completion status")

  defp identity(
         %{
           "task_id" => id,
           "integrity" => %{"task_digest" => digest},
           "operator" => %{"id" => operator},
           "execution_program" => %{"program_id" => program}
         },
         row,
         kind
       ) do
    expected = %{
      "task_id" => id,
      "task_digest" => digest,
      "operator_id" => operator,
      "program_id" => program
    }

    mismatch =
      Enum.find(expected, fn {key, value} ->
        optional = key == "program_id" and kind == :batch and not Map.has_key?(row, key)
        not nonempty?(value) or (not optional and row[key] != value)
      end)

    cond do
      mismatch ->
        invalid("#{elem(mismatch, 0)} does not match submitted task")

      not mirrors?(row, expected) ->
        invalid("provenance or validation receipt disagrees with task")

      not admitted?(row) ->
        invalid("admission_report does not admit this task")

      true ->
        :ok
    end
  end

  defp identity(_, _, _), do: invalid("missing submitted task identity")

  defp admitted?(%{"admission_report" => report} = row) do
    is_map(report) and report["accepted"] === true and report["violations"] == [] and
      report["operator_id"] == row["operator_id"] and report["task_id"] == row["task_id"]
  end

  defp admitted?(_), do: true

  defp mirrors?(row, expected) do
    Enum.all?(~w(provenance_receipt validation_receipt), fn field ->
      nested = Map.get(row, field, %{})

      is_map(nested) and Map.get(nested, "digest_verified", true) === true and
        Enum.all?(expected, fn {key, value} -> Map.get(nested, key, value) === value end)
    end)
  end

  defp success(row) do
    if Map.get(row, "ok", true) === true and
         Map.get(row, "requested_mode", "execute") == "execute" and
         (not Map.has_key?(row, "execution_runtime_status") or
            row["execution_runtime_status"] in @executed_runtimes) and
         Enum.all?(
           ~w(error error_code failure_receipt operator_task_failure_receipt blocked_stage),
           &is_nil(row[&1])
         ) do
      readiness(Map.fetch(row, "execution_readiness"))
    else
      invalid("success receipt also declares execution failure")
    end
  end

  defp readiness(:error), do: :ok

  defp readiness({:ok, %{"status" => state}})
       when state in ~w(blocked ready_for_package_resolution),
       do: blocked()

  defp readiness({:ok, %{"status" => "executed", "ready_to_dispatch" => true} = row}) do
    if Map.get(row, "requested_mode", "execute") == "execute" and
         Enum.all?(
           ~w(blocking_stage blocking_reason blocking_owner required_action),
           &is_nil(row[&1])
         ),
       do: :ok,
       else: invalid("executed readiness still declares a blocker")
  end

  defp readiness(_), do: invalid("malformed or contradictory execution_readiness")

  defp batch(
         %{
           "quality_execution_batch_contract" => "kyuubiki.quality_execution_batch/v1",
           "tasks" => tasks
         } = request,
         %{
           "operator_task_batch_execution_contract" =>
             "kyuubiki.operator_task_batch_execution/v1",
           "run_phase" => "execute",
           "digest_algorithm" => "sha256",
           "batch_digest" => digest,
           "results" => results
         } = row
       )
       when is_list(tasks) and tasks != [] and is_list(results) and is_binary(digest) do
    n = length(tasks)

    with {:ok, "sha256:" <> ^digest} <-
           ModelPlanApproval.compute_canonical_digest(Map.take(request, @digest_fields)),
         :ok <- batch_status(row["status"]),
         :ok <- success(row),
         true <- Map.get(request, "task_count", n) === n and length(results) == n,
         true <-
           Enum.all?(~w(task_count attempted_count executed_count ok_count), &(row[&1] === n)),
         true <- Enum.all?(~w(error_count blocked_count skipped_count), &(row[&1] === 0)),
         true <- row["readiness_counts"] === %{"executed" => n},
         true <- row["error_code_counts"] === %{} and Map.get(row, "failure_receipts", []) === [],
         true <- Enum.all?(~w(error_codes failed_case_ids skipped_case_ids), &(row[&1] === [])),
         {:ok, expected} <- index_by_id(tasks),
         {:ok, actual} <- index_by_id(results) do
      Enum.reduce_while(expected, :ok, fn {id, entry}, _ ->
        case completed(entry["task_ir"], actual[id], :batch) do
          :ok -> {:cont, :ok}
          error -> {:halt, error}
        end
      end)
    else
      {:ok, _} -> invalid("batch_digest does not match submitted batch")
      false -> invalid("incomplete or contradictory batch")
      {:error, message} when is_binary(message) -> {:error, message}
      _ -> invalid("invalid submitted batch")
    end
  end

  defp batch(_, _), do: invalid("unsupported or incomplete batch execution receipt")

  defp batch_status("partial"),
    do: {:error, "operator_task_execution_partial: reconcile retained cases before resuming"}

  defp batch_status(state), do: completion_status(state, "executed")

  defp index_by_id(entries) do
    Enum.reduce_while(entries, {:ok, %{}}, fn entry, {:ok, index} ->
      if is_map(entry) and nonempty?(entry["case_id"]) and
           not Map.has_key?(index, entry["case_id"]),
         do: {:cont, {:ok, Map.put(index, entry["case_id"], entry)}},
         else: {:halt, invalid("missing or duplicate case_id")}
    end)
  end

  defp nonempty?(value), do: is_binary(value) and String.trim(value) != ""

  defp blocked,
    do:
      {:error,
       "operator_task_execution_blocked: inspect retained execution_readiness.required_action"}

  defp invalid(detail), do: {:error, "operator_task_execution_receipt_invalid: " <> detail}
end
