"""Independent, test-only scikit-fem solve for the Workbench solid refinement study."""

import argparse
import json
from dataclasses import dataclass
from importlib.metadata import version
from pathlib import Path

import numpy as np
from skfem import Basis, ElementTetP1, ElementTetP2, ElementVector, FacetBasis, Functional, LinearForm
from skfem import MeshTet, asm, condense, solve
from skfem.helpers import ddot, dot, sym_grad
from skfem.models.elasticity import lame_parameters, linear_elasticity, linear_stress


GRIDS = {(4, 2, 2), (8, 2, 2), (4, 2, 4), (8, 2, 4), (8, 4, 4)}
XYZ = ("x", "y", "z")


def columns(rows, keys):
    return np.array([[row[key] for key in keys] for row in rows])


def check_field(name, actual, expected, *, rtol=1e-9):
    """Use the reference field's max component as scale even at symmetry zeros."""
    actual, expected = np.asarray(actual), np.asarray(expected)
    if actual.shape != expected.shape or not np.isfinite([actual, expected]).all():
        raise ValueError(f"{name}: mismatched shape or nonfinite field")
    error = float(np.max(np.abs(actual - expected)))
    tolerance = rtol * float(np.max(np.abs(expected)))
    if error > tolerance:
        raise ValueError(f"{name}: max absolute difference {error} exceeds {tolerance}")
    return error


@dataclass
class Solution:
    basis: Basis
    stiffness: object
    displacement: np.ndarray
    force: np.ndarray
    residual: np.ndarray
    cell_energy: np.ndarray


def check_quadratic_face(mesh, basis, facets, traction, face_force):
    # A constant traction on a flat P2 triangle integrates to zero at its
    # vertices and one third of the area at each of its three edge midpoints.
    a, b, c = mesh.p.T[mesh.facets[:, facets].T].transpose(1, 0, 2)
    areas = 0.5 * np.linalg.norm(np.cross(b-a, c-a), axis=1)
    weights = np.zeros(mesh.edges.shape[1])
    for edges in mesh.f2e[:, facets]:
        np.add.at(weights, edges, areas / 3)
    expected = np.zeros(basis.N)
    expected[basis.edge_dofs] = traction[:, None] * weights
    check_field("quadratic face equivalent forces", face_force, expected)


def solve_reference(job, element):
    seed = job["input_artifacts"]["seed"]
    nodes, elements = seed["nodes"], seed["elements"]
    xyz = columns(nodes, XYZ)
    mesh = MeshTet(xyz.T, columns(elements, ("node_a", "node_b", "node_c", "node_d")).T)
    young, poisson = (70e9, 0.27)
    np.testing.assert_array_equal(columns(elements, ("youngs_modulus", "poisson_ratio")),
                                  np.tile([young, poisson], (len(elements), 1)))
    elem = ElementVector(element)
    basis = Basis(mesh, elem)
    lame = lame_parameters(young, poisson)
    stiffness = asm(linear_elasticity(*lame), basis)
    force = np.zeros(basis.N)
    bridge, = (n for n in job["graph"]["nodes"] if n.get("operator_id") == "bridge.solid_tetra_face_loads")
    faces = bridge["config"]["faces"]
    if sorted((f["side"], f["pressure_pa"]) for f in faces) != [("x_max", 700), ("z_min", -12)]:
        raise ValueError("source workflow does not declare the expected two pressures")

    @LinearForm
    def unit_pressure(v, w):
        return -dot(w.n, v)

    for face in faces:
        axis, at = {"x_max": (0, 2.), "z_min": (2, 0.)}[face["side"]]
        facets = mesh.facets_satisfying(lambda p: p[axis] == at, boundaries_only=True)
        face_force = face["pressure_pa"] * asm(unit_pressure, FacetBasis(mesh, elem, facets=facets))
        if isinstance(element, ElementTetP2):
            normal = np.eye(3)[axis] * (1 if face["side"] == "x_max" else -1)
            check_quadratic_face(mesh, basis, facets, -face["pressure_pa"] * normal, face_force)
        force += face_force

    clamped = xyz[:, 0] == 0.
    np.testing.assert_array_equal(columns(nodes, ("fix_x", "fix_y", "fix_z")),
                                  np.tile(clamped[:, None], (1, 3)))
    np.testing.assert_array_equal(columns(nodes, ("load_x", "load_y", "load_z")), 0.)
    dofs = basis.nodal_dofs
    if isinstance(element, ElementTetP2):
        dofs = np.hstack((dofs, basis.edge_dofs))
    np.testing.assert_array_equal(np.sort(dofs.ravel()), np.arange(basis.N))
    points = basis.doflocs[:, dofs[0]].T
    fixed = basis.get_dofs(lambda p: p[0] == 0.).all()
    np.testing.assert_array_equal(np.sort(fixed), np.sort(dofs[:, points[:, 0] == 0.].ravel()))
    displacement = solve(*condense(stiffness, force, D=fixed))
    np.testing.assert_array_equal(displacement[fixed], 0.)
    residual = stiffness @ displacement - force
    nodal_forces = force[dofs].T
    np.testing.assert_allclose(nodal_forces.sum(axis=0), [-350., 0., -24.], rtol=0., atol=1e-10)
    np.testing.assert_allclose(np.cross(points, nodal_forces).sum(axis=0), [-12., -63.5, 175.],
                               rtol=0., atol=1e-10)
    support = points[:, 0] == 0.
    reactions = residual[dofs[:, support]].T
    np.testing.assert_allclose(residual[dofs[:, ~support]], 0., rtol=0., atol=1e-9)
    np.testing.assert_allclose(reactions.sum(axis=0), [350., 0., 24.], rtol=0., atol=1e-9)
    np.testing.assert_allclose(np.cross(points[support], reactions).sum(axis=0), [12., 63.5, -175.],
                               rtol=0., atol=1e-9)
    # Check the full reflected field, including P2 edge midpoints, not just probes on the midplane.
    indices = {tuple(p): i for i, p in enumerate(points)}
    if len(indices) != len(points):
        raise ValueError("coincident interpolation points in the reference box")
    reflected = [indices[(x, 1.-y, z)] for x, y, z in points]
    for name, vector in (("displacement", displacement), ("load", force), ("reaction", residual)):
        field = vector[dofs].T
        check_field("reflected " + name, field[reflected], field * [1., -1., 1.])

    stress = linear_stress(*lame)

    @Functional
    def energy(w):
        strain = sym_grad(w.displacement)
        return 0.5 * ddot(stress(strain), strain)

    cell_energy = energy.elemental(basis, displacement=basis.interpolate(displacement))
    check_field("independent energy vs external work", cell_energy.sum(), 0.5 * (force @ displacement))
    return Solution(basis, stiffness, displacement, force, residual, cell_energy)


def fixed_probes(solution):
    xyz = solution.basis.mesh.p.T
    def at(point):
        i, = np.flatnonzero(np.all(xyz == point, axis=1))
        return solution.displacement[solution.basis.nodal_dofs[:, i]] * 1e9

    center = at([2., 0.5, 0.25])
    return {"B_nm": float(np.linalg.norm(at([2., 0., 0.]))),
            "bottom_mid_nm": float(np.linalg.norm(at([2., 0.5, 0.]))),
            "center_nm": float(np.linalg.norm(center)), "center_uz_nm": float(center[2]),
            "energy_uJ": float(solution.cell_energy.sum() * 1e6)}


def order_comparison(p1, p2):
    basis = p2.basis
    u1 = p1.displacement[p1.basis.nodal_dofs]
    lifted = np.zeros(basis.N)
    lifted[basis.nodal_dofs] = u1
    lifted[basis.edge_dofs] = u1[:, basis.mesh.edges].mean(axis=1)
    e1, e2 = p1.cell_energy.sum(), p2.cell_energy.sum()
    check_field("P1 energy in P2 space", 0.5 * lifted @ (p2.stiffness @ lifted), e1)
    check_field("P1 load work in P2 space", lifted @ p2.force, p1.displacement @ p1.force)
    du = p2.displacement - lifted
    check_field("same-mesh Galerkin energy difference", e2-e1, 0.5 * du @ (p2.stiffness @ du))
    return {"P1": fixed_probes(p1), "P2": fixed_probes(p2),
            "P1_dofs": int(p1.basis.N), "P2_dofs": int(basis.N)}


def compare(job, native):
    # No native load, stiffness, displacement or reaction enters the reference solve.
    p1 = solve_reference(job, ElementTetP1())
    dofs = p1.basis.nodal_dofs
    u, load, reaction = (v[dofs].T for v in (p1.displacement, p1.force, p1.residual))
    cell_energy = p1.cell_energy
    seed = job["input_artifacts"]["seed"]
    for rows in (native["input"]["nodes"], native["nodes"]):
        np.testing.assert_array_equal(columns(rows, XYZ), columns(seed["nodes"], XYZ))
        np.testing.assert_array_equal([r["id"] for r in rows], [r["id"] for r in seed["nodes"]])
    fix = ("fix_x", "fix_y", "fix_z")
    np.testing.assert_array_equal(columns(native["input"]["nodes"], fix), columns(seed["nodes"], fix))
    if seed["elements"] != native["input"]["elements"]:
        raise ValueError("native and reference connectivity or material differ")
    np.testing.assert_array_equal([r["id"] for r in native["elements"]], [r["id"] for r in seed["elements"]])
    orders = order_comparison(p1, solve_reference(job, ElementTetP2()))
    return {
        "max_nodal_load_error_N": check_field("load", columns(native["input"]["nodes"], ("load_x", "load_y", "load_z")), load),
        "max_u_component_error_nm": 1e9 * check_field("u", columns(native["nodes"], ("ux", "uy", "uz")), u),
        "max_reaction_component_error_N": check_field("reaction", columns(native["nodes"], ("reaction_x", "reaction_y", "reaction_z")), reaction),
        "max_cell_energy_error_J": check_field("cell energy", [e["strain_energy_density"] * e["volume"] for e in native["elements"]], cell_energy),
        "relative_energy_error": check_field("total energy", native["total_strain_energy"], cell_energy.sum()) / cell_energy.sum(),
        "reference_energy_uJ": cell_energy.sum() * 1e6,
        "reference_peak_nm": float(np.linalg.norm(u, axis=1).max()) * 1e9,
        "reference_B_nm": orders["P1"]["B_nm"],
        "reference_center_uz_nm": orders["P1"]["center_uz_nm"],
        "order_comparison": orders,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workbench_jobs", type=Path)
    parser.add_argument("native_results", type=Path)
    args = parser.parse_args()
    reports = {}
    for job in json.loads(args.workbench_jobs.read_text())["symmetric_y"]:
        xyz = columns(job["input_artifacts"]["seed"]["nodes"], XYZ)
        grid = tuple(len(np.unique(axis)) - 1 for axis in xyz.T)
        if grid not in GRIDS:
            continue
        key = "x".join(map(str, grid))
        if key in reports:
            raise ValueError(f"duplicate grid: {key}")
        native = json.loads((args.native_results / f"native-{key}.json").read_text())
        reports[key] = compare(job, native)
    if len(reports) != len(GRIDS):
        raise ValueError("did not cross-check all required grids")
    mixed = {}
    for key in ("reference_B_nm", "reference_center_uz_nm"):
        b, x, z, xz = (reports[g][key] for g in ("4x2x2", "8x2x2", "4x2x4", "8x2x4"))
        mixed[key] = xz - x - z + b
    parent, wide = (reports[g]["order_comparison"] for g in ("8x2x4", "8x4x4"))
    width_pct = {order: {k: 100 * (value / parent[order][k] - 1)
                         for k, value in wide[order].items()} for order in ("P1", "P2")}
    print(json.dumps({"versions": {k: version(k) for k in ("scikit-fem", "numpy", "scipy")},
                      "grids": reports, "mixed_difference_nm": mixed,
                      "width_change_pct": width_pct}, allow_nan=False))


if __name__ == "__main__":
    main()
