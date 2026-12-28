"""Completion checks for synchronous model actions, not for raw RPC inspection."""

from collections.abc import Mapping
from typing import Any

from .model_plan_approval import _compute_canonical_json_digest

# Same projection as Orchestra.OperatorTaskBatchRun, not the run envelope.
_DIGEST_FIELDS = """
quality_execution_batch_contract operator_id task_count case_index tasks
source_plan_contract coupled_readiness optimization_hint repair_strategy
repair_focus sweep_enabled sweep_action sweep_blocking_reason source_ranking_complete
source_rejected_candidates selected_candidate_ready sweep_budget converged stability_result
expansion_enabled expansion_budget_ready metadata case_metadata
""".split()

_BLOCKED = "operator_task_execution_blocked: inspect retained execution_readiness.required_action"
_FAILED = "operator_task_execution_failed: inspect retained task receipt"
_PARTIAL = "operator_task_execution_partial: reconcile retained cases before resuming"
_EXECUTED_RUNTIMES = (
    "agent_native_builtin_executed",
    "agent_engine_solver_executed",
    "external_operator_package_executed",
)


class _Stop(Exception):
    pass


def _require(ok: bool, detail: str) -> None:
    if not ok:
        raise _Stop(f"operator_task_execution_receipt_invalid: {detail}")


def _object(value: Any) -> Mapping[str, Any]:
    _require(isinstance(value, Mapping), "expected an object")
    return value


def _nonempty(value: Any, field: str) -> str:
    _require(isinstance(value, str) and bool(value.strip()), f"missing {field}")
    return value


def _identity(task: Mapping[str, Any], row: Mapping[str, Any], *, batch: bool = False) -> None:
    expected = {
        "task_id": task.get("task_id"),
        "task_digest": _object(task.get("integrity")).get("task_digest"),
        "operator_id": _object(task.get("operator")).get("id"),
        "program_id": _object(task.get("execution_program")).get("program_id"),
    }
    for key, value in expected.items():
        _nonempty(value, key)
        if batch and key == "program_id" and key not in row:
            continue  # Local batch entries do not always publish program_id.
        _require(row.get(key) == value, f"{key} does not match submitted task")
    for key in ("provenance_receipt", "validation_receipt"):
        if key not in row:
            continue
        nested = _object(row[key])
        for field, value in expected.items():
            _require(nested.get(field, value) == value, f"{key}.{field} disagrees with task")
        _require(nested.get("digest_verified", True) is True, f"{key} did not verify task digest")
    if "admission_report" in row:
        report = _object(row["admission_report"])
        _require(
            report.get("accepted") is True
            and report.get("violations") == []
            and report.get("operator_id") == expected["operator_id"]
            and report.get("task_id") == expected["task_id"],
            "admission_report does not admit this task",
        )


def _success(row: Mapping[str, Any]) -> None:
    _require(row.get("requested_mode", "execute") == "execute", "not requested for execution")
    if "execution_runtime_status" in row:
        _require(
            row["execution_runtime_status"] in _EXECUTED_RUNTIMES,
            "runtime does not report execution",
        )
    _require(row.get("ok", True) is True, "unsuccessful receipt")
    for key in ("error", "error_code", "failure_receipt", "operator_task_failure_receipt", "blocked_stage"):
        _require(row.get(key) is None, f"success receipt also declares {key}")
    if "execution_readiness" not in row:
        return
    ready = _object(row["execution_readiness"])
    if ready.get("status") in ("blocked", "ready_for_package_resolution"):
        raise _Stop(_BLOCKED)
    _require(
        ready.get("status") == "executed"
        and ready.get("ready_to_dispatch") is True
        and ready.get("requested_mode", "execute") == "execute",
        "malformed or contradictory execution_readiness",
    )
    for key in ("blocking_stage", "blocking_reason", "blocking_owner", "required_action"):
        _require(ready.get(key) is None, f"executed readiness still declares {key}")


def _completed(task: Mapping[str, Any], row: Mapping[str, Any], *, batch: bool = False) -> None:
    field, expected = "status", "ok" if batch else "executed"
    while True:
        _identity(task, row, batch=batch)
        status = row.get(field)
        if status in (
            "blocked", "verified_pending_execution", "verified_pending_engine_execution",
            "ready_for_package_resolution",
        ):
            raise _Stop(_BLOCKED)
        if status in ("failed", "error", "cancelled"):
            raise _Stop(_FAILED)
        _require(status == expected, f"missing or unknown {field}")
        _success(row)
        result = row.get("result")
        _require(isinstance(result, Mapping), "success receipt has no result object")
        if batch or field == "operator_task_ir_status":
            _require("execution_readiness" in row, "missing execution_readiness")
        if "operator_task_ir_status" not in result and "execution_runtime_status" not in result:
            return
        row, batch = result, False
        field, expected = "operator_task_ir_status", "executed"


def _batch(batch: Mapping[str, Any], row: Mapping[str, Any]) -> None:
    _require(
        batch.get("quality_execution_batch_contract") == "kyuubiki.quality_execution_batch/v1"
        and row.get("operator_task_batch_execution_contract")
        == "kyuubiki.operator_task_batch_execution/v1",
        "unsupported batch execution contract",
    )
    tasks = batch.get("tasks")
    _require(isinstance(tasks, list) and bool(tasks), "submitted batch has no tasks")
    n = len(tasks)
    count = batch.get("task_count", n)
    _require(type(count) is int and count == n, "submitted batch task_count disagrees with tasks")
    fields = {key: batch[key] for key in _DIGEST_FIELDS if key in batch}
    digest = _compute_canonical_json_digest(fields).removeprefix("sha256:")
    _require(row.get("batch_digest") == digest, "batch_digest does not match submitted batch")
    _require(
        row.get("run_phase") == "execute" and row.get("digest_algorithm") == "sha256",
        "wrong batch phase or digest algorithm",
    )
    if row.get("status") == "partial":
        raise _Stop(_PARTIAL)
    if row.get("status") == "blocked":
        raise _Stop(_BLOCKED)
    if row.get("status") == "failed":
        raise _Stop(_FAILED)
    _require(row.get("status") == "executed", "batch does not report executed status")
    _success(row)
    for key in ("task_count", "attempted_count", "executed_count", "ok_count",
                "error_count", "blocked_count", "skipped_count"):
        wanted = 0 if key in ("error_count", "blocked_count", "skipped_count") else n
        _require(type(row.get(key)) is int and row[key] == wanted, f"incomplete batch {key}")
    readiness = _object(row.get("readiness_counts"))
    _require(
        type(readiness.get("executed")) is int and readiness == {"executed": n},
        "incomplete batch readiness_counts",
    )
    results = row.get("results")
    _require(isinstance(results, list) and len(results) == n, "incomplete batch results")
    pending = {}
    for entry in tasks:
        case = _nonempty(_object(entry).get("case_id"), "case_id")
        _require(case not in pending, "submitted batch repeats case_id")
        pending[case] = _object(entry.get("task_ir"))
    for entry in results:
        case = _nonempty(_object(entry).get("case_id"), "case_id")
        _require(case in pending, "unknown or repeated result case_id")
        _completed(pending.pop(case), entry, batch=True)
    for key in ("error_codes", "failed_case_ids", "skipped_case_ids"):
        _require(row.get(key) == [], f"completed batch requires empty {key}")
    _require(row.get("failure_receipts", []) == [], "completed batch contains failure_receipts")
    _require(row.get("error_code_counts") == {}, "completed batch requires empty error_code_counts")


def task_completion_error(action: str, payload: Mapping[str, Any], output: Any) -> str | None:
    """Return a bounded reason while leaving the original evidence with the caller."""
    try:
        if action == "operator_task_execute":
            _completed(_object(payload.get("task")), _object(output))
        elif action == "operator_task_batch_execute":
            _batch(_object(payload.get("batch")), _object(output))
    except _Stop as error:
        return str(error)
    return None
