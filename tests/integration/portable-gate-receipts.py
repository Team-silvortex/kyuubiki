"""Test-only: collect independent SDK receipts, not a Python policy evaluator."""
import json
import sys

from kyuubiki_sdk import KyuubikiRpcError, KyuubikiSession


def collect(port, suite):
    if not 1024 < port < 65536 or port in (3000, 4000, 5001, 5002):
        raise ValueError("expected a disposable loopback server")
    pairs, cases = suite["workflows"], suite["program"]["cases"]
    if suite["schema_version"] != "kyuubiki.workflow-regression-suite/v1" or not 1 <= len(pairs) * len(cases) <= 6:
        raise ValueError("unexpected test suite")
    session = KyuubikiSession.from_control_plane(f"http://127.0.0.1:{port}")
    seen = set()
    receipts = []
    for index, pair in enumerate(pairs):
        for case in cases:
            for side in ("before", "after"):
                graph = pair[side]
                submitted = session.submit_workflow_graph_job(graph, case["inputs"])
                job_id = submitted["job"]["job_id"]
                if job_id in seen:
                    raise ValueError("duplicate job receipt")
                seen.add(job_id)
                terminal = session.wait_for_job(job_id, poll_interval_s=0.1, timeout_s=15)["terminal"]
                status = terminal["job"]["status"]
                if status == "completed":
                    saved = session.control_plane.fetch_result(job_id)["result"]
                    if saved["workflow_id"] != graph["id"] or saved != terminal.get("result"):
                        raise ValueError("result readback mismatch")
                elif status != "failed":
                    raise ValueError("indeterminate terminal state")
                receipts.append({"index": index, "name": case["name"], "side": side,
                                 "id": job_id, "status": status, "workflow_id": graph["id"]})
    return receipts


if __name__ == "__main__":
    try:
        print(json.dumps(collect(int(sys.argv[1]), json.load(sys.stdin)), allow_nan=False))
    except KyuubikiRpcError as error:
        if error.code != "job_identity":
            raise
        sys.exit("job_identity")
