"""Run an exported, trusted solid refinement plan without a GUI or JavaScript."""
import argparse
import json
import math
import os
import sys
from pathlib import Path

from kyuubiki_sdk import KyuubikiSession


def run(session, plan):
    jobs = plan["jobs"]
    if plan["format"] != "kyuubiki.solid-refinement-jobs/v1" or not isinstance(jobs, list) or len(jobs) != 3:
        raise ValueError("Expected a three-level solid modeling plan")
    for task, counts in zip(jobs, [(8, 6), (27, 48), (125, 384)]):
        seed = task["input_artifacts"]["seed"]
        if task["graph"]["id"] != "workflow.solid-tetra-adjacent-faces" or (
            len(seed["nodes"]), len(seed["elements"])
        ) != counts:
            raise ValueError("Unexpected workflow or refinement level")
    rows = []
    for task in jobs:
        receipt = session.submit_workflow_graph_job(task["graph"], task["input_artifacts"])
        job_id = receipt["job"]["job_id"]
        print(f"Submitted {job_id}; inspect this job before retrying.", file=sys.stderr, flush=True)
        terminal = session.wait_for_job(job_id, poll_interval_s=0.3, timeout_s=60)["terminal"]
        if terminal["job"]["job_id"] != job_id or terminal["job"]["status"] != "completed":
            raise RuntimeError(f"No completed result for {job_id}")
        result = terminal["result"]["artifacts"]["output.result"]
        peak = result["max_displacement"]
        seed = task["input_artifacts"]["seed"]
        if (not math.isfinite(peak) or peak <= 0 or len(result["nodes"]) != len(seed["nodes"])
                or len(result["elements"]) != len(seed["elements"])):
            raise ValueError(f"Incomplete solid result for {job_id}")
        rows.append({"nodes": len(seed["nodes"]), "jobId": job_id, "peak_m": peak})
    return {"rows": rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path, help="trusted solid-refinement-jobs.json")
    args = parser.parse_args()
    client = KyuubikiSession.from_control_plane(os.getenv("KYUUBIKI_BASE_URL", "http://127.0.0.1:4000"),
                                               token=os.getenv("KYUUBIKI_TOKEN"))
    print(json.dumps(run(client, json.loads(args.plan.read_text(encoding="utf-8"))), allow_nan=False))
