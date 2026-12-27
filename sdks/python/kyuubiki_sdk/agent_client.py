from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Any

from .errors import KyuubikiRpcError, KyuubikiSdkError, classify_error
from .session import KyuubikiSession
from .workflow_results import (
    build_workflow_output_manifest,
    normalize_workflow_progression,
    normalize_workflow_runtime,
    validate_workflow_result_against_graph,
)


@dataclass(frozen=True)
class KyuubikiRetryPolicy:
    max_attempts: int = 3
    retry_on: tuple[str, ...] = ("timeout", "transport")
    backoff_s: float = 1.0
    backoff_multiplier: float = 2.0


class KyuubikiAgentClient:
    def __init__(self, session: KyuubikiSession) -> None:
        self.session = session

    def run_study(
        self,
        solve_kind: str,
        payload: dict[str, Any],
        *,
        poll_interval_s: float = 1.0,
        timeout_s: float = 300.0,
        include_result: bool = True,
    ) -> dict[str, Any]:
        outcome = self.session.submit_and_wait(
            solve_kind,
            payload,
            poll_interval_s=poll_interval_s,
            timeout_s=timeout_s,
        )
        return self._build_run_outcome(outcome, include_result=include_result)

    def run_workflow_catalog(
        self,
        workflow_id: str,
        input_artifacts: dict[str, Any] | None = None,
        *,
        graph: dict[str, Any] | None = None,
        poll_interval_s: float = 1.0,
        timeout_s: float = 300.0,
        include_result: bool = True,
    ) -> dict[str, Any]:
        resolved_graph = graph or self._fetch_workflow_catalog_graph(workflow_id)
        outcome = self.session.submit_workflow_catalog_and_wait(
            workflow_id,
            input_artifacts,
            poll_interval_s=poll_interval_s,
            timeout_s=timeout_s,
        )
        return self._build_run_outcome(
            outcome,
            include_result=include_result,
            workflow_graph=resolved_graph,
        )

    def run_workflow_graph(
        self,
        graph: dict[str, Any],
        input_artifacts: dict[str, Any] | None = None,
        *,
        poll_interval_s: float = 1.0,
        timeout_s: float = 300.0,
        include_result: bool = True,
    ) -> dict[str, Any]:
        outcome = self.session.submit_workflow_graph_and_wait(
            graph,
            input_artifacts,
            poll_interval_s=poll_interval_s,
            timeout_s=timeout_s,
        )
        return self._build_run_outcome(
            outcome,
            include_result=include_result,
            workflow_graph=graph,
        )

    def _build_run_outcome(
        self,
        outcome: dict[str, Any],
        *,
        include_result: bool,
        workflow_graph: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        terminal = outcome["terminal"]
        job = terminal.get("job", {})
        result = None
        output_manifest = None
        validated_outputs = None
        workflow_runtime = None
        workflow_progression = None
        if include_result and job.get("status") == "completed" and self.session.control_plane is not None:
            result = self.session.control_plane.fetch_result(job["job_id"])
            workflow_runtime = normalize_workflow_runtime(result)
            workflow_progression = normalize_workflow_progression(
                outcome["history"],
                result,
            )
            if workflow_graph is not None:
                output_manifest = build_workflow_output_manifest(workflow_graph)
                validated_outputs = validate_workflow_result_against_graph(
                    workflow_graph,
                    result,
                )
        return {
            "submitted": outcome["submitted"],
            "terminal": terminal,
            "history": outcome["history"],
            "result": result,
            "workflow_runtime": workflow_runtime,
            "workflow_progression": workflow_progression,
            "output_manifest": output_manifest,
            "validated_outputs": validated_outputs,
        }

    def fetch_job_bundle(self, job_id: str, *, include_result: bool = True) -> dict[str, Any]:
        if self.session.control_plane is None:
            raise RuntimeError("control plane client is not configured")
        job = self.session.control_plane.fetch_job(job_id)
        result = self.session.control_plane.fetch_result(job_id) if include_result else None
        return {"job": job, "result": result}

    def run_study_with_retry(
        self,
        solve_kind: str,
        payload: dict[str, Any],
        *,
        retry_policy: KyuubikiRetryPolicy | None = None,
        poll_interval_s: float = 1.0,
        timeout_s: float = 300.0,
        include_result: bool = True,
    ) -> dict[str, Any]:
        """Submit once. Only reads of the confirmed job share the retry budget."""
        policy = retry_policy or KyuubikiRetryPolicy()
        if not isinstance(policy.max_attempts, int) or policy.max_attempts < 1:
            raise ValueError("max_attempts must be positive")
        attempts: list[dict[str, Any]] = []
        delay_s = policy.backoff_s
        submitted = self.session.submit_job(solve_kind, payload)
        job_id = submitted["job"]["job_id"]
        waited = None

        for attempt_index in range(1, policy.max_attempts + 1):
            try:
                if waited is None:
                    waited = self.session.wait_for_job(
                        job_id, poll_interval_s=poll_interval_s, timeout_s=timeout_s
                    )
                outcome = self._build_run_outcome(
                    {**waited, "submitted": submitted}, include_result=include_result
                )
                return {
                    **outcome,
                    "attempt_count": attempt_index,
                    "attempts": attempts,
                }
            except KyuubikiSdkError as error:
                if isinstance(error, KyuubikiRpcError) and error.code in ("job_identity", "result_shape"):
                    raise
                classification = self.classify_failure(error=error)
                attempts.append(
                    {
                        "attempt": attempt_index,
                        "classification": classification,
                        "message": str(error),
                    }
                )
                if attempt_index >= policy.max_attempts or classification not in policy.retry_on:
                    raise
                time.sleep(delay_s)
                delay_s *= policy.backoff_multiplier

        raise RuntimeError("retry loop exited unexpectedly")

    def browse_result_chunks(
        self,
        job_id: str,
        kind: str,
        *,
        offset: int = 0,
        limit: int = 500,
    ) -> dict[str, Any]:
        if self.session.control_plane is None:
            raise RuntimeError("control plane client is not configured")
        return self.session.control_plane.fetch_result_chunk(
            job_id,
            kind,
            offset=offset,
            limit=limit,
        )

    def iter_result_chunks(
        self,
        job_id: str,
        kind: str,
        *,
        page_size: int = 500,
        start_offset: int = 0,
        max_pages: int | None = None,
    ):
        offset = start_offset
        pages = 0
        total = None
        while max_pages is None or pages < max_pages:
            page = self.browse_result_chunks(job_id, kind, offset=offset, limit=page_size)
            if total is not None and page["total"] != total:
                raise KyuubikiRpcError("result total changed during scan", "result_shape")
            total = page["total"]
            offset += page["returned"]
            pages += 1
            yield page
            if offset >= total:
                return

    def classify_failure(
        self,
        *,
        error: Exception | None = None,
        terminal: dict[str, Any] | None = None,
    ) -> str:
        if error is not None:
            return classify_error(error)

        if terminal is not None:
            status = terminal.get("job", {}).get("status")
            if status == "completed":
                return "completed"
            if status == "failed":
                return "failed"
            if status == "cancelled":
                return "cancelled"
            return "pending"

        return "unknown"

    def _fetch_workflow_catalog_graph(self, workflow_id: str) -> dict[str, Any] | None:
        if self.session.control_plane is None:
            return None
        descriptor = self.session.control_plane.fetch_workflow_catalog_workflow(workflow_id)
        workflow = descriptor.get("workflow")
        if isinstance(workflow, dict) and isinstance(workflow.get("graph"), dict):
            return workflow["graph"]
        return None
