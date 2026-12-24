"""Cross-read disposable installed-sdk-study artifacts. No SDK, service or network needed."""

import json
from hashlib import sha256
from math import isclose
from pathlib import Path
import sys

CASES = {
    "python": (1.0, 0.01, 8, 200, 1000, 2000),
    "elixir": (2.0, 0.002, 6, 70, 40, 140),
}


def check(condition, field):
    if not condition:
        raise ValueError(f"mismatched installed study: {field}")


def close(actual, expected, field):
    check(not isinstance(actual, bool) and isclose(actual, expected, rel_tol=1e-9), field)


def read(path):
    return json.loads(path.read_bytes())


def digest(obj):
    return sha256(json.dumps(obj, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def verify(root, owner):
    def file(suffix):
        return root / f"bar-{owner}.{suffix}"

    receipt = read(file("json"))
    revision = read(file("started"))["version"]
    job_id = read(file("job"))["id"]
    readers = {}
    bundle = None
    for reader in CASES:
        raw = file(f"{reader}-export.json").read_bytes()
        export = json.loads(raw)
        when = export.pop("exported_at")
        check(isinstance(when, str) and when.endswith("Z"), "export time")
        readers[reader] = {"sha256": sha256(raw).hexdigest(), "exported_at": when}
        if bundle is None:
            bundle = export
        else:
            check(export == bundle, "independent export content")

    pid, mid, base = receipt["project"], receipt["model"], receipt["base"]
    check(len({pid, mid, base, revision, job_id}) == 5, "distinct identities")
    check(bundle["project"]["project_id"] == pid, "project")
    check(bundle["active_model_id"] == mid and bundle["active_version_id"] == revision, "selection")
    model, = bundle["models"]
    check(model["project_id"] == pid and model["model_id"] == mid, "model")
    check(model["latest_version_id"] == revision and model["latest_version_number"] == 2, "head")
    length, area, count, gpa, initial, final = CASES[owner]
    payload = dict(length=length, area=area, elements=count, youngs_modulus_gpa=gpa, tip_force=final)
    check(receipt["input"] == model["payload"] == payload, "updated input")
    check(receipt["original"] == dict(payload, tip_force=initial), "initial input")
    versions = sorted(bundle["model_versions"], key=lambda v: v["version_number"])
    check(len(versions) == 2, "version count")
    for version, (number, key, expected) in zip(versions, [
        (1, base, receipt["original"]), (2, revision, payload),
    ]):
        check(version["project_id"] == pid and version["model_id"] == mid, "version owner")
        check(version["kind"] == "axial_bar_1d" and version["payload"] == expected, "version data")
        check((version["version_number"], version["version_id"]) == (number, key), "version identity")

    job, = bundle["jobs"]
    row, = bundle["results"]
    check(job["status"] == "completed" and job["has_result"] is True, "terminal status")
    check(job["job_id"] == row["job_id"] == job_id, "result owner")
    check((job["project_id"], job["model_version_id"]) == (pid, revision), "job input binding")
    check(job["worker_id"].startswith("rust-agent-rpc@"), "worker")
    result = row["result"]
    modulus = gpa * 1e9
    check(result["input"] == dict(length=length, area=area, elements=count,
                                   youngs_modulus=modulus, tip_force=final), "actual solver input")
    stress = final / area
    strain = stress / modulus
    displacement = strain * length
    for key, value in dict(
        max_displacement=displacement, tip_displacement=displacement, max_stress=stress,
        reaction_force=-final, total_strain_energy=0.5 * displacement * final,
        max_strain_energy_density=0.5 * stress * strain,
    ).items():
        close(result[key], value, key)

    check(len(result["nodes"]) == count + 1 and len(result["elements"]) == count, "mesh size")
    for i, node in enumerate(result["nodes"]):
        check(node["index"] == i, "node order")
        close(node["x"], i * length / count, "node position")
        close(node["displacement"], strain * node["x"], "node displacement")
    for i, element in enumerate(result["elements"]):
        check(element["index"] == i, "element order")
        for key, expected in dict(x1=i * length / count, x2=(i+1) * length / count,
                                  stress=stress, axial_force=final, strain=strain,
                                  strain_energy_density=0.5 * stress * strain).items():
            close(element[key], expected, key)

    return {
        "project": pid, "model": mid, "base": base, "revision": revision, "job": job_id,
        "worker": job["worker_id"], "status": job["status"], "initial_force_N": initial,
        "job_count": len(bundle["jobs"]), "version_count": len(versions), "input_si": result["input"],
        "max_displacement_m": result["max_displacement"], "max_stress_Pa": result["max_stress"],
        "energy_J": result["total_strain_energy"], "reaction_N": result["reaction_force"],
        "readers": readers, "bundle_except_export_time_sha256": digest(bundle),
        "solver_result_sha256": digest(result),
    }


def compare(mac, linux):
    runs = {platform: {owner: verify(root, owner) for owner in CASES}
            for platform, root in [("macos", mac), ("linux", linux)]}
    for identity in ("project", "model", "revision", "job"):
        check(len({study[identity] for host in runs.values() for study in host.values()}) == 4,
              f"reused {identity}")
    for owner in CASES:
        a, b = runs["macos"][owner], runs["linux"][owner]
        check(a["input_si"] == b["input_si"], "cross-host input")
        for key in ("max_displacement_m", "max_stress_Pa", "reaction_N", "energy_J"):
            close(a[key], b[key], f"cross-host {key}")
    return runs


if __name__ == "__main__":
    macos_root, linux_root = map(Path, sys.argv[1:])
    print(json.dumps(compare(macos_root, linux_root), indent=2, allow_nan=False))
