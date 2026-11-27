"""Offline audit of two cantilever_lab_pilot runs. No Agent or SDK required."""
import argparse
import hashlib
import json
import math
from fractions import Fraction
from pathlib import Path


CASES = {f"T{t}-F{i}": (t, f) for t in (3, 4)
         for i, f in enumerate((0.5, 1, 2), 1)}
POSITIONS = {"clamp": 0, "mid": 100, "tip": 200}  # mm from clamp
ABS_M, REL = 1e-12, 1e-9


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path, expected=None):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    if expected is not None:
        require(digest == expected, f"{path}: SHA-256 mismatch")
    return json.loads(data), digest


def run(root):
    manifest, digest = read(root / "predictions.json")
    rows = {r["case"]: r for r in manifest["rows"]}
    require(len(manifest["rows"]) == 6 and rows.keys() == CASES.keys(),
            f"{root}: wrong or duplicated case set")
    require(manifest["method"] == "solve_beam_1d" and
            (manifest["span_m"], manifest["width_m"], manifest["assumed_E_pa"])
            == (0.2, 0.02, 69e9), f"{root}: wrong study definition")
    cases = {}
    for case, (t, f) in CASES.items():
        row = rows[case]
        require((row["thickness_mm"], row["downward_force_n"]) == (t, f),
                f"{case}: wrong thickness or load")
        model, _ = read(root / f"{case}-input.json", row["input_sha256"])
        response, _ = read(root / f"{case}-result.json", row["result_sha256"])
        require(model.pop("job_id") == row["job_id"] == f"{manifest['run_id']}-{case}",
                f"{case}: wrong job")
        require(response["input"] == model, f"{case}: echoed model differs")
        nodes = response["nodes"]
        uy = {n["id"]: n["uy"] for n in nodes}
        require(len(nodes) == 3 and uy.keys() == POSITIONS.keys() and
                all(type(v) in (float, int) and math.isfinite(v) for v in uy.values()),
                f"{case}: incomplete or non-finite displacements")
        cases[case] = model, uy
    return manifest, digest, cases


def compare(local, remote):
    mac, mac_hash, a = run(local)
    linux, linux_hash, b = run(remote)
    require(mac["definition_sha256"] == linux["definition_sha256"], "different study runners")
    require(mac["run_id"] != linux["run_id"] and mac["agent_id"] != linux["agent_id"],
            "not two distinct Agent runs")
    rows = []
    for case, (t, f) in CASES.items():
        require(a[case][0] == b[case][0], f"{case}: different physical inputs")
        inertia = Fraction(20, 1000) * Fraction(t, 1000) ** 3 / 12
        for node, xmm in POSITIONS.items():
            x, length = Fraction(xmm, 1000), Fraction(200, 1000)
            # Closed form for the entire deflection curve; round only the reference.
            ref = float(-Fraction(f) * x**2 * (3*length-x) / (6*69_000_000_000*inertia))
            left, right = a[case][1][node], b[case][1][node]
            errors = {"mac_vs_linux": abs(left-right), "mac_vs_analytic": abs(left-ref),
                      "linux_vs_analytic": abs(right-ref)}
            rows.append({"case": case, "node": node, "local_m": left, "remote_m": right,
                         "analytic_m": ref, "abs_error_m": errors,
                         "passed": max(errors.values()) <= ABS_M + REL*abs(ref)})
    return {"units": "m", "absolute_tolerance_m": ABS_M, "relative_tolerance": REL,
            "manifest_sha256": {"local": mac_hash, "remote": linux_hash},
            "agent_ids": [mac["agent_id"], linux["agent_id"]],
            "run_ids": [mac["run_id"], linux["run_id"]], "rows": rows,
            "max_abs_error_m": {k: max(r["abs_error_m"][k] for r in rows)
                                for k in rows[0]["abs_error_m"]},
            "passed": all(r["passed"] for r in rows)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("mac_dir", "linux_dir", "new_report"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    report = compare(args.mac_dir, args.linux_dir)
    with args.new_report.open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2, allow_nan=False)
        out.write("\n")
    print(json.dumps({"passed": report["passed"], **report["max_abs_error_m"]}))
    raise SystemExit(0 if report["passed"] else 1)
