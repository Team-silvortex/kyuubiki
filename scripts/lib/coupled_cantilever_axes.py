"""One-axis-at-a-time sensitivity on the same load, mesh grading and geometry.

W is a block multiplier, D is the number of cells in the half-depth. A change
between meshes is a sensitivity diagnostic, never a bound on discretization error.
"""
import json
from collections import Counter, defaultdict

from .coupled_cantilever import LIMITS, Section, envelope, violations
from .coupled_cantilever_grid import require
from .coupled_cantilever_solid import (
    READOUT, check_projection, disposition, evidence, sweep_rows, validate, worst_case,
)

MESHES = {
    "base32": (32, 2, 2), "section32": (32, 3, 3),
    "base64": (64, 2, 2), "width64": (64, 3, 2), "depth64": (64, 2, 3),
    "base96": (96, 2, 2), "base128": (128, 2, 2),
}
PAIRS = {
    "length32_64": ("base32", "base64"), "length64_96": ("base64", "base96"),
    "length96_128": ("base96", "base128"), "width64": ("base64", "width64"),
    "depth64": ("base64", "depth64"), "section32": ("base32", "section32"),
}
JOINT_MESHES = {
    **MESHES, "joint64": (64, 3, 3), "width96": (96, 3, 2),
    "depth96": (96, 2, 3), "width128": (128, 3, 2),
}
JOINT_PAIRS = {
    **PAIRS, "section64": ("base64", "joint64"), "length_at_3x3": ("section32", "joint64"),
    "width96": ("base96", "width96"), "depth96": ("base96", "depth96"),
    "width128": ("base128", "width128"), "length_at_3x2": ("width96", "width128"),
}


def read_axes(paths, meshes=MESHES):
    configs = {v: k for k, v in meshes.items()}
    rows, builds, inputs = defaultdict(dict), {}, set()
    for path in paths:
        doc = json.loads(path.read_bytes())
        n, d, quarter, graded, nu, shoulder = evidence(doc, builds, False, directional=True)
        w = doc.get("width_factor", d)
        key = configs.get((n, w, d))
        require(key and quarter and graded and shoulder and nu == .27 and doc["rows"]
                and doc.get("thermal_readout") == READOUT, "wrong directional series")
        for row in doc["rows"]:
            s = validate(row, n, d, quarter, width=w)
            check_projection(s, row, quarter, READOUT)
            require(key not in rows[s] and row["input_sha256"] not in inputs,
                    "duplicate directional case or input")
            inputs.add(row["input_sha256"])
            rows[s][key] = row
    require(rows and all(set(items) == set(meshes) for items in rows.values()),
            "incomplete directional series")
    return rows, builds


def compare_repeat(rows, builds, paths, meshes=MESHES):
    """Require a complete ladder for every section selected for exact replay."""
    repeated, other = read_axes(paths, meshes)
    require(len(builds) == len(other) == 1 and builds.keys().isdisjoint(other),
            "expected two distinct platforms for the directional repeat")
    require(repeated.keys() <= rows.keys(), "unknown directional repeat section")
    for s, meshes in repeated.items():
        for name, row in meshes.items():
            # Preserve signed zero and JSON number types. The enclosing records
            # contain intentionally different build IDs, times and Agent names.
            expected = rows[s][name]
            require(json.dumps(row, sort_keys=True, allow_nan=False) ==
                    json.dumps(expected, sort_keys=True, allow_nan=False),
                    f"directional repeat mismatch: {s.label()} {name}")
    return {
        "builds": other, "sections": sorted(s.label() for s in repeated),
        "identical_rows": sum(map(len, repeated.values())),
    }


def inspect_axes(paths, tiers, scales, repeat=None, *, joint=False, corners=()):
    require(len(scales) == 1, "expected simultaneous extras")
    require(joint or not corners, "directional corners require the joint mesh study")
    force, heat = scales[0]
    expected = {Section(**s) for level in tiers for s in level}
    meshes, pairs = (JOINT_MESHES, JOINT_PAIRS) if joint else (MESHES, PAIRS)
    rows, builds = read_axes(paths, meshes)
    require(set(rows) == expected, "incomplete or unexpected directional front")
    sweep = sweep_rows(corners, rows, builds, joint=True) if corners else {}
    decisions = []
    for s, raw in rows.items():
        baseline = envelope(s, True, force, heat)
        require(not violations(baseline), "did not pass the 1-D prescreen")
        means = {k: force*r["tip_mean_um"]+heat*r["thermal_mean_um"] for k, r in raw.items()}
        delta = {name: means[b]-means[a] for name, (a, b) in pairs.items()}
        governing = max(means, key=means.get)
        peak = means[governing]
        diagnostics = {}
        checks = ["length96_128", "width64", "depth64", "section32"]
        if joint:
            checks.extend(["section64", "width96", "depth96", "width128", "length_at_3x2"])
            diagnostics["interaction64_um"] = delta["section64"] - delta["width64"] - delta["depth64"]
        if sweep:
            diagnostics["corners"] = worst_case(sweep[s], force, heat)
            if diagnostics["corners"]["peak_mean_um"] > peak:
                governing = "joint64_corners"
                peak = diagnostics["corners"]["peak_mean_um"]
        margin = LIMITS["deflection"]*1000-peak
        sensitivity = max(abs(delta[k]) for k in checks)
        decisions.append({
            "label": s.label(), "upper_mass_g": baseline["mass_g"], "combined_mean_um": means,
            # The solve uses one quarter of the beam. Linear elastic energy
            # scales quadratically with force; no thermal energy is inferred.
            "mechanical_full_energy_j": {k: 4*r["energy_j"]*force**2 for k, r in raw.items()},
            "delta_um": delta, "margin_um": margin, "sensitivity_um": sensitivity,
            "governing": governing, "sample_max_um": peak,
            "status": disposition(margin, sensitivity), **diagnostics,
        })
    decisions.sort(key=lambda d: (d["upper_mass_g"], -d["margin_um"], d["label"]))
    report = {
        "scope": "one geometry corner (-25 um each), nu=0.27; not a joint fine mesh or an error bound",
        "mesh_n_w_d": meshes, "builds": builds, "solves": len(rows)*len(meshes),
        "counts": Counter(d["status"] for d in decisions), "decisions": decisions,
    }
    if repeat is not None:
        report["exact_repeat"] = compare_repeat(rows, builds, repeat, meshes)
    if sweep:
        inputs = {r["input_sha256"] for data in (rows, sweep) for group in data.values()
                  for r in group.values()}
        total = sum(map(len, sweep.values()))
        require(len(inputs) == report["solves"] + total - len(sweep), "unexpected input count")
        report.update(scope="directional meshes at -25 um, nu=0.27; 64x3x3 corners at three nu; not an error bound",
                      corner_solves=total, overlap=len(sweep), distinct_inputs=len(inputs))
    return report
