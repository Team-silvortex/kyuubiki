defmodule KyuubikiWeb.Orchestra.OperatorTaskBatchRun do
  @moduledoc """
  Stable run metadata for operator task batches.

  The execution engine may be local, agent-backed, or distributed later; this
  metadata gives every batch run a replayable identity before persistence exists.
  """

  alias KyuubikiWeb.CanonicalJson
  alias KyuubikiWeb.Orchestra.OperatorTaskBatchContract
  alias KyuubikiWeb.Orchestra.OperatorTaskCheckpointAdmission
  alias KyuubikiWeb.Orchestra.OperatorTaskCheckpointEvidence
  alias KyuubikiWeb.Orchestra.OperatorTaskBatchRecoveryEvidence
  alias KyuubikiWeb.WorkflowQualityBatchAdmission

  @digest_fields ~w(quality_execution_batch_contract operator_id task_count case_index tasks) ++
                   WorkflowQualityBatchAdmission.evidence_fields()

  @spec batch_digest(map()) :: String.t()
  def batch_digest(batch) when is_map(batch) do
    batch
    |> Map.take(@digest_fields)
    |> digest_term()
  end

  @spec run_id(map(), String.t()) :: String.t()
  def run_id(batch, phase) when is_map(batch) and is_binary(phase) do
    suffix =
      batch
      |> batch_digest()
      |> String.slice(0, 16)

    "operator-task-batch:#{phase}:#{suffix}"
  end

  @spec start(map(), String.t(), keyword()) :: map()
  def start(batch, phase, opts \\ []) when is_map(batch) and is_binary(phase) do
    started_at = timestamp(opts, :started_at)

    %{
      "run_id" => Keyword.get(opts, :run_id, run_id(batch, phase)),
      "run_phase" => phase,
      "batch_digest" => batch_digest(batch),
      "digest_algorithm" => "sha256",
      "started_at" => started_at
    }
  end

  @spec finish(map(), map(), keyword()) :: map()
  def finish(result, run, opts \\ []) when is_map(result) and is_map(run) do
    finished_at = timestamp(opts, :finished_at)

    result
    |> Map.merge(run)
    |> Map.put("finished_at", finished_at)
  end

  @spec checkpoint(map(), keyword()) :: map() | {:error, term()}
  def checkpoint(batch, opts \\ []) do
    with {:ok, manifest} <- checkpoint_checked(batch, opts), do: manifest
  end

  @spec checkpoint_checked(map(), keyword()) :: {:ok, map()} | {:error, term()}
  def checkpoint_checked(batch, opts \\ [])

  def checkpoint_checked(batch, opts) when is_map(batch) and is_list(opts) do
    with :ok <- OperatorTaskBatchContract.validate(batch),
         :ok <- OperatorTaskCheckpointAdmission.options(batch, opts),
         digest = batch_digest(batch),
         {:ok, preparation} <-
           OperatorTaskCheckpointEvidence.preparation(
             batch,
             Keyword.get(opts, :preparation),
             digest
           ) do
      {:ok, build_checkpoint(batch, opts, preparation, digest)}
    end
  end

  def checkpoint_checked(_batch, _opts), do: {:error, :invalid_operator_task_batch_checkpoint}

  defp build_checkpoint(batch, opts, preparation, digest) do
    execution = Keyword.get(opts, :execution)
    created_at = timestamp(opts, :created_at)
    execution_summary = execution_checkpoint_summary(batch, execution, digest)

    manifest =
      %{
        "operator_task_batch_checkpoint_contract" => "kyuubiki.operator_task_batch_checkpoint/v1",
        "checkpoint_id" => Keyword.get(opts, :checkpoint_id, checkpoint_id(digest, created_at)),
        "batch_digest" => digest,
        "digest_algorithm" => "sha256",
        "created_at" => created_at,
        "quality_execution_batch_contract" => Map.get(batch, "quality_execution_batch_contract"),
        "task_count" => task_count(batch),
        "case_index" => case_index(batch),
        "preparation" => preparation,
        "execution" => execution_summary,
        "resume_policy" => resume_policy(preparation, execution_summary)
      }

    Map.put(manifest, "checkpoint_digest", checkpoint_digest(manifest))
  end

  @spec verify_checkpoint(map(), map()) :: {:ok, map()} | {:error, term()}
  def verify_checkpoint(batch, checkpoint) when is_map(batch) and is_map(checkpoint) do
    with :ok <- OperatorTaskBatchContract.validate(batch),
         :ok <- verify_checkpoint_contract(checkpoint),
         :ok <- OperatorTaskCheckpointAdmission.manifest(batch, checkpoint),
         expected_batch_digest = batch_digest(batch),
         :ok <- OperatorTaskCheckpointEvidence.verify(batch, checkpoint, expected_batch_digest),
         expected_checkpoint_digest = checkpoint_digest(checkpoint),
         :ok <- verify_field(checkpoint, "batch_digest", expected_batch_digest),
         :ok <- verify_field(checkpoint, "checkpoint_digest", expected_checkpoint_digest),
         :ok <- verify_field(checkpoint, "task_count", task_count(batch)),
         :ok <- verify_field(checkpoint, "case_index", case_index(batch)),
         :ok <-
           verify_field(
             checkpoint,
             "resume_policy",
             resume_policy(checkpoint["preparation"], checkpoint["execution"])
           ) do
      {:ok,
       %{
         "operator_task_batch_checkpoint_verification_contract" =>
           "kyuubiki.operator_task_batch_checkpoint_verification/v1",
         "status" => "verified",
         "batch_digest" => expected_batch_digest,
         "checkpoint_digest" => expected_checkpoint_digest,
         "resume_policy" => Map.get(checkpoint, "resume_policy", %{})
       }}
    end
  end

  def verify_checkpoint(_batch, _checkpoint),
    do: {:error, :invalid_operator_task_batch_checkpoint}

  @spec resume_plan(map(), map()) :: {:ok, map()} | {:error, term()}
  def resume_plan(batch, checkpoint) when is_map(batch) and is_map(checkpoint) do
    with {:ok, verification} <- verify_checkpoint(batch, checkpoint) do
      policy = Map.get(checkpoint, "resume_policy", %{})
      next_action = Map.get(policy, "next_action", "prepare")

      plan = %{
        "operator_task_batch_resume_plan_contract" =>
          "kyuubiki.operator_task_batch_resume_plan/v1",
        "plan_id" => plan_id(checkpoint, next_action),
        "status" => Map.get(policy, "status", "draft"),
        "next_action" => next_action,
        "batch_digest" => verification["batch_digest"],
        "checkpoint_digest" => verification["checkpoint_digest"],
        "target_case_ids" => target_case_ids(batch, checkpoint, next_action),
        "blocked_case_ids" => blocked_case_ids(batch, checkpoint, next_action),
        "recovery_actions" => recovery_actions(checkpoint, next_action),
        "resume_policy" => policy
      }

      {:ok, Map.merge(plan, OperatorTaskBatchRecoveryEvidence.advice(checkpoint["execution"]))}
    end
  end

  def resume_plan(_batch, _checkpoint), do: {:error, :invalid_operator_task_batch_checkpoint}

  defp timestamp(opts, key) do
    case Keyword.get(opts, key) do
      %DateTime{} = value -> DateTime.to_iso8601(value)
      value when is_binary(value) and value != "" -> value
      _ -> DateTime.utc_now(:second) |> DateTime.to_iso8601()
    end
  end

  defp digest_term(term) do
    # The submitted batch is JSON. Keyword.keyword?([]) is true, but [] and
    # {} must stay distinct when binding the same input in all three SDKs.
    term
    |> CanonicalJson.encode!()
    |> then(&:crypto.hash(:sha256, &1))
    |> Base.encode16(case: :lower)
  end

  defp json_safe(value) when is_map(value) do
    value
    |> Map.to_list()
    |> Enum.map(fn {key, nested} -> {to_string(key), json_safe(nested)} end)
    |> Map.new()
  end

  defp json_safe(value) when is_list(value) do
    if Keyword.keyword?(value) do
      value
      |> Enum.map(fn {key, nested} -> {to_string(key), json_safe(nested)} end)
      |> Map.new()
    else
      Enum.map(value, &json_safe/1)
    end
  end

  defp json_safe(value), do: value

  defp checkpoint_id(digest, created_at) do
    suffix = String.slice(digest, 0, 16)
    time = String.replace(created_at, ~r/[^0-9A-Za-z]/, "")
    "operator-task-batch-checkpoint:#{suffix}:#{time}"
  end

  defp plan_id(checkpoint, next_action) do
    digest =
      checkpoint
      |> Map.get("checkpoint_digest", "")
      |> String.slice(0, 16)

    "operator-task-batch-resume:#{next_action}:#{digest}"
  end

  defp task_count(%{"task_count" => count}) when is_integer(count), do: count
  defp task_count(%{"tasks" => tasks}) when is_list(tasks), do: length(tasks)
  defp task_count(_batch), do: 0

  defp case_index(batch), do: OperatorTaskBatchContract.case_index(batch)

  defp checkpoint_summary(nil), do: nil

  defp checkpoint_summary(result) when is_map(result) do
    Map.take(result, [
      "run_id",
      "run_phase",
      "status",
      "batch_digest",
      "started_at",
      "finished_at",
      "task_count",
      "verified_count",
      "executed_count",
      "attempted_count",
      "ok_count",
      "blocked_count",
      "error_count",
      "error_codes",
      "error_code_counts",
      "skipped_count",
      "skipped_case_ids",
      "failed_case_ids",
      "failure_receipts",
      "readiness_counts"
    ])
    |> Map.put("blocked_readiness_case_ids", blocked_readiness_case_ids(result))
    |> Map.put("readiness_recovery_actions", readiness_recovery_actions(result))
  end

  defp blocked_readiness_case_ids(%{"results" => results}) when is_list(results) do
    results
    |> Enum.filter(&blocked_entry?/1)
    |> Enum.map(&Map.get(&1, "case_id"))
    |> normalize_string_list()
  end

  defp blocked_readiness_case_ids(_result), do: []

  defp execution_checkpoint_summary(batch, execution, digest) when is_map(execution) do
    evidence = OperatorTaskCheckpointEvidence.execution(batch, execution, digest)
    summary = checkpoint_summary(execution)
    recovery = OperatorTaskBatchRecoveryEvidence.build(batch, execution, summary, evidence)
    summary = Map.merge(summary, recovery)

    {complete?, incomplete} =
      OperatorTaskCheckpointEvidence.execution_state(batch, summary, digest, evidence)

    summary
    |> Map.put("completion_evidence", evidence)
    |> Map.put("incomplete_case_ids", incomplete)
    |> Map.put("completion_verified", complete?)
  end

  defp execution_checkpoint_summary(_batch, _execution, _digest), do: nil

  defp blocked_entry?(entry) when is_map(entry) do
    entry["status"] in [nil, "blocked"] and
      is_map(entry["execution_readiness"]) and
      entry["execution_readiness"]["status"] in [
        "blocked",
        "ready_for_package_resolution"
      ]
  end

  defp blocked_entry?(_entry), do: false

  defp readiness_recovery_actions(result) do
    result
    |> Map.get("results", [])
    |> List.wrap()
    |> Enum.filter(&blocked_entry?/1)
    |> Enum.map(&get_in(&1, ["execution_readiness", "required_action"]))
    |> normalize_string_list()
  end

  defp resume_policy(_preparation, execution) when is_map(execution) do
    blocked = normalize_string_list(execution["blocked_readiness_case_ids"])
    failed = normalize_string_list(execution["failed_case_ids"])
    skipped = normalize_string_list(execution["skipped_case_ids"])
    errors? = is_integer(execution["error_count"]) and execution["error_count"] > 0
    incomplete = normalize_string_list(execution["incomplete_case_ids"])
    known_unresolved = MapSet.new(failed ++ blocked)
    unknown? = Enum.any?(incomplete, &(not MapSet.member?(known_unresolved, &1)))
    advice = OperatorTaskBatchRecoveryEvidence.advice(execution)

    cond do
      get_in(execution, ["completion_evidence", "batch_bound"]) != true ->
        %{"status" => "blocked", "next_action" => "resolve_incomplete_cases"}

      unknown? ->
        %{"status" => "blocked", "next_action" => "resolve_incomplete_cases"}

      execution["recovery_verified"] != true or advice["continuation_blocked"] or
          advice["repair_required_case_ids"] != [] ->
        %{"status" => "blocked", "next_action" => "resolve_incomplete_cases"}

      skipped != [] or (errors? and blocked != []) ->
        %{"status" => "partial", "next_action" => "resolve_incomplete_cases"}

      errors? and failed != [] ->
        %{"status" => "partial", "next_action" => "retry_failed_cases"}

      blocked != [] ->
        %{"status" => "blocked", "next_action" => "resolve_blocked_cases"}

      execution["completion_verified"] == true ->
        %{"status" => "complete", "next_action" => "archive"}

      true ->
        %{"status" => "blocked", "next_action" => "resolve_incomplete_cases"}
    end
  end

  defp resume_policy(%{"error_count" => 0}, _execution),
    do: %{"status" => "prepared", "next_action" => "execute"}

  defp resume_policy(%{"error_count" => count}, _execution)
       when is_integer(count) and count > 0,
       do: %{"status" => "blocked", "next_action" => "fix_invalid_cases"}

  defp resume_policy(_preparation, _execution),
    do: %{"status" => "draft", "next_action" => "prepare"}

  defp checkpoint_digest(manifest) do
    # Retain the checkpoint v1 encoding of internal summaries. Batch identity
    # is checked separately against the original JSON before resumption.
    manifest
    |> Map.delete("checkpoint_digest")
    |> json_safe()
    |> digest_term()
  end

  defp verify_checkpoint_contract(%{
         "operator_task_batch_checkpoint_contract" => "kyuubiki.operator_task_batch_checkpoint/v1"
       }),
       do: :ok

  defp verify_checkpoint_contract(%{"operator_task_batch_checkpoint_contract" => contract}),
    do: {:error, {:invalid_operator_task_batch_checkpoint_contract, contract}}

  defp verify_checkpoint_contract(_checkpoint),
    do: {:error, :missing_operator_task_batch_checkpoint_contract}

  defp verify_field(checkpoint, field, expected) do
    case Map.fetch(checkpoint, field) do
      {:ok, ^expected} ->
        :ok

      {:ok, actual} ->
        {:error, {:operator_task_batch_checkpoint_mismatch, field, actual, expected}}

      :error ->
        {:error, {:missing_operator_task_batch_checkpoint_field, field}}
    end
  end

  defp target_case_ids(batch, _checkpoint, "execute"), do: all_case_ids(batch)
  defp target_case_ids(_batch, _checkpoint, "archive"), do: []

  defp target_case_ids(_batch, checkpoint, "retry_failed_cases") do
    checkpoint
    |> get_in(["execution", "failed_case_ids"])
    |> normalize_string_list()
  end

  defp target_case_ids(_batch, checkpoint, "resolve_blocked_cases") do
    checkpoint
    |> get_in(["execution", "blocked_readiness_case_ids"])
    |> normalize_string_list()
  end

  defp target_case_ids(_batch, checkpoint, "resolve_incomplete_cases") do
    checkpoint |> get_in(["execution", "incomplete_case_ids"]) |> normalize_string_list()
  end

  defp target_case_ids(_batch, _checkpoint, _next_action), do: []

  defp blocked_case_ids(batch, _checkpoint, "fix_invalid_cases"), do: all_case_ids(batch)

  defp blocked_case_ids(_batch, checkpoint, next_action)
       when next_action in ["resolve_blocked_cases", "resolve_incomplete_cases"] do
    checkpoint
    |> get_in(["execution", "blocked_readiness_case_ids"])
    |> normalize_string_list()
  end

  defp blocked_case_ids(_batch, _checkpoint, _next_action), do: []

  defp recovery_actions(checkpoint, next_action)
       when next_action in [
              "retry_failed_cases",
              "fix_invalid_cases",
              "resolve_blocked_cases",
              "resolve_incomplete_cases"
            ] do
    failures =
      checkpoint
      |> checkpoint_failure_receipts()
      |> Enum.map(&get_in(&1, ["recovery", "required_action"]))

    readiness =
      if get_in(checkpoint, ["execution", "recovery_verified"]) == true,
        do:
          normalize_string_list(get_in(checkpoint, ["execution", "readiness_recovery_actions"])),
        else: []

    normalize_string_list(failures ++ readiness)
  end

  defp recovery_actions(_checkpoint, _next_action), do: []

  defp checkpoint_failure_receipts(checkpoint) do
    receipts =
      case checkpoint["execution"] do
        %{"recovery_verified" => true} = execution -> execution["failure_receipts"]
        %{} -> []
        _ -> get_in(checkpoint, ["preparation", "failure_receipts"])
      end

    receipts |> List.wrap() |> Enum.filter(&is_map/1)
  end

  defp all_case_ids(batch) do
    batch
    |> case_index()
    |> Enum.map(&Map.get(&1, "case_id"))
    |> normalize_string_list()
  end

  defp normalize_string_list(values) when is_list(values) do
    values
    |> Enum.filter(&(is_binary(&1) and String.trim(&1) != ""))
    |> Enum.uniq()
  end

  defp normalize_string_list(_values), do: []
end
