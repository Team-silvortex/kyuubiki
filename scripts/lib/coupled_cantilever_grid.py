"""Check the complete sweep without relying on the Rust plan, cache or ranking."""
import itertools
import math
import re
from collections import Counter

from .coupled_cantilever import GRADES, LIMITS, hz, universe, violations, reference

FULL = "kyuubiki.two-zone-all-corners/v1"
REDUCED = "kyuubiki.two-zone-corner-check/v1"
SIGNS = [(0,)*6] + list(itertools.product((-1, 1), repeat=6))
MODES = [(0,)*4] + list(itertools.product((-1, 1), repeat=4))
MODE_SLOT = {signs: idx for idx, signs in enumerate(MODES)}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def checksum(s):
    return isinstance(s, str) and re.fullmatch("[0-9a-f]{64}", s) is not None


def check_mode(actual, expected, mesh):
    # This loose, mesh-dependent regression guard never relaxes the 98 Hz gate.
    require(math.isfinite(actual) and abs(actual/expected-1) < 2/mesh**2, "unexpected mode error")


def check_blocks(chunk):
    """Each plan block uses its own deterministic cache, even within a shard."""
    tally, offset = Counter(), 0
    for block in chunk["blocks"]:
        n = block["count"]
        require(type(n) is int and 1 <= n <= 64 and checksum(block["program_sha256"]), "bad block")
        sections = [row["section"] for row in chunk["rows"][offset:offset+n]]
        # Heat is a function of grade, depth and duty, never of the two widths.
        # Per grade, depth and F: nominal and 2^3 combinations of h, k and duty.
        sizes = len({(s["grade"], s["h_um"]) for s in sections})
        expected = {"heat": 3*9*sizes, "bend": n*3*65, "modal": n*17}
        require(block["calls"] == expected and block["logical_solves"] == n*3*65*3,
                "inconsistent workload in block")
        offset += n
        tally.update(expected)
    require(len(chunk["rows"]) == offset and chunk["input_echoes_checked"] == sum(tally.values()),
            "incomplete native block")
    return tally


def check_boundaries(data):
    labels = [(s, load) for s in universe() for load in range(1, 4)
              if 12*load*10**11 == 15*s.h_um**2*min(s.root_um, 2*s.tip_um)]
    require(data["schema_version"] == "kyuubiki.two-zone-boundary/v1" and data["elements"] == 128
            and data["calls"] == 9*len(labels), "incomplete stress probes")
    exact, residual = {}, 0
    for row, (s, load) in zip(data["rows"], labels, strict=True):
        require(row["section"] == s._asdict() and row["load"] == load, "misaligned stress probe")
        e, _, rho, k, alpha = GRADES[s.grade]
        for ppm, m in zip((-1, 0, 1), row["checks"], strict=True):
            force = load*(1+ppm/1e6)
            ref = reference(s.root_um, s.tip_um, s.h_um, e, rho, k, alpha, force)
            expected = 15e6 + 15*ppm
            measured = m["stress_pa"]
            require(m["force"] == force and math.isclose(expected, measured, rel_tol=2e-12)
                    and (not ppm or ((measured-15e6)*ppm > 0))
                    and m["stress_pass"] is (measured <= 15e6), "stress probe")
            check_mode(m["frequency_hz"], ref["modal.min_frequency_hz"], 128)
            require(math.isclose(m["deflection_mm"], ref["bend.max_displacement"]*1e3, rel_tol=2e-10)
                    and math.isclose(m["delta_t_k"], ref["heat.max_temperature"], rel_tol=2e-10),
                    "probe input or output")
            metrics = {"deflection": m["deflection_mm"], "stress": measured/1e6,
                       "delta_T": m["delta_t_k"], "frequency": m["frequency_hz"]}
            require(m["passed"] is (not violations(metrics)), "stress decision")
            if not ppm:
                residual = max(residual, abs(measured-expected))
                exact[s.label(), load] = m["stress_pass"]
    return exact, {"equal": len(exact), "strict_pass": sum(exact.values()),
                   "max_abs_pa": residual, "off_limit_checks": len(exact)*2}


def pass_mask(row, section, mesh, boundary):
    """Evaluate every physical case, not only the upper-envelope corner.

    Check the static decision with independent beam integrals and the measured
    frequency. Separately count changes with the continuous eigenfrequency.
    """
    g, root, tip, height = section
    e, de, rho, k, alpha = GRADES[g]
    exact = [hz(root+br*25, tip+bt*25, (height+dh*25)*1e-6, e*(1+em*de), rho)
             for br, bt, dh, em in MODES]
    actual = row["frequencies_hz"]
    for value, ref in zip(actual, exact, strict=True):
        check_mode(value, ref, mesh)
    require(checksum(row["measurements_sha256"]), "invalid measurement digest")
    measured = [0]*3
    continuous = [0]*3
    equal = [0]*3
    for bit, signs in enumerate(SIGNS):
        br, bt, dh, em, dk, df = signs
        b0, b1, h = (root+br*25)*1e-6, (tip+bt*25)*1e-6, (height+dh*25)*1e-6
        modulus, conductivity = e*(1+em*de), k*(1+dk*.1)
        pos = MODE_SLOT[signs[:4]]
        unit = 1+df*.1
        # End force times piecewise compliance plus free curvature.
        mech = .1**3/(3*modulus) * (7*12/(b0*h**3)+12/(b1*h**3))
        thermal = alpha*1e4/conductivity*.2**2/2
        # Exact comparison: integer dimensions in um, lever arms in dm, duty in tenths.
        capacity = 15*(height+dh*25)**2*min(root+br*25, 2*(tip+bt*25))
        for i in range(3):
            f = unit*(i+1)
            demand = 12*(10+df)*(i+1)*10**10
            if demand > capacity or (mech+thermal)*f*1e3 > LIMITS["deflection"] or (
                    f*1e4*h/conductivity > LIMITS["delta_T"]):
                continue
            gate = True
            if demand == capacity:
                key = section.label(), i+1
                require(bit == 0 and key in boundary, "need independent stress probe")
                gate = boundary[key]
            if actual[pos] >= LIMITS["frequency"]:
                if gate:
                    measured[i] |= 1 << bit
                else:
                    equal[i] |= 1 << bit
            if exact[pos] >= LIMITS["frequency"]:
                continuous[i] |= 1 << bit
    require(row["pass_bits"] == [f"{n:017x}" for n in measured], "case bits: "+section.label())
    require(row["corner_pass"] is all(n == (1 << 65)-1 for n in measured), "envelope vs cases")
    totals = Counter(assessed=195, passed=sum(p.bit_count() for p in measured),
                     stress_tie_rejections=sum(p.bit_count() for p in equal),
                     reference_passed=sum(p.bit_count() for p in continuous),
                     nominal_designs=int(all(n & 1 for n in measured)),
                     nominal_reference=int(all(n & 1 for n in continuous)))
    for m, c, e in zip(measured, continuous, equal):
        totals.update(extra_passes=(m & ~c).bit_count(), extra_rejections=(c & ~m).bit_count(),
                      mode_rejections=(c & ~(m | e)).bit_count(),
                      stress_only_rejections=(c & e).bit_count())
    return max(abs(a/b-1) for a, b in zip(actual, exact)), totals
