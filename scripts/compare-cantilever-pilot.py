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
FIELD_UNITS = {"max_moment": "N m", "max_stress": "Pa", "total_strain_energy": "J"}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    return json.loads(data), digest


def verified(path, expected):
    value, digest = read(path)
    require(digest == expected, f"{path}: SHA-256 mismatch")
    return value


def finite(v):
    return type(v) in (int, float) and math.isfinite(v)


def nominal_model(model, t, f, case):
    """Validate the submitted SI model independently of the SDK and the other host."""
    nodes, elements = model["nodes"], model["elements"]
    require(model.keys() == {"nodes", "elements"} and len(nodes) == 3 and len(elements) == 2,
            f"{case}: unexpected nominal model shape")
    for i, (node_id, xmm) in enumerate(POSITIONS.items()):
        n = nodes[i]
        require(n.keys() == {"id", "x", "fix_y", "fix_rz", "load_y", "moment_z"}
                and n["id"] == node_id and n["fix_y"] is (i == 0) and n["fix_rz"] is (i == 0)
                and all(finite(n[k]) for k in ("x", "load_y", "moment_z"))
                and (n["x"], n["load_y"], n["moment_z"]) == (xmm/1000, -f if i == 2 else 0, 0),
                f"{case}: wrong SI position, restraint or load at {node_id}")
    width, thick = Fraction(20, 1000), Fraction(t, 1000)
    section = {"moment_of_inertia": width*thick**3/12, "section_modulus": width*thick**2/6}
    for i, e in enumerate(elements):
        require(e.keys() == {"id", "node_i", "node_j", "youngs_modulus", "distributed_load_y", *section}
                and e["id"] == f"span-{i}" and all(type(e[k]) is int for k in ("node_i", "node_j"))
                and (e["node_i"], e["node_j"]) == (i, i+1)
                and finite(e["distributed_load_y"]) and e["distributed_load_y"] == 0
                and e["youngs_modulus"] == 69_000_000_000
                and all(finite(e[k]) and math.isclose(e[k], float(v), rel_tol=1e-14)
                        for k, v in section.items()), f"{case}: wrong SI section, material or connectivity at span-{i}")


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
        model = verified(root / f"{case}-input.json", row["input_sha256"])
        response = verified(root / f"{case}-result.json", row["result_sha256"])
        require(model.pop("job_id") == row["job_id"] == f"{manifest['run_id']}-{case}",
                f"{case}: wrong job")
        nominal_model(model, t, f, case)
        nominal_model(response["input"], t, f, case)
        require(response["input"] == model, f"{case}: echoed model differs")
        nodes = response["nodes"]
        uy = {n["id"]: n["uy"] for n in nodes}
        require(len(nodes) == 3 and uy.keys() == POSITIONS.keys() and
                all(finite(n["uy"]) and finite(n["x"]) and n["x"] == POSITIONS[n["id"]]/1000
                    for n in nodes), f"{case}: incomplete or misplaced displacement")
        fields = {k: response[k] for k in FIELD_UNITS}
        require(all(finite(v) for v in fields.values()), f"{case}: non-finite mechanical result")
        cases[case] = model, uy, fields
    return manifest, digest, cases


def compare(local, remote):
    mac, mac_hash, a = run(local)
    linux, linux_hash, b = run(remote)
    require(mac["definition_sha256"] == linux["definition_sha256"], "different study runners")
    require(mac["run_id"] != linux["run_id"] and mac["agent_id"] != linux["agent_id"],
            "not two distinct Agent runs")
    rows, mechanics = [], []
    for case, (t, f) in CASES.items():
        require(a[case][0] == b[case][0], f"{case}: different physical inputs")
        inertia = Fraction(20, 1000) * Fraction(t, 1000) ** 3 / 12
        length, load = Fraction(200, 1000), Fraction(f)
        for node, xmm in POSITIONS.items():
            x = Fraction(xmm, 1000)
            # Closed form for the entire deflection curve; round only the reference.
            ref = float(-load * x**2 * (3*length-x) / (6*69_000_000_000*inertia))
            left, right = a[case][1][node], b[case][1][node]
            errors = {"mac_vs_linux": abs(left-right), "mac_vs_analytic": abs(left-ref),
                      "linux_vs_analytic": abs(right-ref)}
            rows.append({"case": case, "node": node, "local_m": left, "remote_m": right,
                         "analytic_m": ref, "abs_error_m": errors,
                         "passed": max(errors.values()) <= ABS_M + REL*abs(ref)})
        refs = {"max_moment": load*length, "max_stress": load*length*Fraction(t, 2000)/inertia,
                "total_strain_energy": load**2*length**3/(6*69_000_000_000*inertia)}
        for k, exact in refs.items():
            ref, left, right = float(exact), a[case][2][k], b[case][2][k]
            mechanics.append({"case": case, "quantity": k, "unit": FIELD_UNITS[k], "analytic": ref,
                              "mac": left, "linux": right,
                              "passed": max(abs(left-ref), abs(right-ref), abs(left-right)) <= REL*ref})
    return {"units": "m", "absolute_tolerance_m": ABS_M, "relative_tolerance": REL,
            "manifest_sha256": {"local": mac_hash, "remote": linux_hash},
            "agent_ids": [mac["agent_id"], linux["agent_id"]],
            "run_ids": [mac["run_id"], linux["run_id"]], "rows": rows,
            "max_abs_error_m": {k: max(r["abs_error_m"][k] for r in rows)
                                for k in rows[0]["abs_error_m"]},
            "mechanical_relative_tolerance": REL, "mechanics": mechanics,
            "passed": all(r["passed"] for r in rows + mechanics)}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("mac_dir", "linux_dir", "new_report"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    report = compare(args.mac_dir, args.linux_dir)
    with args.new_report.open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2, allow_nan=False)
        out.write("\n")
    print(json.dumps({"passed": report["passed"], **report["max_abs_error_m"],
                      "failed_mechanics": [f"{r['case']}:{r['quantity']}" for r in report["mechanics"]
                                           if not r["passed"]]}))
    raise SystemExit(0 if report["passed"] else 1)
