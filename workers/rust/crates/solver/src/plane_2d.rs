use std::{borrow::Cow, time::Instant};

use crate::linear_algebra::{SparseMatrix, add_at, sparse_row_reaction};
use crate::linear_solver_profile::{SpdPreconditioner, SpdSolveOptions};
use crate::plane_2d_math::{plane_triangle_state, precompute_plane_triangle_element};
use crate::plane_2d_profile::{
    PlaneProfileStage, PlaneQuadProfile, PlaneTriangleProfile,
    profile_plane_displacements_with_options, push_plane_profile_stage,
};
use crate::plane_2d_quad::{PlaneQuadComputed, plane_quad_state, precompute_plane_quad_element};
use crate::plane_2d_summary::{
    max_plane_displacement, max_quad_strain_energy_density, max_quad_stress,
    max_triangle_strain_energy_density, max_triangle_stress, quad_total_strain_energy,
    triangle_total_strain_energy, validate_plane_result,
};
use crate::plane_2d_validation::{validate_plane_quad_request, validate_plane_request};
use crate::solver_control::SolverStage;
use crate::solver_postprocess::try_collect_results;
use kyuubiki_protocol::{
    PlaneNodeInput, PlaneNodeResult, PlaneQuadElementResult, PlaneTriangleElementResult,
    SolvePlaneQuad2dRequest, SolvePlaneQuad2dResult, SolvePlaneTriangle2dRequest,
    SolvePlaneTriangle2dResult,
};

const PLANE_IC0_NODE_THRESHOLD: usize = 90_000;

pub fn solve_plane_triangle_2d(
    request: &SolvePlaneTriangle2dRequest,
) -> Result<SolvePlaneTriangle2dResult, String> {
    solve_plane_triangle_2d_internal(
        Cow::Borrowed(request),
        false,
        default_plane_options(request.nodes.len()),
    )
    .map(|profile| profile.result)
}

pub fn solve_plane_triangle_2d_owned(
    request: SolvePlaneTriangle2dRequest,
) -> Result<SolvePlaneTriangle2dResult, String> {
    let options = default_plane_options(request.nodes.len());
    solve_plane_triangle_2d_internal(Cow::Owned(request), false, options)
        .map(|profile| profile.result)
}

pub fn profile_plane_triangle_2d_with_options(
    request: &SolvePlaneTriangle2dRequest,
    solve_options: SpdSolveOptions,
) -> Result<PlaneTriangleProfile, String> {
    solve_plane_triangle_2d_internal(Cow::Borrowed(request), true, solve_options)
}

fn solve_plane_triangle_2d_internal(
    request: Cow<'_, SolvePlaneTriangle2dRequest>,
    collect_stages: bool,
    solve_options: SpdSolveOptions,
) -> Result<PlaneTriangleProfile, String> {
    validate_plane_request(request.as_ref())?;

    let dof_count = request.nodes.len() * 2;
    let mut global_stiffness = SparseMatrix::new(dof_count);
    let mut force_vector = vec![0.0; dof_count];
    let mut stages = Vec::new();
    let mut stage_started = Instant::now();
    let computed_elements = request
        .elements
        .iter()
        .map(|element| precompute_plane_triangle_element(request.as_ref(), element))
        .collect::<Result<Vec<_>, String>>()?;
    push_plane_profile_stage(&mut stages, collect_stages, "precompute", stage_started);

    stage_started = Instant::now();
    for (index, node) in request.nodes.iter().enumerate() {
        force_vector[index * 2] = node.load_x;
        force_vector[index * 2 + 1] = node.load_y;
    }

    for (element, computed) in request.elements.iter().zip(computed_elements.iter()) {
        let map = triangle_dof_map(element.node_i, element.node_j, element.node_k);
        for row in 0..6 {
            for column in 0..6 {
                add_at(
                    &mut global_stiffness,
                    map[row],
                    map[column],
                    computed.stiffness[row][column],
                );
            }
        }
    }
    push_plane_profile_stage(
        &mut stages,
        collect_stages,
        "assemble_global",
        stage_started,
    );

    stage_started = Instant::now();
    let displacement_profile = profile_plane_displacements_with_options(
        &request.nodes,
        &global_stiffness,
        &force_vector,
        solve_options,
    )?;
    let displacements = displacement_profile.displacements;
    push_plane_profile_stage(&mut stages, collect_stages, "solve_system", stage_started);
    if collect_stages {
        stages.extend(
            displacement_profile
                .stages
                .into_iter()
                .map(|stage| PlaneProfileStage {
                    label: stage.label,
                    rss_kib: stage.rss_kib,
                    elapsed_ms: stage.elapsed_ms,
                }),
        );
    }

    stage_started = Instant::now();
    let nodes = build_plane_nodes(&request.nodes, &displacements, &global_stiffness)?;
    let elements = try_collect_results(
        SolverStage::ResultElements,
        request
            .elements
            .iter()
            .zip(computed_elements.iter())
            .enumerate()
            .map(|(index, (element, computed))| {
                let element_displacements = triangle_displacements(
                    &displacements,
                    element.node_i,
                    element.node_j,
                    element.node_k,
                );
                let state = plane_triangle_state(computed, &element_displacements);
                validate_plane_result(
                    &element.id,
                    &[
                        computed.area,
                        state.strain[0],
                        state.strain[1],
                        state.strain[2],
                        state.stress[0],
                        state.stress[1],
                        state.stress[2],
                        state.principal_stress_1,
                        state.principal_stress_2,
                        state.max_in_plane_shear,
                        state.von_mises,
                        state.strain_energy_density,
                    ],
                )?;

                Ok(PlaneTriangleElementResult {
                    index,
                    id: element.id.clone(),
                    node_i: element.node_i,
                    node_j: element.node_j,
                    node_k: element.node_k,
                    area: computed.area,
                    strain_x: state.strain[0],
                    strain_y: state.strain[1],
                    gamma_xy: state.strain[2],
                    stress_x: state.stress[0],
                    stress_y: state.stress[1],
                    tau_xy: state.stress[2],
                    principal_stress_1: state.principal_stress_1,
                    principal_stress_2: state.principal_stress_2,
                    max_in_plane_shear: state.max_in_plane_shear,
                    von_mises: state.von_mises,
                    strain_energy_density: state.strain_energy_density,
                })
            }),
    )?;
    let total_strain_energy = triangle_total_strain_energy(&elements, &request.elements)?;
    let max_strain_energy_density = max_triangle_strain_energy_density(&elements);
    push_plane_profile_stage(&mut stages, collect_stages, "assemble", stage_started);

    Ok(PlaneTriangleProfile {
        result: SolvePlaneTriangle2dResult {
            input: request.into_owned(),
            max_displacement: max_plane_displacement(&nodes),
            max_stress: max_triangle_stress(&elements),
            total_strain_energy,
            max_strain_energy_density,
            nodes,
            elements,
        },
        solver_iterations: displacement_profile.solver_iterations,
        solver_matrix_non_zero_count: displacement_profile.solver_matrix_non_zero_count,
        solver_residual_norm: displacement_profile.solver_residual_norm,
        stages,
    })
}

pub fn solve_plane_quad_2d(
    request: &SolvePlaneQuad2dRequest,
) -> Result<SolvePlaneQuad2dResult, String> {
    solve_plane_quad_2d_internal(
        Cow::Borrowed(request),
        false,
        default_plane_options(request.nodes.len()),
    )
    .map(|profile| profile.result)
}

pub fn solve_plane_quad_2d_owned(
    request: SolvePlaneQuad2dRequest,
) -> Result<SolvePlaneQuad2dResult, String> {
    let options = default_plane_options(request.nodes.len());
    solve_plane_quad_2d_internal(Cow::Owned(request), false, options).map(|profile| profile.result)
}

pub fn profile_plane_quad_2d(
    request: &SolvePlaneQuad2dRequest,
) -> Result<PlaneQuadProfile, String> {
    profile_plane_quad_2d_with_options(request, default_plane_options(request.nodes.len()))
}

pub fn profile_plane_quad_2d_with_options(
    request: &SolvePlaneQuad2dRequest,
    solve_options: SpdSolveOptions,
) -> Result<PlaneQuadProfile, String> {
    solve_plane_quad_2d_internal(Cow::Borrowed(request), true, solve_options)
}

fn solve_plane_quad_2d_internal(
    request: Cow<'_, SolvePlaneQuad2dRequest>,
    collect_stages: bool,
    solve_options: SpdSolveOptions,
) -> Result<PlaneQuadProfile, String> {
    validate_plane_quad_request(request.as_ref())?;

    let dof_count = request.nodes.len() * 2;
    let mut global_stiffness = SparseMatrix::new(dof_count);
    let mut force_vector = vec![0.0; dof_count];
    let mut stages = Vec::new();
    let mut stage_started = Instant::now();
    let computed_elements = request
        .elements
        .iter()
        .map(|element| precompute_plane_quad_element(request.as_ref(), element))
        .collect::<Result<Vec<_>, String>>()?;
    push_plane_profile_stage(&mut stages, collect_stages, "precompute", stage_started);

    stage_started = Instant::now();
    for (index, node) in request.nodes.iter().enumerate() {
        force_vector[index * 2] = node.load_x;
        force_vector[index * 2 + 1] = node.load_y;
    }

    for (element, computed) in request.elements.iter().zip(computed_elements.iter()) {
        let map = quad_dof_map(
            element.node_i,
            element.node_j,
            element.node_k,
            element.node_l,
        );
        for row in 0..8 {
            for column in 0..8 {
                add_at(
                    &mut global_stiffness,
                    map[row],
                    map[column],
                    computed.stiffness[row][column],
                );
            }
        }
    }
    push_plane_profile_stage(
        &mut stages,
        collect_stages,
        "assemble_global",
        stage_started,
    );

    stage_started = Instant::now();
    let displacement_profile = profile_plane_displacements_with_options(
        &request.nodes,
        &global_stiffness,
        &force_vector,
        solve_options,
    )?;
    let displacements = displacement_profile.displacements;
    push_plane_profile_stage(&mut stages, collect_stages, "solve_system", stage_started);
    if collect_stages {
        stages.extend(
            displacement_profile
                .stages
                .into_iter()
                .map(|stage| PlaneProfileStage {
                    label: stage.label,
                    rss_kib: stage.rss_kib,
                    elapsed_ms: stage.elapsed_ms,
                }),
        );
    }

    stage_started = Instant::now();
    let nodes = build_plane_nodes(&request.nodes, &displacements, &global_stiffness)?;
    let elements = build_plane_quad_elements(request.as_ref(), &computed_elements, &displacements)?;
    let total_strain_energy = quad_total_strain_energy(&elements, &request.elements)?;
    let max_strain_energy_density = max_quad_strain_energy_density(&elements);
    push_plane_profile_stage(&mut stages, collect_stages, "assemble", stage_started);

    Ok(PlaneQuadProfile {
        result: SolvePlaneQuad2dResult {
            input: request.into_owned(),
            max_displacement: max_plane_displacement(&nodes),
            max_stress: max_quad_stress(&elements),
            total_strain_energy,
            max_strain_energy_density,
            nodes,
            elements,
        },
        solver_iterations: displacement_profile.solver_iterations,
        solver_matrix_non_zero_count: displacement_profile.solver_matrix_non_zero_count,
        solver_residual_norm: displacement_profile.solver_residual_norm,
        stages,
    })
}

fn build_plane_quad_elements(
    request: &SolvePlaneQuad2dRequest,
    computed_elements: &[PlaneQuadComputed],
    displacements: &[f64],
) -> Result<Vec<PlaneQuadElementResult>, String> {
    try_collect_results(
        SolverStage::ResultElements,
        request
            .elements
            .iter()
            .zip(computed_elements.iter())
            .enumerate()
            .map(|(index, (element, computed))| {
                let state = plane_quad_state(
                    computed,
                    &quad_displacements(
                        displacements,
                        element.node_i,
                        element.node_j,
                        element.node_k,
                        element.node_l,
                    ),
                );
                validate_plane_result(
                    &element.id,
                    &[
                        computed.area,
                        state.strain[0],
                        state.strain[1],
                        state.strain[2],
                        state.stress[0],
                        state.stress[1],
                        state.stress[2],
                        state.principal_stress_1,
                        state.principal_stress_2,
                        state.max_in_plane_shear,
                        state.von_mises,
                        state.strain_energy_density,
                    ],
                )?;

                Ok(PlaneQuadElementResult {
                    index,
                    id: element.id.clone(),
                    node_i: element.node_i,
                    node_j: element.node_j,
                    node_k: element.node_k,
                    node_l: element.node_l,
                    area: computed.area,
                    strain_x: state.strain[0],
                    strain_y: state.strain[1],
                    gamma_xy: state.strain[2],
                    stress_x: state.stress[0],
                    stress_y: state.stress[1],
                    tau_xy: state.stress[2],
                    principal_stress_1: state.principal_stress_1,
                    principal_stress_2: state.principal_stress_2,
                    max_in_plane_shear: state.max_in_plane_shear,
                    von_mises: state.von_mises,
                    strain_energy_density: state.strain_energy_density,
                })
            }),
    )
}

fn build_plane_nodes(
    nodes: &[PlaneNodeInput],
    displacements: &[f64],
    original: &SparseMatrix,
) -> Result<Vec<PlaneNodeResult>, String> {
    try_collect_results(
        SolverStage::ResultNodes,
        nodes.iter().enumerate().map(|(index, node)| {
            let ux = displacements[index * 2];
            let uy = displacements[index * 2 + 1];
            let displacement_magnitude = ux.hypot(uy);
            if !displacement_magnitude.is_finite() {
                return Err(format!(
                    "plane node {}: displacement is not representable",
                    node.id
                ));
            }
            Ok(PlaneNodeResult {
                index,
                id: node.id.clone(),
                x: node.x,
                y: node.y,
                ux,
                uy,
                displacement_magnitude,
                reaction_x: node
                    .fix_x
                    .then(|| {
                        sparse_row_reaction(
                            original.row_entries(2 * index),
                            node.load_x,
                            displacements,
                        )
                    })
                    .transpose()?,
                reaction_y: node
                    .fix_y
                    .then(|| {
                        sparse_row_reaction(
                            original.row_entries(2 * index + 1),
                            node.load_y,
                            displacements,
                        )
                    })
                    .transpose()?,
            })
        }),
    )
}

fn triangle_dof_map(node_i: usize, node_j: usize, node_k: usize) -> [usize; 6] {
    [
        node_i * 2,
        node_i * 2 + 1,
        node_j * 2,
        node_j * 2 + 1,
        node_k * 2,
        node_k * 2 + 1,
    ]
}

fn triangle_displacements(
    displacements: &[f64],
    node_i: usize,
    node_j: usize,
    node_k: usize,
) -> [f64; 6] {
    let map = triangle_dof_map(node_i, node_j, node_k);
    std::array::from_fn(|index| displacements[map[index]])
}

fn quad_dof_map(node_i: usize, node_j: usize, node_k: usize, node_l: usize) -> [usize; 8] {
    [
        node_i * 2,
        node_i * 2 + 1,
        node_j * 2,
        node_j * 2 + 1,
        node_k * 2,
        node_k * 2 + 1,
        node_l * 2,
        node_l * 2 + 1,
    ]
}

fn quad_displacements(
    displacements: &[f64],
    node_i: usize,
    node_j: usize,
    node_k: usize,
    node_l: usize,
) -> [f64; 8] {
    let map = quad_dof_map(node_i, node_j, node_k, node_l);
    std::array::from_fn(|index| displacements[map[index]])
}

fn default_plane_options(node_count: usize) -> SpdSolveOptions {
    SpdSolveOptions {
        preconditioner: if node_count >= PLANE_IC0_NODE_THRESHOLD {
            SpdPreconditioner::IncompleteCholesky
        } else {
            SpdPreconditioner::Jacobi
        },
        progress_interval: None,
    }
}

#[cfg(test)]
mod tests {
    use super::{PLANE_IC0_NODE_THRESHOLD, default_plane_options};
    use crate::SpdPreconditioner;

    #[test]
    fn large_plane_models_default_to_ic0() {
        assert_eq!(
            default_plane_options(PLANE_IC0_NODE_THRESHOLD).preconditioner,
            SpdPreconditioner::IncompleteCholesky
        );
        assert_eq!(
            default_plane_options(PLANE_IC0_NODE_THRESHOLD - 1).preconditioner,
            SpdPreconditioner::Jacobi
        );
    }
}
