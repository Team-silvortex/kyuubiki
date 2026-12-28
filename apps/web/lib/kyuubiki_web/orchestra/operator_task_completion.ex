defmodule KyuubikiWeb.Orchestra.OperatorTaskCompletion do
  @moduledoc "Task-bound completion gate for Agent execution receipts, not RPC delivery acknowledgements."

  @identity_fields ~w(task_id task_digest operator_id program_id)
  @pending_states ~w(verified_pending_execution verified_pending_engine_execution ready_for_package_resolution blocked)
  @failure_states ~w(failed error cancelled)
  @blocking_fields ~w(blocking_stage blocking_reason blocking_owner required_action)
  @executed_runtimes ~w(agent_native_builtin_executed agent_engine_solver_executed external_operator_package_executed)
  @failure_fields ~w(error error_code failure_receipt operator_task_failure_receipt blocked_stage)
  alias KyuubikiWeb.Orchestra.OperatorTaskFailure

  @spec agent_receipt(map(), term()) :: {:ok, map()} | {:error, term()}
  def agent_receipt(summary, result) when is_map(result) do
    with :ok <- validate_identity(summary, result, true),
         :ok <- validate_mirrors(summary, result),
         {:ok, status} <- execution_status(result),
         {:ok, result} <- validate_failure(summary, result, status) do
      {:ok,
       summary
       |> Map.put("status", status)
       |> Map.put("execution_readiness", result["execution_readiness"])
       |> Map.put("result", result)
       |> Map.merge(Map.take(result, ~w(error_code failure_receipt)))}
    end
  end

  def agent_receipt(_summary, _result), do: invalid("receipt")

  defp validate_failure(summary, %{"failure_receipt" => failure} = result, "failed") do
    code = Map.get(result, "error_code", if(is_map(failure), do: failure["reason_code"]))
    message = if is_map(failure), do: failure["message"]

    with {:ok, failure} <- OperatorTaskFailure.validate(summary, failure, code, message),
         :ok <- OperatorTaskFailure.validate_readiness(result["execution_readiness"], failure) do
      {:ok, result |> Map.put("failure_receipt", failure) |> Map.put("error_code", code)}
    end
  end

  defp validate_failure(_summary, %{"failure_receipt" => failure}, _status)
       when not is_nil(failure),
       do: invalid("failure_receipt")

  defp validate_failure(_summary, result, _status), do: {:ok, result}

  defp validate_identity(summary, receipt, required?) do
    Enum.reduce_while(@identity_fields, :ok, fn field, :ok ->
      case Map.fetch(receipt, field) do
        {:ok, value} when is_binary(value) and value != "" ->
          if value == summary[field], do: {:cont, :ok}, else: {:halt, invalid(field)}

        :error when not required? ->
          {:cont, :ok}

        _ ->
          {:halt, invalid(field)}
      end
    end)
  end

  defp validate_mirrors(summary, result) do
    Enum.reduce_while(~w(validation_receipt provenance_receipt), :ok, fn field, :ok ->
      case Map.fetch(result, field) do
        :error ->
          {:cont, :ok}

        {:ok, receipt} when is_map(receipt) ->
          with :ok <- validate_identity(summary, receipt, false),
               true <- Map.get(receipt, "digest_verified", true) == true do
            {:cont, :ok}
          else
            _ -> {:halt, invalid(field)}
          end

        _ ->
          {:halt, invalid(field)}
      end
    end)
  end

  def success_envelope?(result) do
    Map.get(result, "ok", true) === true and Enum.all?(@failure_fields, &is_nil(result[&1])) and
      Map.get(result, "requested_mode", "execute") == "execute" and
      (not Map.has_key?(result, "execution_runtime_status") or
         result["execution_runtime_status"] in @executed_runtimes)
  end

  def completed_batch_row?(expected, row) do
    Enum.all?(~w(task_id task_digest operator_id), &(row[&1] == expected[&1])) and
      Map.get(row, "program_id", expected["program_id"]) == expected["program_id"] and
      validate_mirrors(expected, row) == :ok and success_envelope?(row) and admitted?(row) and
      executed_readiness?(row["execution_readiness"])
  end

  defp execution_status(%{"operator_task_ir_status" => "executed"} = result) do
    cond do
      not success_envelope?(result) ->
        invalid("completion")

      not admitted?(result) ->
        invalid("admission_report")

      not is_map(result["result"]) ->
        invalid("result")

      not executed_readiness?(result["execution_readiness"]) ->
        invalid("execution_readiness")

      true ->
        {:ok, "executed"}
    end
  end

  defp execution_status(%{"operator_task_ir_status" => status} = result)
       when status in @pending_states do
    case result["execution_readiness"] do
      %{"status" => readiness, "ready_to_dispatch" => false}
      when readiness in ["blocked", "ready_for_package_resolution"] ->
        {:ok, "blocked"}

      _ ->
        invalid("execution_readiness")
    end
  end

  defp execution_status(%{"operator_task_ir_status" => status} = result)
       when status in @failure_states do
    case result["execution_readiness"] do
      %{"status" => "blocked", "ready_to_dispatch" => false} -> {:ok, "failed"}
      _ -> invalid("execution_readiness")
    end
  end

  defp execution_status(_result), do: invalid("operator_task_ir_status")

  defp admitted?(%{"admission_report" => report} = result) do
    is_map(report) and report["accepted"] === true and report["violations"] == [] and
      report["operator_id"] == result["operator_id"] and report["task_id"] == result["task_id"]
  end

  defp admitted?(_), do: true

  def executed_readiness?(%{"status" => "executed", "ready_to_dispatch" => true} = readiness) do
    Map.get(readiness, "requested_mode", "execute") == "execute" and
      Enum.all?(@blocking_fields, &is_nil(readiness[&1]))
  end

  def executed_readiness?(_readiness), do: false

  # Rejected receipt values may contain secrets; errors expose only the contract field.
  defp invalid(field), do: {:error, {:operator_task_execution_receipt_invalid, field}}
end
