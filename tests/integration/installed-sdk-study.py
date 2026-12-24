"""Run with an installed SDK, an isolated working directory and a disposable loopback service."""

import json
import math
from pathlib import Path
import sys
import time
import uuid

from kyuubiki_sdk.control_plane import ControlPlaneClient
from kyuubiki_sdk.errors import KyuubikiHttpError


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def record(path, data):
    with path.open("x", encoding="utf-8") as f:
        json.dump(data, f, allow_nan=False, indent=2)


def check_bar(result, p):
    stress = p["tip_force"] / p["area"]
    delta = stress * p["length"] / (1e9 * p["youngs_modulus_gpa"])
    for key, expected in (
        ("max_displacement", delta),
        ("max_stress", stress),
        ("total_strain_energy", 0.5 * delta * p["tip_force"]),
    ):
        require(math.isclose(result[key], expected, rel_tol=1e-9), f"analytic mismatch: {key}")


def prepare(c, name):
    intent = Path(name + ".json")
    require(not intent.exists(), "do not replay a prior save")
    nonce = uuid.uuid4().hex
    project = c.create_project({"name": "Axial study " + nonce, "request_id": "project-" + nonce})
    pid = project["project"]["project_id"]
    p = {"length": 1.0, "area": 0.01, "elements": 8, "youngs_modulus_gpa": 200, "tip_force": 1000}
    mid = c.create_model(pid, {"name": "Bar", "kind": "axial_bar_1d", "payload": p,
                               "request_id": "model-" + nonce})["model"]
    v1 = mid["latest_version_id"]
    new = {**p, "tip_force": 2000}
    key = "version-" + nonce
    record(intent, {"project": pid, "model": mid["model_id"], "base": v1, "request": key,
                    "original": p, "input": new})
    # Do not persist the returned version ID. A new process must reconcile the intent.
    c.create_model_version(mid["model_id"], v1, {
        "request_id": key, "name": "Revised", "payload": new, "kind": "axial_bar_1d",
    })
    print("Saved intent and revision; reply discarded", pid)


def recover(c, d):
    pid, mid = d["project"], d["model"]
    r = c.fetch_checkpoint("version", mid, d["request"])["checkpoint"]
    require(r["status"] == "committed", "outcome unknown or deleted; stop without replay")
    require((r["project_id"], r["model_id"]) == (pid, mid), "wrong checkpoint owner")
    v = c.fetch_model_version(r["version_id"])["version"]
    require(v["version_number"] == 2 and v["payload"] == d["input"], "wrong revision")
    require((v["project_id"], v["model_id"]) == (pid, mid), "version belongs to another model")
    return r["version_id"]


def run(c, name, d, vid):
    claim = Path(name + ".started")
    record(claim, {"version": vid})  # An ambiguous job submission must not be retried.
    try:
        c.create_model_version(d["model"], d["base"], {
            "request_id": "stale-" + d["request"], "payload": d["original"],
        })
    except KyuubikiHttpError as error:
        require(error.status_code == 409 and json.loads(error.body)["error"] == "checkpoint_superseded",
                "wrong conflict diagnostic")
    else:
        raise RuntimeError("stale save accepted")
    job = c.create_axial_bar_job({**d["input"], "model_version_id": vid, "project_id": d["project"]})["job"]
    record(Path(name + ".job"), {"id": job["job_id"]})
    deadline = time.monotonic() + 45
    while job["status"] in ("queued", "running") and time.monotonic() < deadline:
        time.sleep(0.15)
        job = c.fetch_job(job["job_id"])["job"]
    require(job["status"] == "completed", "solve not confirmed")
    print("Stale save refused; solved", job["job_id"], job["worker_id"])


def verify(c, name, d, vid):
    jid = json.loads(Path(name + ".job").read_text())["id"]
    job = c.fetch_job(jid)["job"]
    require(job["status"] == "completed" and job["job_id"] == jid, "job not complete")
    require(job["project_id"] == d["project"] and job["model_version_id"] == vid, "wrong binding")
    result = c.fetch_result(jid)["result"]
    check_bar(result, d["input"])
    b = c.fetch_project_bundle(d["project"])
    require(b["project"]["project_id"] == d["project"], "wrong project export")
    require([(m["model_id"], m["latest_version_id"]) for m in b["models"]] == [(d["model"], vid)],
            "unexpected model or active version")
    versions = sorted(b["model_versions"], key=lambda x: x["version_number"])
    require([(v["version_id"], v["payload"]) for v in versions] ==
            [(d["base"], d["original"]), (vid, d["input"])], "versions differ")
    require([(j["job_id"], j["model_version_id"]) for j in b["jobs"]] == [(jid, vid)], "job replay")
    require([(r["job_id"], r["result"]) for r in b["results"]] == [(jid, result)], "export mismatch")
    path = Path(name + ".python-export.json")
    record(path, b)
    require(json.loads(path.read_text()) == b, "export reopen failed")
    print("Reopened", path, vid, jid, job["worker_id"], result["max_displacement"])


if __name__ == "__main__":
    port, stage, owner = sys.argv[1:]
    require(10000 < int(port) <= 65535 and owner in ("python", "elixir"), "invalid trial")
    name = "bar-" + owner
    client = ControlPlaneClient(f"http://127.0.0.1:{int(port)}")
    if stage == "prepare" and owner == "python":
        prepare(client, name)
    else:
        data = json.loads(Path(name + ".json").read_text())
        revision = recover(client, data)
        if stage == "run" and owner == "python":
            run(client, name, data, revision)
        elif stage == "verify":
            verify(client, name, data, revision)
        else:
            raise ValueError("use prepare/run python or verify python|elixir")
