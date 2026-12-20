"""Independent continuous reference for model_driven_cantilever coupled-workflow.

No SDK, solver calls or model responses. SI except the grid coordinates (um).
The eigenproblem is unloaded, in-plane, and ignores shear and rotary inertia.
"""
import itertools
import math
from functools import lru_cache
from typing import NamedTuple

LENGTH = 0.2
# E [Pa], relative E tolerance, density, conductivity, expansion coefficient
GRADES = {"A": (69e9, 0.03, 2700, 160, 23e-6), "B": (200e9, 0.05, 7800, 45, 12e-6)}
LIMITS = {"deflection": 1.0, "stress": 15.0, "delta_T": 5.0, "frequency": 98.0}


class Section(NamedTuple):
    grade: str
    root_um: int
    tip_um: int
    h_um: int

    def label(self):
        return "-".join(map(str, self))


def characteristic(z, ratio):
    """Free-end determinant after transporting two independent clamp states.

    State = (w, w'/beta, w''/beta^2, w'''/beta^3). Both halves have the same
    beta, since area and inertia scale together. Moment and shear continuity
    multiply the last two components by b_root/b_tip at midspan.
    """
    x = z / 2
    c0 = (math.cosh(x) + math.cos(x)) / 2
    c1 = (math.sinh(x) + math.sin(x)) / 2
    c2 = (math.cosh(x) - math.cos(x)) / 2
    c3 = (math.sinh(x) - math.sin(x)) / 2
    a = c2*c2 + c3*c1 + ratio*(c0*c0 + c1*c3)
    b = 2*(c2*c3 + ratio*c0*c1)
    c = 2*(c1*c2 + ratio*c0*c3)
    return a*a - b*c


@lru_cache(maxsize=32768)
def beta_l(root, tip):
    """Bracket the first continuous mode in the bounded width-ratio range."""
    ratio = root / tip
    if not 0.98 <= ratio <= 4.04:
        raise ValueError("outside the two-zone study")
    lo = 0.0
    for i in range(1, 41):
        hi = i / 10
        if characteristic(hi, ratio) <= 0:
            break
        lo = hi
    else:
        raise ArithmeticError("no fundamental bracket")
    for _ in range(44):
        mid = (lo + hi) / 2
        if characteristic(mid, ratio) > 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def hz(root, tip, h, modulus, density):
    return (beta_l(root, tip) / LENGTH)**2 * h * math.sqrt(modulus / (12*density)) / (2*math.pi)


def reference(root, tip, depth, modulus, density, conductivity, alpha, force, flux=None):
    """Closed forms for one realized geometry and one load."""
    b0, b1, h = (d / 1e6 for d in (root, tip, depth))
    if flux is None:
        flux = 1e4 * force
    dt = flux*h / conductivity
    # Integral of F*(L-x)^2/(EI) over the two halves, plus free curvature.
    mechanical = force*LENGTH**3 / (2*modulus*h**3) * (7/b0 + 1/b1)
    thermal = alpha*flux/conductivity * LENGTH**2/2
    moment = force*LENGTH
    return {
        "heat.max_heat_flux": flux,
        "heat.max_temperature": dt,
        "bend.max_displacement": mechanical + thermal,
        "bend.max_stress": 6*moment/h**2 * max(1/b0, 0.5/b1),
        "bend.max_moment": moment,
        "bend.max_temperature_gradient": dt,
        "bend.total_strain_energy": force*mechanical/2,
        "modal.total_mass": density*h*(b0+b1)*LENGTH/2,
        "modal.min_frequency_hz": hz(root, tip, h, modulus, density),
    }


def envelope(section, robust=True, load_scale=1.0, heat_scale=1.0):
    """Worst extrema over the reference point and exact 64-corner set.

    Lower widths increase compliance and stress. Both width choices are tested
    for each half in the eigenproblem. The hottest corner uses *upper* depth.
    """
    grade, root, tip, depth = section
    e, de, rho, k, alpha = GRADES[grade]
    d = 25 if robust else 0
    force = 3.3 if robust else 3.0
    if robust:
        e *= 1-de
        k *= 0.9
    flux = force*1e4*heat_scale
    r = reference(root-d, tip-d, depth-d, e, rho, k, alpha, force*load_scale, flux)
    widths = (-d, d) if robust else (0,)
    frequency = min(hz(root+i, tip+j, (depth-d)/1e6, e, rho)
                    for i, j in itertools.product(widths, repeat=2))
    return {
        "mass_g": rho*(root+tip+2*d)*(depth+d)/1e10,
        "deflection": 1e3*r["bend.max_displacement"],
        # Keep the 3 N baseline and lever arms as rationals until the final
        # division. Converting the moment and both lengths first can turn an
        # exact 15 MPa reference into a spurious above-limit result.
        "stress": 12*3*(11 if robust else 10)*10**10
                  / ((depth-d)**2*min(root-d, 2*(tip-d))) * load_scale,
        "delta_T": flux*(depth+d)/1e6/k,
        "frequency": frequency,
    }


def violations(values, limits=LIMITS):
    return [k for k, limit in limits.items()
            if (values[k] < limit if k == "frequency" else values[k] > limit)]


def universe():
    for grade in GRADES:
        for root in range(6000, 24001, 250):
            for tip in range(6000, root+1, 250):
                for depth in range(4000, 5001, 250):
                    yield Section(grade, root, tip, depth)
