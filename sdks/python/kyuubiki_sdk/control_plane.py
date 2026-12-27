from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request
from typing import Any
from urllib.error import HTTPError, URLError

from .auth import KyuubikiAuth
from .errors import KyuubikiHttpError, KyuubikiRpcError, KyuubikiTransportError
from .solver_catalog import JOB_PATHS as _FEM_JOB_PATHS, normalize_solve_kind


def _library_id(value: str, *, request: bool = False) -> str:
    pattern = r"[A-Za-z0-9_-]{16,128}" if request else r"[A-Za-z0-9_-]{1,160}"
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise ValueError("invalid request_id" if request else "invalid library id")
    return value


def _checkpoint_body(payload: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("expected a library record")
    _library_id(payload.get("request_id", ""), request=True)
    return payload


def _job_id(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,256}", value):
        raise KyuubikiRpcError("missing or invalid job identifier", "job_identity")
    return value


def _job_reply(reply: dict[str, Any], expected: str | None = None) -> dict[str, Any]:
    job = reply.get("job") if isinstance(reply, dict) else None
    actual = _job_id(job.get("job_id") if isinstance(job, dict) else None)
    if expected is not None and actual != expected:
        raise KyuubikiRpcError("job receipt does not match the request", "job_identity")
    return reply


def _result_reply(reply: dict[str, Any], expected: str) -> dict[str, Any]:
    if not isinstance(reply, dict) or reply.get("job_id") != expected:
        raise KyuubikiRpcError("result receipt does not match the request", "job_identity")
    return reply


class ControlPlaneClient:
    def __init__(
        self,
        base_url: str,
        token: str | None = None,
        auth: KyuubikiAuth | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.auth = auth if auth is not None else (KyuubikiAuth.access_token(token) if token else None)

    def _request(
        self,
        path: str,
        method: str = "GET",
        payload: dict[str, Any] | None = None,
        query: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        url = f"{self.base_url}{path}"
        if query:
            url = f"{url}?{urllib.parse.urlencode(query)}"
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(url, data=body, method=method)
        headers = {"Content-Type": "application/json"}
        if self.auth is not None:
            self.auth.apply(headers)
        for header_name, header_value in headers.items():
            request.add_header(header_name, header_value)
        try:
            with urllib.request.urlopen(request) as response:
                return json.loads(response.read().decode("utf-8"))
        except HTTPError as error:
            with error:
                body_text = error.read().decode("utf-8", errors="replace")
            raise KyuubikiHttpError(error.code, body_text) from error
        except URLError as error:
            raise KyuubikiTransportError(str(error.reason)) from error
    def health(self) -> dict[str, Any]:
        return self._request("/api/health")

    def protocol(self) -> dict[str, Any]:
        return self._request("/api/v1/protocol")

    def agents(self) -> dict[str, Any]:
        return self._request("/api/v1/protocol/agents")

    def list_projects(self) -> dict[str, Any]:
        return self._request("/api/v1/projects")

    def create_project(self, payload: dict[str, Any]) -> dict[str, Any]:
        """Supply a unique request_id before the first write; never guess one on retry."""
        return self._request("/api/v1/projects", method="POST", payload=_checkpoint_body(payload))

    def create_model(self, project_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request(
            f"/api/v1/projects/{_library_id(project_id)}/models",
            method="POST",
            payload=_checkpoint_body(payload),
        )

    def create_model_version(
        self, model_id: str, expected_version_id: str, payload: dict[str, Any]
    ) -> dict[str, Any]:
        """Append only after the exact base; never fall back to an unguarded append."""
        _checkpoint_body(payload)
        if payload.get("expected_version_id", expected_version_id) != expected_version_id:
            raise ValueError("conflicting expected_version_id")
        return self._request(
            f"/api/v1/models/{_library_id(model_id)}/versions/after/{_library_id(expected_version_id)}",
            method="POST",
            payload=payload,
        )

    def fetch_checkpoint(self, operation: str, parent_id: str, request_id: str) -> dict[str, Any]:
        """Read a save receipt without replay. Unknown does not authorize resubmission."""
        if operation not in ("model", "version"):
            raise ValueError("expected model or version checkpoint")
        return self._request(
            f"/api/v1/checkpoints/{operation}/{_library_id(parent_id)}/{_library_id(request_id, request=True)}"
        )

    def fetch_model_version(self, version_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/model-versions/{_library_id(version_id)}")

    def fetch_project_bundle(self, project_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/projects/{_library_id(project_id)}/bundle")

    def list_workflow_catalog(self) -> dict[str, Any]:
        return self._request("/api/v1/workflows/catalog")

    def fetch_workflow_catalog_workflow(self, workflow_id: str) -> dict[str, Any]:
        quoted_id = urllib.parse.quote(workflow_id, safe="")
        return self._request(f"/api/v1/workflows/catalog/{quoted_id}")

    def list_workflow_operators(self, query: dict[str, Any] | None = None) -> dict[str, Any]:
        return self._request("/api/v1/operators", query=query)

    def fetch_workflow_operator(self, operator_id: str) -> dict[str, Any]:
        quoted_id = urllib.parse.quote(operator_id, safe="")
        return self._request(f"/api/v1/operators/{quoted_id}")

    def prepare_operator_task(self, task_ir: dict[str, Any]) -> dict[str, Any]:
        return self._request("/api/v1/operator-tasks/prepare", "POST", {"task": task_ir})

    def execute_operator_task(self, task_ir: dict[str, Any]) -> dict[str, Any]:
        return self._request("/api/v1/operator-tasks/execute", "POST", {"task": task_ir})

    def prepare_operator_task_batch(self, batch: dict[str, Any]) -> dict[str, Any]:
        return self._request("/api/v1/operator-tasks/prepare-batch", "POST", {"batch": batch})

    def execute_operator_task_batch(self, batch: dict[str, Any]) -> dict[str, Any]:
        return self._request("/api/v1/operator-tasks/execute-batch", "POST", {"batch": batch})

    def checkpoint_operator_task_batch(
        self,
        batch: dict[str, Any],
        preparation: dict[str, Any] | None = None,
        execution: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"batch": batch}
        if preparation is not None:
            payload["preparation"] = preparation
        if execution is not None:
            payload["execution"] = execution
        return self._request("/api/v1/operator-tasks/checkpoint-batch", "POST", payload)

    def verify_operator_task_batch_checkpoint(
        self,
        batch: dict[str, Any],
        checkpoint: dict[str, Any],
    ) -> dict[str, Any]:
        return self._request(
            "/api/v1/operator-tasks/verify-checkpoint-batch",
            "POST",
            {"batch": batch, "checkpoint": checkpoint},
        )

    def plan_operator_task_batch_resume(
        self,
        batch: dict[str, Any],
        checkpoint: dict[str, Any],
    ) -> dict[str, Any]:
        return self._request(
            "/api/v1/operator-tasks/resume-plan-batch",
            "POST",
            {"batch": batch, "checkpoint": checkpoint},
        )

    def submit_fem_job(self, solve_kind: str, payload: dict[str, Any]) -> dict[str, Any]:
        normalized = normalize_solve_kind(solve_kind)
        path = _FEM_JOB_PATHS.get(normalized)
        if path is None:
            raise ValueError(f"unsupported solve kind: {solve_kind}")
        return _job_reply(self._request(path, "POST", payload))

    def create_axial_bar_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.submit_fem_job("bar_1d", payload)

    def create_truss_2d_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.submit_fem_job("truss_2d", payload)

    def create_truss_3d_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.submit_fem_job("truss_3d", payload)

    def create_plane_triangle_2d_job(self, payload: dict[str, Any]) -> dict[str, Any]:
        return self.submit_fem_job("plane_triangle_2d", payload)

    def submit_workflow_catalog_job(
        self,
        workflow_id: str,
        input_artifacts: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        reply = self._request(
            f"/api/v1/workflows/catalog/{workflow_id}/jobs",
            "POST",
            {"input_artifacts": input_artifacts or {}},
        )
        return _job_reply(reply)

    def submit_workflow_graph_job(
        self,
        graph: dict[str, Any],
        input_artifacts: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        reply = self._request(
            "/api/v1/workflows/graph/jobs",
            "POST",
            {"graph": graph, "input_artifacts": input_artifacts or {}},
        )
        return _job_reply(reply)

    def fetch_job(self, job_id: str) -> dict[str, Any]:
        return _job_reply(self._request(f"/api/v1/jobs/{_job_id(job_id)}"), job_id)

    def list_jobs(self) -> dict[str, Any]:
        return self._request("/api/v1/jobs")

    def update_job(self, job_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        return self._request(f"/api/v1/jobs/{job_id}", "PATCH", payload)

    def cancel_job(self, job_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/jobs/{job_id}/cancel", "POST")

    def delete_job(self, job_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/jobs/{job_id}", "DELETE")

    def list_results(self) -> dict[str, Any]:
        return self._request("/api/v1/results")

    def fetch_result(self, job_id: str) -> dict[str, Any]:
        reply = _result_reply(self._request(f"/api/v1/results/{_job_id(job_id)}"), job_id)
        if not isinstance(reply.get("result"), dict):
            raise KyuubikiRpcError("missing or invalid result object", "result_shape")
        return reply

    def fetch_result_chunk(
        self,
        job_id: str,
        kind: str,
        *,
        offset: int | None = None,
        limit: int | None = None,
    ) -> dict[str, Any]:
        query: dict[str, Any] = {}
        if offset is not None:
            query["offset"] = offset
        if limit is not None:
            query["limit"] = limit
        reply = self._request(f"/api/v1/results/{_job_id(job_id)}/chunks/{kind}", query=query or None)
        _result_reply(reply, job_id)
        total = reply.get("total")
        items = reply.get("items")
        size = max(1, 200 if limit is None else limit)
        start = offset if offset is not None else 0
        if (
            reply.get("kind") != kind
            or any(type(reply.get(key)) is not int for key in ("offset", "limit", "total", "returned"))
            or not isinstance(items, list)
            or total < 0
            or reply["offset"] != min(start, total)
            or reply["limit"] != size
            or reply["returned"] != len(items)
            or len(items) != min(size, total - reply["offset"])
        ):
            raise KyuubikiRpcError("inconsistent result page", "result_shape")
        return reply

    def update_result(self, job_id: str, result: dict[str, Any]) -> dict[str, Any]:
        return self._request(f"/api/v1/results/{job_id}", "PATCH", {"result": result})

    def delete_result(self, job_id: str) -> dict[str, Any]:
        return self._request(f"/api/v1/results/{job_id}", "DELETE")

    def export_database(self) -> dict[str, Any]:
        return self._request("/api/v1/export/database")

    def export_security_events(self, query: dict[str, Any] | None = None) -> dict[str, Any]:
        return self._request("/api/v1/export/security-events", query=query)

    def export_security_events_csv(self, query: dict[str, Any] | None = None) -> str:
        url = f"{self.base_url}/api/v1/export/security-events.csv"
        if query:
            url = f"{url}?{urllib.parse.urlencode(query)}"
        request = urllib.request.Request(url, method="GET")
        headers = {"Content-Type": "application/json"}
        if self.auth is not None:
            self.auth.apply(headers)
        for header_name, header_value in headers.items():
            request.add_header(header_name, header_value)
        try:
            with urllib.request.urlopen(request) as response:
                return response.read().decode("utf-8")
        except HTTPError as error:
            with error:
                body_text = error.read().decode("utf-8", errors="replace")
            raise KyuubikiHttpError(error.code, body_text) from error
        except URLError as error:
            raise KyuubikiTransportError(str(error.reason)) from error
