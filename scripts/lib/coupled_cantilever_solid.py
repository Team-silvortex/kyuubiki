"""Validate stepped TET10 mechanics separately from the hybrid projection.

The top-to-bottom thermal gradient is still a 1-D estimate; this cannot certify
3-D thermal stress, temperature-dependent properties or a production design.
"""
import itertools
import json
import math
from collections import defaultdict

from .coupled_cantilever import GRADES, Section, envelope, reference, violations
from .coupled_cantilever_grid import require, checksum


CONFIGS = {
    "coarse": (32, 2, True, True, .30),
    "full": (64, 2, False, True, .30),
    "low": (64, 2, True, True, .27),
    "fine": (64, 2, True, True, .30),
    "high": (64, 2, True, True, .33),
}


# The default requires a complete five-way study. The optional sensitivity
# study also requires the whole second grid, not only the best-looking designs.
REFINEMENTS = {
    "long": (96, 2, True, True, .27, False),
    "shoulder_low": (96, 2, True, True, .27, True),
    "shoulder_high": (96, 2, True, True, .33, True),
    "shoulder_short": (64, 2, True, True, .27, True),
}


LOWER = (-25, -25, -25)
OFFSETS = {tuple(t) for t in itertools.product((-25, 25), repeat=3)} | {(0, 0, 0)}
POISSON = (.27, .30, .33)


def validate(row, n, k, quarter, offsets=LOWER, *, width=None):
    s = Section(**row["section"])
    w = k if width is None else width
    require(type(w) is type(n) is type(k) is int and n in (8, 16, 32, 64, 80, 96, 128)
            and 1 <= k <= 4 and 1 <= w <= 4 and n*w*k <= 1024, "unexpected mesh")
    root = (4 if s.root_um != s.tip_um else 2)*w
    tip = 2*w
    # A conforming 6-tet brick has nodes on all points of the half-grid.
    nodes = ((n+1)*(2*root+1)+n*(2*tip+1))*(2*k+1)
    require(row["nodes"] == nodes and row["tet10"] == 3*n*k*(root+tip)
            and checksum(row["input_sha256"]), "unexpected mesh size or missing input digest")
    q = 4 if quarter else 1
    f = 3.3/q
    e, de, rho, cond, alpha = GRADES[s.grade]
    require(tuple(row.get("offsets_um", LOWER)) == offsets
            and offsets in OFFSETS and all(type(v) is int for v in offsets), "invalid offsets")
    a, b, h = offsets
    ref = reference(s.root_um+a, s.tip_um+b, s.h_um+h, e*(1-de), rho, cond, 0, 3.3)
    expected = ref["bend.max_displacement"]*1e6
    require(math.isclose(row["tip_force_n"], f, rel_tol=1e-10), "traction resultant")
    for key, scale in (("net_force_n", f), ("net_moment_nm", .2*f)):
        require(len(row[key]) == 3 and all(abs(v) <= scale*1e-6 for v in row[key]), "equilibrium")
    mean = row["tip_mean_um"]
    require(math.isfinite(row["tip_peak_z_um"]) and 0 < mean <= row["tip_peak_z_um"] and 0 < row["tip_center_um"] <= row["tip_peak_z_um"],
            "invalid tip displacement")
    relative = abs(2*row["energy_j"]/(mean*1e-6*f)-1)
    require(relative <= 1e-6 and math.isclose(relative, row["work_error"], abs_tol=1e-14),
            "strain energy and external work disagree")
    require(math.isclose(row["beam_um"], expected, rel_tol=2e-12) and math.isclose(
        row["difference_um"], mean-expected, abs_tol=1e-9), "incorrect beam reference")
    return s


READOUT = "linear-through-depth-reciprocity-v1"
FIELDS = {"thermal_free_um", "thermal_volume_um", "thermal_mean_um", "thermal_work_gap_um",
          "thermal_uniform_um", "volume_m3"}


def check_projection(s, row, quarter, readout):
    if not readout:
        require(not FIELDS.intersection(row), "undeclared thermal data")
        return
    require(readout == READOUT and FIELDS.issubset(row)
            and all(math.isfinite(row[k]) for k in FIELDS), "invalid thermal projection")
    _, _, _, cond, alpha = GRADES[s.grade]
    free = alpha * 33000 / (0.9 * cond) * 0.2**2 / 2 * 1e6
    a, b, h = row.get("offsets_um", LOWER)
    vol = (s.root_um + s.tip_um + a + b) * (s.h_um + h) * 1e-13 / (4 if quarter else 1)
    require(math.isclose(row["volume_m3"], vol, rel_tol=1e-10)
            and math.isclose(row["thermal_free_um"], free, rel_tol=1e-12)
            and (not quarter or row["thermal_uniform_um"] == 0), "thermal geometry or symmetry")
    gap = abs(row["thermal_mean_um"] - row["thermal_volume_um"])
    require(row["thermal_mean_um"] > 0 and gap <= .001
            and math.isclose(gap, row["thermal_work_gap_um"], abs_tol=1e-12),
            "boundary and volumetric virtual work disagree")


def disposition(gap, scale):
    if gap < 0:
        return "over"
    return "borderline" if gap <= scale else "within_sample"


def projected(raw, force, heat):
    """Only uniform end-face loading is conjugate to the area mean.

    A mesh difference is a diagnostic, NOT a bound on discretization error.
    """
    disp = {key: row["tip_mean_um"]*force + row["thermal_mean_um"]*heat
            for key, row in raw.items()}
    dx, dyz = (disp["fine"] - disp[key] for key in ("coarse", "full"))
    gap = 1000 - max(disp.values())
    changes = {"length_32_64": dx, "cross_section": dyz}
    if "long" in disp:
        changes.update(length_64_96=disp["long"]-disp["low"],
                       graded_width=disp["shoulder_low"]-disp["long"],
                       shoulder_64_96=disp["shoulder_low"]-disp["shoulder_short"])
    scale = max(map(abs, changes.values()))
    status = disposition(gap, scale)
    return {
        "sampled_changes_um": changes, "largest_change_um": scale,
        "projected_mean_um": disp, "projected_margin_um": gap, "projected_status": status,
        "projected_axial_change_um": dx, "projected_transverse_change_um": dyz,
        "thermal_shift_um": {k: heat*(v["thermal_mean_um"]-v["thermal_free_um"]) for k,v in raw.items()},
        "max_work_gap_um": max(r["thermal_work_gap_um"] for r in raw.values()),
    }


def evidence(doc, builds, sweep, *, directional=False):
    require(doc["schema_version"] == "kyuubiki.two-zone-tet10/v1"
            and doc["mechanical_only"] is True and doc.get("geometry_sweep", False) is sweep,
            "not the requested TET10 mechanical evidence")
    build = doc["solver_build"]
    platform = build["os"]+"-"+build["arch"]
    sha = build["executable_sha256"]
    require(checksum(sha) and builds.setdefault(platform, sha) == sha, "solver build changed")
    n, k, quarter = doc["nx"], doc["depth_divisions"], doc["quarter"]
    shoulder = doc.get("shoulder", False)
    require(type(n) is type(k) is int and all(type(flag) is bool for flag in (quarter, doc["graded"], shoulder)),
            "invalid mesh metadata")
    w = doc.get("width_factor", k)
    require(type(w) is int and (w == k or directional), "unexpected width refinement")
    return n, k, quarter, doc["graded"], doc["poisson"], shoulder


def sweep_rows(paths, front, builds, *, joint=False):
    """Nine geometries per design and Poisson ratio. Recheck every overlap."""
    values = defaultdict(dict)
    seen = set()
    mesh = (64, 3) if joint else (96, 2)
    overlaps = {.27: "joint64"} if joint else {.27: "shoulder_low", .33: "shoulder_high"}
    previous_inputs = {r["input_sha256"] for group in front.values() for r in group.values()}
    for path in paths:
        doc = json.loads(path.read_bytes())
        n, k, quarter, graded, nu, shoulder = evidence(doc, builds, True)
        require((n, k) == mesh and quarter and graded and shoulder and nu in POISSON
                and doc.get("thermal_readout") == READOUT and doc["rows"], "wrong corner series")
        for row in doc["rows"]:
            offsets = tuple(row["offsets_um"])
            s = validate(row, n, k, quarter, offsets)
            check_projection(s, row, quarter, READOUT)
            require(s in front and (nu, offsets) not in values[s], "duplicate or unexpected corner")
            require(row["input_sha256"] not in seen, "reused mesh input digest")
            seen.add(row["input_sha256"])
            if offsets == LOWER and nu in overlaps:
                prior = front[s][overlaps[nu]]
                require({key: row[key] for key in prior} == prior, "corner replay mismatch")
            else:
                require(row["input_sha256"] not in previous_inputs, "unexpected corner input overlap")
            values[s][nu, offsets] = row
    require(set(values) == set(front) and all(len(g) == len(POISSON)*len(OFFSETS) for g in values.values()),
            "incomplete corner series")
    return values


def worst_case(values, force, heat):
    # Hold the mechanical solve at low E and the linear temperature gradient
    # at low k. Increasing either reduces its positive mean displacement term.
    by_case = {key: force*r["tip_mean_um"] + heat*r["thermal_mean_um"] for key, r in values.items()}
    nu, offsets = max(by_case, key=by_case.get)
    greatest = by_case[nu, offsets]
    return {
        "peak_mean_um": greatest, "poisson": nu, "offsets_um": offsets,
        "extra_um": greatest-by_case[.27, LOWER],
        "max_work_gap_um": max(r["thermal_work_gap_um"] for r in values.values()),
        "lower_geometry_always_worst": all(v <= by_case[p, LOWER] for (p, _), v in by_case.items()),
        "peak_by_poisson_um": {p: max(by_case[p, off] for off in OFFSETS) for p in POISSON},
    }


def inspect_front(paths, tiers, scales, refined=False, corners=()):
    """Require complete evidence for each prescreened section."""
    require(len(scales) == 1, "expected simultaneous extras")
    force, heat = scales[0]
    expected = {Section(**s) for level in tiers for s in level}
    required = {k: (*v, False) for k, v in CONFIGS.items()}
    if refined:
        required.update(REFINEMENTS)
    configs = {value: label for label, value in required.items()}
    rows, builds = defaultdict(dict), {}
    methods = set()
    for path in paths:
        doc = json.loads(path.read_bytes())
        config = evidence(doc, builds, False)
        method = doc.get("thermal_readout")
        methods.add(method)
        require(len(methods) == 1 and method in (None, READOUT), "inconsistent TET10 readout")
        require(not refined or method == READOUT, "refined study requires reciprocal work")
        n, k, quarter = config[:3]
        key = configs.get(config)
        require(key and doc["rows"], "unrecognized or empty solid run")
        for row in doc["rows"]:
            s = validate(row, n, k, quarter)
            check_projection(s, row, quarter, method)
            require(s in expected and key not in rows[s], "duplicate or unexpected solid section")
            rows[s][key] = row
    require(expected and set(rows) == expected and all(set(r) == set(required) for r in rows.values()),
            "incomplete solid front")
    has_projection = methods == {READOUT}
    require(not corners or refined, "corner comparison requires all nine configurations")
    sweep = sweep_rows(corners, rows, builds) if corners else {}
    results = []
    for s, raw in rows.items():
        _, _, _, k, alpha = GRADES[s.grade]
        baseline = envelope(s, True, force, heat)
        require(not violations(baseline), "did not pass the 1-D prescreen")
        thermal = alpha*(33000*heat)/(.9*k)*.2**2/2*1e6
        # Linear mechanics: scale only the mechanical displacement by the
        # extra force. The thermal term stays independent of the tip force.
        def project(key):
            return {case: v[key]*force+thermal for case, v in raw.items()}

        disp = project("tip_mean_um")
        peak = project("tip_peak_z_um")
        center = project("tip_center_um")
        require(len({r["input_sha256"] for r in raw.values()}) == len(required), "reused mesh input digest")
        projection = projected(raw, force, heat) if has_projection else {}
        if sweep:
            worst = worst_case(sweep[s], force, heat)
            projection["corners"] = worst
            margin = min(projection["projected_margin_um"], 1000-worst["peak_mean_um"])
            projection["projected_margin_um"] = margin
            projection["projected_status"] = disposition(margin, projection["largest_change_um"])
        results.append({
            "label": s.label(), "mass_g": baseline["mass_g"], "beam_total_um": 1e3*baseline["deflection"],
            "thermal_1d_um": thermal, "mean_um": disp, "center_um": center, "peak_z_um": peak,
            "largest_mean_um": max(disp.values()), "largest_peak_um": max(peak.values()),
            "mean_mesh_change_um": disp["fine"]-disp["coarse"],
            "mean_section_change_um": disp["fine"]-disp["full"],
            "mean_pass": max(disp.values()) <= 1000, "peak_pass": max(peak.values()) <= 1000,
            **projection,
        })
    results.sort(key=lambda x: (x["mass_g"], -x["projected_margin_um"] if has_projection
                                else x["largest_mean_um"], x["label"]))
    return {
        "mechanical_tet10_with_1d_thermal_estimate": True, "configurations": required,
        "thermal_readout": READOUT if has_projection else None,
        "projected_counts": {status: sum(d["projected_status"] == status for d in results)
                             for status in ("over", "borderline", "within_sample")} if has_projection else None,
        "builds": builds, "designs": len(results), "solves": len(required)*len(results),
        "corner_solves": sum(map(len, sweep.values())), "overlap": 2*len(sweep),
        "mean_pass": sum(d["mean_pass"] for d in results),
        "peak_pass": sum(d["peak_pass"] for d in results), "decisions": results,
    }
