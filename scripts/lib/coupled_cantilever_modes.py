"""Independent high-precision check of the two-zone beam discretization.

Solve only the transverse/rotation subspace of the straight cantilever. Use
positive-definiteness tests on K - omega^2 M, not inverse iteration. This is
an independent calculation, not an executed Agent job or a convergence proof.
"""
import itertools
from decimal import Decimal as D, localcontext

from .coupled_cantilever import GRADES, hz

PI = D("3.1415926535897932384626433832795028841971693993751")


def first_mode(n, root_um, tip_um, h_um, modulus, rho):
    if not 2 <= n <= 2048 or n % 2:
        raise ValueError("need an even number of elements")
    with localcontext() as ctx:
        ctx.prec = 46
        dx, h = D("0.2") / n, D(h_um) / 1_000_000
        sections = []
        for width in (root_um, tip_um):
            area = D(width)*h/1_000_000
            k = D(str(modulus))*area*h*h/(12*dx**3)
            sections.append((k, D(rho)*area*dx))
        # Unknowns at a station are displacement and dx*rotation. Each element
        # contributes half its mass and 1/24 of its mass in these coordinates.
        blocks = []
        for i in range(n):
            a, mass = sections[int(i >= n//2)]
            b, m = sections[int(i+1 >= n//2)] if i+1 < n else (D(0), D(0))
            blocks.append((12*(a+b), 6*(b-a), 4*(a+b), (mass+m)/2, (mass+m)/24, a*a))

        def below_first(freq):
            lam = (2*PI*freq)**2
            # Previous 2x2 Schur complement inverse. The root station is fixed.
            u = v = w = D(0)
            for aa, ab, bb, mt, mr, kk in blocks:
                # Off-diagonal block is sqrt(kk) * [[-12, 6], [-6, 2]].
                a = aa - lam*mt - kk*(144*u+144*v+36*w)
                b = ab + kk*(72*u+60*v+12*w)
                c = bb - lam*mr - kk*(36*u+24*v+4*w)
                determinant = a*c-b*b
                if a <= 0 or determinant <= 0:
                    return False
                u, v, w = c/determinant, -b/determinant, a/determinant
            return True

        low, high = D(0), D(1000)
        if not below_first(low) or below_first(high):
            raise ValueError("fundamental frequency outside study bracket")
        for _ in range(52):
            mid = (low+high)/2
            if below_first(mid):
                low = mid
            else:
                high = mid
        return float((low+high)/2)


def modal_ladder(section, sizes=(16, 32, 64, 128, 256, 512)):
    grade, r, t, depth = section
    e, de, rho, _, _ = GRADES[grade]
    e, h = e*(1-de), depth-25
    widths = [(r+i, t+j) for i, j in itertools.product((-25, 25), repeat=2)]
    return {
        "label": section.label(), "width_signs": ["--", "-+", "+-", "++"],
        "continuous_hz": [hz(b, c, h/1e6, e, rho) for b, c in widths],
        "discrete_hz": {n: [first_mode(n, b, c, h, e, rho) for b, c in widths] for n in sizes},
    }
