#!/usr/bin/env python3
"""Generate the independent design screen or check a coupled cantilever run."""
import argparse
import itertools
import json
import math
from collections import Counter
from pathlib import Path

from lib.coupled_cantilever import GRADES, LIMITS, Section, envelope, reference, universe, violations
from lib.coupled_cantilever_grid import (
    FULL, REDUCED, check_blocks, check_boundaries, check_mode, checksum, pass_mask, require,
)


def screen():
    grid = [(s, envelope(s), envelope(s, False)) for s in universe()]
    grid.sort(key=lambda row: (row[1]["mass_g"], row[0]))
    robust = [(s, w) for s, w, _ in grid if not violations(w)]
    best_mass = robust[0][1]["mass_g"]
    summary = {
        "grid": len(grid), "nominal": sum(not violations(n) for _, _, n in grid),
        "robust": len(robust), "limits": LIMITS, "categories": {},
    }
    choices = {}

    def add(s, reason):
        choices.setdefault(s, []).append(reason)

    for s, w in robust:
        if w["mass_g"] == best_mass:
            add(s, "minimum mass")
    for g in GRADES:
        for equal in (True, False):
            key = g + ("-uniform" if equal else "-step")
            filtered = [(s, w) for s, w in robust
                        if s.grade == g and (s.root_um == s.tip_um) == equal]
            s, w = filtered[0]
            summary["categories"][key] = {"count": len(filtered), "first": s.label(), **w}
            add(s, "lightest " + key)
        pool = [(s, w) for s, w, _ in grid if s.grade == g
                and set(violations(w)) <= {"frequency"}]
        for threshold in (97.99, 98.001, 98.05, 98.2, 98.5, 99.0):
            s, _ = min(pool, key=lambda row: abs(row[1]["frequency"] - threshold))
            add(s, "frequency near " + str(threshold))
    for s, w, _ in grid:
        if s.grade == "A" and s.h_um == 5000 and s.root_um+s.tip_um in (23750, 24000):
            if w["deflection"] < 1.015:
                add(s, "near deflection limit")
    for k in ("stress", "deflection"):
        pool = [(s, w) for s, w, _ in grid if set(violations(w)) == {k}]
        add(min(pool, key=lambda a: a[1][k])[0], "just fails " + k)
    # Select a slightly heavier solution with an explicit displacement reserve.
    for bound in (0.99, 0.98, 0.95, 0.90):
        pool = [(s, w) for s, w in robust if w["deflection"] <= bound]
        add(min(pool, key=lambda a: (a[1]["mass_g"], a[1]["deflection"]))[0],
            "mass optimum under " + str(bound) + " mm")
    summary["choices"] = [
        {"label": s.label(), "why": why, **envelope(s), "fails": violations(envelope(s))}
        for s, why in choices.items()
    ]
    return {"designs": [s._asdict() for s in choices]}, summary


def close(a, b, msg):
    require(math.isfinite(a) and math.isclose(a, b, rel_tol=2e-10, abs_tol=1e-15),
            f"{msg}: {a} vs {b}")


def challenge_scales(path, combined=False):
    change = json.loads(path.read_bytes())
    load, flux = change["force_extra_bp"], change["flux_extra_bp"]
    require(set(change) == {"force_extra_bp", "flux_extra_bp"}
            and type(load) is int and type(flux) is int
            and load in (25, 35, 40, 45, 50, 55, 60, 75, 100)
            and flux in (250, 400, 500, 600, 750, 1000, 1250, 1500), "unapproved challenge")
    if combined:
        return [(1+load/10000, 1+flux/10000)]
    return [(1+load/10000, 1.0), (1.0, 1+flux/10000)]


def joint(section, scales, robust):
    cases = [envelope(section, robust, a, b) for a, b in scales]
    return {k: (min if k == "frequency" else max)(m[k] for m in cases) for k in cases[0]}


def challenge_screen(path, combined=False):
    scales = challenge_scales(path, combined)
    original = sorted((envelope(s)["mass_g"], s) for s in universe() if not violations(envelope(s)))
    tied = [s for mass, s in original if mass == original[0][0]]
    grid = [(s, joint(s, scales, True)) for s in universe()]
    passed = sorted((w["mass_g"], s) for s, w in grid if not violations(w))
    proposed = [s for mass, s in passed if mass == passed[0][0]]
    reserve = min((w["mass_g"], w["deflection"], s) for s, w in grid
                  if not violations(w) and w["deflection"] <= 0.98)[2]
    preceding = []
    if combined:
        independent, _ = challenge_screen(path)
        preceding = [Section(**s) for s in independent["designs"]]
    chosen = list(dict.fromkeys(tied + preceding + proposed + [reserve]))
    # Provide the entire low-mass front, not just the selected example.
    # These are suggestions for further 3-D mechanical checks, never evidence.
    tiers = sorted({m for m, _ in passed if m <= envelope(reserve)["mass_g"]})
    return {"designs": [s._asdict() for s in chosen]}, {
        "solid_tiers": [[s._asdict() for m, s in passed if m == tier] for tier in tiers],
        "scales": scales, "previous": [s.label() for s in tied],
        "grid": len(grid), "robust": len(passed), "winners": [s.label() for s in proposed],
        "best_mass_g": passed[0][0], "reserve_98": reserve.label(),
        "choices": [{"label": s.label(), "cases": [envelope(s, True, a, b) for a, b in scales]}
                    for s in chosen],
    }


def verify(run, challenge=None, combined=False):
    """Reconstruct loads, signs and properties independently, not from solved values."""
    report = json.loads((run/"report.json").read_bytes())
    program = json.loads((run/"program.json").read_bytes())
    mesh = len(program["stages"][-1]["model"]["elements"])
    prefix = "combined-" if combined else "challenge-" if challenge else ""
    require(mesh in (4, 8, 16, 32, 64, 128), "unexpected mesh")
    require(program["id"] == f"{prefix}coupled-step-m{mesh}", "wrong model")
    if challenge:
        scales = challenge_scales(challenge, combined)
        names = ["combined"] if combined else ["force", "heat"]
        cases = [(3*a, 3*b, name) for (a, b), name in zip(scales, names, strict=True)]
    else:
        scales = [(1.0, 1.0)]
        cases = [(i, i, f"F{i}") for i in range(1, 4)]
    levels = program["variables"][0]["levels"]
    require(len(levels) == len(report["designs"]) > 0, "design count")
    grid = {s.label(): s for s in universe()}
    labels = [d["id"] for d in levels]
    require(len(labels) == len(set(labels)), "repeated design")
    max_rel = {}
    decisions = []
    corners = [(0,)*6] + list(itertools.product((-1, 1), repeat=6))
    with (run/"observations.jsonl").open() as rows:
        for index, (name, result) in enumerate(zip(labels, report["designs"]), 1):
            s = grid[name]
            require(result["selection"] == {"section": name} and result["design"] == index, name)
            e, de, rho, k, alpha = GRADES[s.grade]
            observed = []
            for load, (sample, factors) in itertools.product(range(1, len(cases)+1), enumerate(corners)):
                force, flux, case_id = cases[load-1]
                item = json.loads(next(rows))
                pid = f"d{index}-c{load}-s{sample}"
                require(item["design"] == index and
                        item["evaluation"]["objective"]["point_id"] == pid and
                        item["evaluation"]["objective"]["case"] == case_id, pid)
                br, bt, dh, em, dk, df = factors
                inputs = {"root_um": s.root_um+25*br, "tip_um": s.tip_um+25*bt,
                          "h_um": s.h_um+25*dh, "E": e*(1+em*de), "rho": rho,
                          "k": k*(1+dk*0.1), "alpha": alpha, "F": force*(1+df*0.1),
                          "q": 1e4*flux*(1+df*0.1)}
                v = item["values"]
                for key, expected in inputs.items():
                    close(v[key], expected, f"{pid} {key}")
                ref = reference(*inputs.values())
                for key, val in ref.items():
                    require(math.isfinite(v[key]) and v[key] > 0, f"invalid {pid} {key}")
                    if key == "modal.min_frequency_hz":
                        check_mode(v[key], val, mesh)
                    else:
                        close(v[key], val, f"{pid} {key}")
                    max_rel[key] = max(max_rel.get(key, 0), abs(v[key]/val-1))
                metrics = {"mass_g": ref["modal.total_mass"]*1000,
                           "deflection": v["bend.max_displacement"]*1e3,
                           "stress": v["bend.max_stress"]/1e6,
                           "delta_T": v["heat.max_temperature"],
                           "frequency": v["modal.min_frequency_hz"]}
                close(item["evaluation"]["objective"]["value"], metrics["mass_g"], pid)
                require(item["evaluation"]["passed"] == (not violations(metrics)), pid)
                observed.append((sample, metrics))
            for category in ("nominal", "worst"):
                actual = result[category]
                subset = [m for sample, m in observed if sample == 0 or category == "worst"]
                recomputed = {k: (min if k == "frequency" else max)(m[k] for m in subset)
                              for k in subset[0]}
                analytic = joint(s, scales, category == "worst")
                for key in LIMITS:
                    con = actual["constraints"][key]
                    close(con["limit"], LIMITS[key], key)
                    close(con["governing"]["value"], recomputed[key], f"{name} {key}")
                    if key != "frequency":
                        close(recomputed[key], analytic[key], f"{name} envelope {key}")
                close(actual["objective"]["value"], recomputed["mass_g"], "mass")
                require(actual["passed"] == (not violations(recomputed)), name)
            decisions.append({"label": name, **recomputed, "analytic_hz": analytic["frequency"],
                              "fails": violations(recomputed), "analytic_fails": violations(analytic)})
        require(not rows.readline(), "trailing observations")
    feasible = [d["worst"]["objective"]["value"] for d in report["designs"] if d["worst"]["passed"]]
    winners = [d["design"] for d in report["designs"] if d["worst"]["passed"] and
               d["worst"]["objective"]["value"] == min(feasible)]
    require(winners == report["winners"] and len(feasible) == report["feasible"], "ranking")
    return {"mesh": mesh, "designs": len(decisions), "rows": len(decisions)*len(cases)*len(corners),
            "winners": [labels[i-1] for i in winners], "feasible": len(feasible),
            "changes": [d["label"] for d in decisions if d["fails"] != d["analytic_fails"]],
            "max_relative_error": max_rel, "decisions": decisions}


def verify_refinement(run):
    """Check the 17 unique unloaded configurations, never report static feasibility."""
    report = json.loads((run/"report.json").read_bytes())
    program = json.loads((run/"program.json").read_bytes())
    mesh = len(program["stages"][0]["model"]["elements"])
    require(mesh in (4, 8, 16, 32, 64, 128) and program["id"] == f"step-unloaded-modal-m{mesh}",
            "unexpected mesh")
    grid = {s.label(): s for s in universe()}
    labels = [d["id"] for d in program["variables"][0]["levels"]]
    require(len(labels) == len(set(labels)) > 0, "duplicate designs")
    cases = [(0,)*4] + list(itertools.product((-1, 1), repeat=4))
    max_error, values = 0, {}
    with (run/"observations.jsonl").open() as rows:
        for d, (name, decision) in enumerate(zip(labels, report["designs"], strict=True), 1):
            grade, r, t, h = grid[name]
            e, de, rho, k, alpha = GRADES[grade]
            frequencies = []
            for i, (br, bt, dh, em) in enumerate(cases):
                item = json.loads(next(rows))
                v = item["values"]
                require(item["design"] == d and item["evaluation"]["objective"]["point_id"]
                        == f"d{d}-c1-s{i}", "point identity")
                args = (r+25*br, t+25*bt, h+25*dh, e*(1+de*em), rho)
                for key, number in zip(("root_um", "tip_um", "h_um", "E", "rho"), args):
                    close(v[key], number, name)
                ref = reference(*args, k, alpha, 1.0)
                close(v["modal.total_mass"], ref["modal.total_mass"], name)
                f = v["modal.min_frequency_hz"]
                check_mode(f, ref["modal.min_frequency_hz"], mesh)
                max_error = max(max_error, abs(f/ref["modal.min_frequency_hz"]-1))
                frequencies.append(f)
            actual = min(frequencies)
            values[name] = actual
            con = decision["worst"]["constraints"]
            require(set(con) == {"frequency"} and decision["selection"] == {"section": name},
                    "extra criteria or misidentified section")
            close(con["frequency"]["governing"]["value"], actual, name)
            require(decision["worst"]["passed"] == (actual >= LIMITS["frequency"]), name)
        require(not rows.readline(), "trailing observations")
    return {"mesh": mesh, "rows": len(values)*17, "max_relative_error": max_error,
            "frequency_only": True, "minimum_hz": values}


def inspect_shards(paths, probes=()):
    """A complete, disjoint partition with a single mesh and one build per target."""
    from hashlib import sha256
    from lib.coupled_cantilever import hz

    ordered = list(universe())
    shards, counts, builds = {}, {}, {}
    errors, actual, continuous = {}, {}, {}
    parts = mesh = sdk = version = None
    calls = 0
    cases, stages, platform_calls = Counter(), Counter(), Counter()
    boundary, boundary_reports = {}, {}
    for path in probes:
        doc = json.loads(path.read_bytes())
        sha = doc["solver_build"]["executable_sha256"]
        require(checksum(sha) and sha not in boundary, "invalid or repeated boundary build")
        boundary[sha], boundary_reports[sha] = check_boundaries(doc)
    for path in sorted(f for folder in paths for f in folder.glob("part-*.json")):
        raw = path.read_bytes()
        chunk = json.loads(raw)
        if not version:
            version = chunk["schema_version"]
        require(version in (FULL, REDUCED) and version == chunk["schema_version"], "mixed format")
        idx = chunk["index"]
        if not parts:
            parts, mesh, sdk = chunk["parts"], chunk["elements"], chunk["sdk_version"]
            require(8 <= parts <= 4096 and mesh in [8, 16, 32, 64, 128], "unexpected grid")
        require(chunk["parts"] == parts and chunk["elements"] == mesh
                and chunk["sdk_version"] == sdk, "mixed study settings")
        require(1 <= idx <= parts and idx not in shards, "duplicate or invalid partition")
        if version == REDUCED:
            require(chunk["width_signs"] == ["--", "-+", "+-", "++"], "unrecognized sign order")
        # Rust stores compact, lexically ordered JSON. Hash the original slice,
        # not Python's different float serialization.
        start = raw.index(b'"rows":[') + len(b'"rows":')
        end = raw.index(b',"rows_sha256":', start)
        require(sha256(raw[start:end]).hexdigest() == chunk["rows_sha256"], "row digest mismatch")
        shards[idx] = sha256(raw).hexdigest()
        build = chunk["solver_build"]
        target = build["os"] + "-" + build["arch"]
        sha = build["executable_sha256"]
        require(checksum(sha) and builds.setdefault(target, sha) == sha, "mixed Agent builds")
        if version == FULL:
            require(sha in boundary, "supply --boundaries for every Agent build")
            stages.update(check_blocks(chunk))
        else:
            require(chunk["input_echoes_checked"] == 8*len(chunk["rows"]), "RPC count")
        platform_calls[target] += chunk["input_echoes_checked"]
        counts[target] = counts.get(target, 0) + len(chunk["rows"])
        calls += chunk["input_echoes_checked"]
        for section, row in zip(ordered[idx-1::parts], chunk["rows"], strict=True):
            require(row["section"] == section._asdict(), "grid alignment")
            e, de, rho, k, alpha = GRADES[section.grade]
            _, r, t, h = section
            mass = envelope(section)
            energy = reference(r-25, t-25, h-25, e*(1-de), rho, k*0.9, alpha, 3.3)
            name = section.label()
            for key, value in [("mass_g", mass["mass_g"]), ("deflection_mm", mass["deflection"]),
                               ("stress_mpa", mass["stress"]), ("delta_t_k", mass["delta_T"]),
                               ("strain_energy_j", energy["bend.total_strain_energy"])]:
                close(row[key], value, name + " " + key)
                errors[key] = max(errors.get(key, 0), abs(row[key]/value-1))
            if version == FULL:
                err, counts_here = pass_mask(row, section, mesh, boundary[sha])
                errors["frequency"] = max(errors.get("frequency", 0), err)
                cases.update(counts_here)
            else:
                for (i, j), f in zip(itertools.product((-25, 25), repeat=2), row["frequencies_hz"], strict=True):
                    exact = hz(r+i, t+j, (h-25)/1e6, e*(1-de), rho)
                    check_mode(f, exact, mesh)
                    errors["frequency"] = max(errors.get("frequency", 0), abs(f/exact-1))
            evaluated = {"mass_g": row["mass_g"], "deflection": row["deflection_mm"],
                         "stress": row["stress_mpa"], "delta_T": row["delta_t_k"],
                         "frequency": min(row["frequencies_hz"])}
            require(row["corner_pass"] is (not violations(evaluated)), "limit decision")
            actual[name] = evaluated
            continuous[name] = mass
    require(len(actual) == len(ordered) and len(shards) == parts, "incomplete study")
    if version == FULL:
        require(cases["assessed"] == 195*len(ordered) and sum(stages.values()) == calls,
                "incomplete all-corner replay")
        require(set(boundary) == set(builds.values()), "unexpected boundary build")
    else:
        require(not probes, "reduced run does not contain individual nominal decisions")
    passed = {key for key, v in actual.items() if not violations(v)}
    expected = {key for key, v in continuous.items() if not violations(v)}
    best = min(actual[key]["mass_g"] for key in passed)
    changed = [{"label": label, "computed": actual[label]["frequency"],
                "continuous": continuous[label]["frequency"]} for label in sorted(passed ^ expected)]
    return {
        "elements": mesh, "sdk": sdk, "designs": len(ordered), "shards": len(shards),
        "calls": calls, "counts": counts, "builds": builds, "sha256": shards,
        "study": version, "platform_calls": platform_calls, "stage_calls": stages,
        "cases": cases, "stress_checks": boundary_reports,
        "passed": len(passed), "reference_passed": len(expected),
        "changed": changed, "extra_passes": sorted(passed - expected),
        "mass_g": best, "winners": sorted(key for key in passed if actual[key]["mass_g"] == best),
        "max_relative_error": errors,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--challenge", type=Path, help="use both independent extra cases from this file")
    parser.add_argument("--combined", action="store_true", help="apply both extras at once instead")
    parser.add_argument("--boundaries", type=Path, nargs="+", default=[],
                        help="nominal 15 MPa probes for each full-grid Agent build")
    parser.add_argument("--refined-solid", action="store_true", help="also require all four 64/96 shoulder checks")
    parser.add_argument("--solid-corners", type=Path, nargs="+", default=[],
                        help="require 9 geometries at each of three Poisson ratios, checking mesh replay")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--axis-solid", type=Path, nargs="+",
                       help="compare seven fixed, independently refined axial and transverse TET10 meshes")
    group.add_argument("--solid-front", type=Path, nargs="+", help="check the five TET10 comparisons per section")
    group.add_argument("--refinement", type=Path, help="check a 17-point modal-only run")
    group.add_argument("--modal", help="high precision frequency check for one grid label")
    group.add_argument("--shards", type=Path, nargs="+", help="check a complete native grid across hosts")
    group.add_argument("--check", type=Path, help="audit the physics after Rust receipt replay")
    group.add_argument("--screen", type=Path, help="new output directory for the prescreen")
    parser.add_argument("--repeat-axis-solid", type=Path, nargs="+",
                        help="exact cross-platform repeat of full ladders for selected sections")
    parser.add_argument("--joint-axes", action="store_true",
                        help="also require 64x3x3, 96x3x2, 96x2x3 and 128x3x2; corners use 64x3x3")
    args = parser.parse_args()
    if args.repeat_axis_solid and not args.axis_solid:
        parser.error("--repeat-axis-solid requires --axis-solid")
    if args.joint_axes and not args.axis_solid:
        parser.error("--joint-axes requires --axis-solid")
    if args.solid_corners and not (args.refined_solid or args.joint_axes):
        parser.error("--solid-corners requires --refined-solid or --joint-axes")
    if args.refined_solid and not args.solid_front:
        parser.error("--refined-solid requires --solid-front")
    if args.boundaries and not args.shards:
        parser.error("--boundaries requires --shards")
    if args.combined and not args.challenge:
        parser.error("--combined requires --challenge")
    if args.challenge and not (args.screen or args.check or args.solid_front or args.axis_solid):
        parser.error("--challenge requires --check, --screen, --axis-solid or --solid-front")
    if args.axis_solid and not args.combined:
        parser.error("--axis-solid requires --combined and --challenge")
    if args.solid_front and not args.combined:
        parser.error("--solid-front requires --combined and --challenge")
    if args.screen:
        grid, summary = challenge_screen(args.challenge, args.combined) if args.challenge else screen()
        args.screen.mkdir()
        for i, sections in enumerate(summary.get("solid_tiers", []), 1):
            (args.screen / f"solid-{i}.json").write_text(json.dumps({"designs": sections}) + "\n")
        for name, data in (("designs", grid), ("screen", summary)):
            (args.screen / (name + ".json")).write_text(json.dumps(data, indent=2) + "\n")
        print(json.dumps({k: v for k, v in summary.items() if k not in ("categories", "choices", "solid_tiers")}))
        print("selected", len(grid["designs"]))
    elif args.axis_solid:
        from lib.coupled_cantilever_axes import inspect_axes
        _, summary = challenge_screen(args.challenge, True)
        print(json.dumps(inspect_axes(args.axis_solid, summary["solid_tiers"], summary["scales"],
                                     args.repeat_axis_solid, joint=args.joint_axes,
                                     corners=args.solid_corners)))
    elif args.solid_front:
        from lib.coupled_cantilever_solid import inspect_front
        _, summary = challenge_screen(args.challenge, True)
        print(json.dumps(inspect_front(args.solid_front, summary["solid_tiers"], summary["scales"],
                                       args.refined_solid, args.solid_corners)))
    elif args.refinement:
        print(json.dumps(verify_refinement(args.refinement)))
    elif args.modal:
        from lib.coupled_cantilever_modes import modal_ladder
        section = next((s for s in universe() if s.label() == args.modal), None)
        if section is None:
            parser.error("section not on the study grid")
        print(json.dumps(modal_ladder(section)))
    elif args.shards:
        print(json.dumps(inspect_shards(args.shards, args.boundaries)))
    else:
        print(json.dumps(verify(args.check, args.challenge, args.combined)))


if __name__ == "__main__":
    main()
