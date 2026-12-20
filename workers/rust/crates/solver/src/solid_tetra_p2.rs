//! Straight-sided ten-node tetrahedra, homogeneous isotropic elasticity per cell.
//! Corner loads are point forces; never pass equivalent P1 pressure loads as well.
use crate::linear_algebra::{
    PrescribedSystemValidator, SparseMatrix, add_at, reduce_sparse_system, solve_spd_system,
    sparse_residual_vector, sparse_row_reaction, stable_l2_norm,
};
use crate::solid_tetra_3d_geometry::TetraGeometry;
use crate::solid_tetra_3d_validation::validate_request;
use crate::solver_control::{SolverStage, checkpoint_chunk};
use kyuubiki_protocol::SolveSolidTetra3dRequest;
use std::collections::{BTreeMap, BTreeSet};

#[path = "solid_tetra_p2_direct.rs"]
mod direct;

const EDGES: [[usize; 2]; 6] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
const FACES: [[usize; 3]; 4] = [[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]];

/// One exterior triangle, in any vertex order. Positive pressure acts inward.
#[derive(Clone, Copy, Debug)]
pub struct Boundary {
    pub vertices: [usize; 3],
    pub pressure_pa: f64,
    pub traction_pa: [f64; 3],
    pub fix: [bool; 3],
}

#[derive(Debug)]
pub struct Node {
    pub position: [f64; 3],
    pub displacement: [f64; 3],
    pub load: [f64; 3],
    pub reaction: [f64; 3],
}

#[derive(Debug)]
pub struct Solution {
    /// Input corners come first. Each distinct mesh edge contributes one midpoint.
    pub nodes: Vec<Node>,
    /// Per input cell: corners a,b,c,d then midpoints ab,ac,ad,bc,bd,cd.
    pub cells: Vec<[usize; 10]>,
    pub total_strain_energy: f64,
}

fn sorted<const N: usize>(mut ids: [usize; N]) -> [usize; N] {
    ids.sort_unstable();
    ids
}

pub fn solve(
    mut mesh: SolveSolidTetra3dRequest,
    boundary: &[Boundary],
) -> Result<Solution, String> {
    let mut prescribed = BTreeMap::new();
    for face in boundary {
        if !face.pressure_pa.is_finite()
            || !face.traction_pa.iter().all(|t| t.is_finite())
            || prescribed.insert(sorted(face.vertices), face).is_some()
        {
            return Err("P2 boundary: repeated face or nonfinite pressure".into());
        }
        for i in face.vertices {
            let n = mesh.nodes.get_mut(i).ok_or("P2 boundary: missing vertex")?;
            n.fix_x |= face.fix[0];
            n.fix_y |= face.fix[1];
            n.fix_z |= face.fix[2];
        }
    }
    validate_request(&mesh)?;
    let mut points: Vec<_> = mesh.nodes.iter().map(|n| [n.x, n.y, n.z]).collect();
    let mut fixed: Vec<_> = mesh
        .nodes
        .iter()
        .map(|n| [n.fix_x, n.fix_y, n.fix_z])
        .collect();
    let mut forces: Vec<_> = mesh
        .nodes
        .iter()
        .map(|n| [n.load_x, n.load_y, n.load_z])
        .collect();
    let mut edges = BTreeMap::new();
    let mut face_counts = BTreeMap::<[usize; 3], u8>::new();
    let mut seen_cells = BTreeSet::new();
    let mut cells = Vec::with_capacity(mesh.elements.len());
    let mut geometries = Vec::with_capacity(mesh.elements.len());
    for (idx, e) in mesh.elements.iter().enumerate() {
        checkpoint_chunk(SolverStage::ElementPrecompute, idx, mesh.elements.len())?;
        let v = [e.node_a, e.node_b, e.node_c, e.node_d];
        if !seen_cells.insert(sorted(v)) {
            return Err("P2 mesh: duplicate cell".into());
        }
        let geom = TetraGeometry::new(v.map(|i| points[i]), &e.id)?;
        let mut cell = [0; 10];
        cell[..4].copy_from_slice(&v);
        for (k, [i, j]) in EDGES.into_iter().enumerate() {
            cell[4 + k] = *edges.entry(sorted([v[i], v[j]])).or_insert_with(|| {
                let p = std::array::from_fn(|a| points[v[i]][a].midpoint(points[v[j]][a]));
                points.push(p);
                forces.push([0.; 3]);
                fixed.push([false; 3]);
                points.len() - 1
            });
        }
        for (opposite, f) in FACES.into_iter().enumerate() {
            let key = sorted(f.map(|i| v[i]));
            let count = face_counts.entry(key).or_default();
            *count += 1;
            if *count > 2 {
                return Err("P2 mesh: nonmanifold face".into());
            }
            if let Some(face) = prescribed.get(&key) {
                if *count != 1 {
                    return Err("P2 boundary: interior face".into());
                }
                // The triangle integral of each corner shape is zero. For each
                // edge shape it is area/3, and V grad(L_opp) points inward.
                let normal_area = geom.barycentric_gradients()[opposite].map(|g| geom.volume * g);
                let area_third = normal_area[0].hypot(normal_area[1]).hypot(normal_area[2]);
                let share: [f64; 3] = std::array::from_fn(|a| {
                    normal_area[a] * face.pressure_pa + area_third * face.traction_pa[a]
                });
                for [i, j] in [[0, 1], [0, 2], [1, 2]] {
                    let id = edges[&[key[i], key[j]]];
                    for (a, value) in share.into_iter().enumerate() {
                        fixed[id][a] |= face.fix[a];
                        forces[id][a] += value;
                    }
                }
            }
        }
        cells.push(cell);
        geometries.push(geom);
    }
    if prescribed.keys().any(|k| !face_counts.contains_key(k)) {
        return Err("P2 boundary: triangle is not a mesh face".into());
    }
    if !forces.iter().flatten().all(|f| f.is_finite()) {
        return Err("P2 equivalent load is not representable".into());
    }
    let mut matrix = SparseMatrix::with_uniform_row_capacity(points.len() * 3, 48);
    for (idx, ((cell, geom), e)) in cells
        .iter()
        .zip(&geometries)
        .zip(&mesh.elements)
        .enumerate()
    {
        checkpoint_chunk(SolverStage::ElementAssembly, idx, cells.len())?;
        assemble(&mut matrix, cell, geom, e.youngs_modulus, e.poisson_ratio)?;
    }
    let constrained: Vec<_> = fixed
        .iter()
        .flatten()
        .enumerate()
        .filter_map(|(i, f)| f.then_some(i))
        .collect();
    let rhs = forces.as_flattened();
    let (reduced, load, free) = reduce_sparse_system(&matrix, rhs, &constrained)?;
    let mut u = vec![0.; rhs.len()];
    let direct = direct::OrderedDirect::prepare(&reduced, &free, &points)?;
    let solve = |b: &[f64]| match &direct {
        Some(factor) => factor.solve(b),
        None => solve_spd_system(&reduced, b),
    };
    let mut solution = solve(&load)?;
    // Small per-row iterative residuals can accumulate across a clamped face.
    let residual = sparse_residual_vector(&reduced, &load, &solution)?;
    if stable_l2_norm(residual.iter().copied()) > 1e-12 * stable_l2_norm(load.iter().copied()) {
        for (v, delta) in solution.iter_mut().zip(solve(&residual)?) {
            *v += delta;
        }
    }
    if direct.is_some() {
        use crate::linear_algebra::{SPARSE_RESIDUAL_TOLERANCE, sparse_solution_backward_error};
        let error =
            sparse_solution_backward_error(&reduced, &load, &solution, SPARSE_RESIDUAL_TOLERANCE)?;
        if error > SPARSE_RESIDUAL_TOLERANCE {
            return Err(format!(
                "P2 ordered solve failed original equation validation: {error:e}"
            ));
        }
    }
    for (i, value) in free.into_iter().zip(solution) {
        u[i] = value;
    }
    PrescribedSystemValidator::new_homogeneous(&matrix, &constrained)?.validate(rhs, &u)?;
    let mut energy = 0.;
    let mut nodes = Vec::with_capacity(points.len());
    for (i, position) in points.into_iter().enumerate() {
        checkpoint_chunk(SolverStage::ResultNodes, i, forces.len())?;
        let mut reaction = [0.; 3];
        let displacement = std::array::from_fn(|a| u[i * 3 + a]);
        for (a, component) in reaction.iter_mut().enumerate() {
            let d = i * 3 + a;
            let internal = matrix
                .row_entries(d)
                .iter()
                .map(|&(j, k)| k * u[j])
                .sum::<f64>();
            if fixed[i][a] {
                *component = sparse_row_reaction(matrix.row_entries(d), rhs[d], &u)?;
            }
            if !internal.is_finite() || !component.is_finite() {
                return Err("P2 internal force is not representable".into());
            }
            energy += 0.5 * u[d] * internal;
        }
        nodes.push(Node {
            position,
            displacement,
            load: forces[i],
            reaction,
        });
    }
    if !energy.is_finite() || energy < 0. {
        return Err("P2 strain energy is not representable".into());
    }
    Ok(Solution {
        nodes,
        cells,
        total_strain_energy: energy,
    })
}

fn assemble(
    matrix: &mut SparseMatrix,
    cell: &[usize; 10],
    geom: &TetraGeometry,
    young: f64,
    nu: f64,
) -> Result<(), String> {
    let mu = 0.5 * young / (1. + nu);
    let lambda = mu * (2. * nu / (1. - 2. * nu));
    let gradients = geom.barycentric_gradients();
    // Four equal-weight points integrate the quadratic gradient products exactly.
    let low = (5. - 5.0_f64.sqrt()) / 20.;
    let mut local = [[0.; 30]; 30];
    for q in 0..4 {
        let mut l = [low; 4];
        l[q] = 1. - 3. * low;
        let g: [[f64; 3]; 10] = std::array::from_fn(|n| {
            if n < 4 {
                gradients[n].map(|x| (4. * l[n] - 1.) * x)
            } else {
                let [i, j] = EDGES[n - 4];
                std::array::from_fn(|a| 4. * (l[i] * gradients[j][a] + l[j] * gradients[i][a]))
            }
        });
        for i in 0..10 {
            for j in i..10 {
                let dot = (0..3).map(|a| g[i][a] * g[j][a]).sum::<f64>();
                for a in 0..3 {
                    for b in 0..3 {
                        if i == j && b < a {
                            continue;
                        }
                        local[i * 3 + a][j * 3 + b] += (geom.volume / 4.)
                            * (lambda * g[i][a] * g[j][b]
                                + mu * g[i][b] * g[j][a]
                                + if a == b { mu * dot } else { 0. });
                    }
                }
            }
        }
    }
    let dof = |d: usize| cell[d / 3] * 3 + d % 3;
    for (i, row) in local.iter().enumerate() {
        for (j, &k) in row.iter().enumerate().skip(i) {
            if !k.is_finite() {
                return Err("P2 element stiffness is not representable".into());
            }
            if k != 0. {
                add_at(matrix, dof(i), dof(j), k);
                if i != j {
                    add_at(matrix, dof(j), dof(i), k);
                }
            }
        }
    }
    Ok(())
}
