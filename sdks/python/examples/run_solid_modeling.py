"""Run an exported, trusted solid refinement plan without a GUI or JavaScript."""
import argparse
import json
import math
import os
import sys
from pathlib import Path

from kyuubiki_sdk import KyuubikiSession

GRAPHS = {"workflow.solid-tetra-adjacent-faces": ("P1", "solve.solid_tetra_3d"),
          "workflow.solid-tetra-p2-faces": ("P2", "solve.solid_tetra_p2")}

def run(session, plan):
    jobs = plan["jobs"]
    if plan["format"] != "kyuubiki.solid-refinement-jobs/v1" or not isinstance(jobs, list) or len(jobs) != 3:
        raise ValueError("Expected a three-level solid modeling plan")
    orders = []
    for task, counts in zip(jobs, [(8, 6), (27, 48), (125, 384)]):
        seed = task["input_artifacts"]["seed"]
        order, operator = GRAPHS.get(task["graph"]["id"], (None, None))
        solvers = [n.get("operator_id") for n in task["graph"]["nodes"] if n.get("kind") == "solve"]
        if (order is None or seed.get("element_order", "P1") != order or solvers != [operator]
                or (len(seed["nodes"]), len(seed["elements"])) != counts):
            raise ValueError("Unexpected workflow or refinement level")
        orders.append(order)
    if len(set(orders)) != 1:
        raise ValueError("A refinement series must use the same element order throughout")
    rows = []
    for task, n in zip(jobs, [1, 2, 4]):
        receipt = session.submit_workflow_graph_job(task["graph"], task["input_artifacts"])
        job_id = receipt["job"]["job_id"]
        print(f"Submitted {job_id}; inspect this job before retrying.", file=sys.stderr, flush=True)
        terminal = session.wait_for_job(job_id, poll_interval_s=0.3, timeout_s=60)["terminal"]
        if terminal["job"]["job_id"] != job_id or terminal["job"]["status"] != "completed":
            raise RuntimeError(f"No completed result for {job_id}")
        result = terminal["result"]["artifacts"]["output.result"]
        peak = result["max_displacement"]
        seed = task["input_artifacts"]["seed"]
        # Older P1-only agents did not emit element_order. Never infer P2.
        order = result.get("element_order", "P1")
        if (order != orders[0] or not math.isfinite(peak) or peak <= 0
                or len(result["nodes"]) != ((2*n+1)**3 if order == "P2" else len(seed["nodes"]))
                or len(result["elements"]) != len(seed["elements"])
                or (order == "P2" and not all(isinstance(cell, list) and len(cell) == 10 for cell in result["elements"]))):
            raise ValueError(f"Incomplete solid result for {job_id}")
        rows.append({"element_order": order, "nodes": len(result["nodes"]), "jobId": job_id, "peak_m": peak})
    return {"rows": rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plan", type=Path, help="trusted solid-refinement-jobs.json")
    args = parser.parse_args()
    client = KyuubikiSession.from_control_plane(os.getenv("KYUUBIKI_BASE_URL", "http://127.0.0.1:4000"),
                                               token=os.getenv("KYUUBIKI_TOKEN"))
    print(json.dumps(run(client, json.loads(args.plan.read_text(encoding="utf-8"))), allow_nan=False))
