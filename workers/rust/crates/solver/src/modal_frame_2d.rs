use crate::frame_2d_math::{frame_local_stiffness, frame_transform, transform_frame_stiffness};
use crate::linear_algebra::{SparseMatrix, add_at};
use crate::modal_frame_assembly::{
    element_masses, validate_assembled_system, validate_element_stiffness,
};
use crate::modal_frame_spectrum::{checked_published_mode_shape, frame_eigenpairs};
use crate::modal_frame_validation::validate_modal_frame_2d_request;
use crate::modal_sparse::reduce_sparse_modal_system;
use crate::solver_control::{SolverStage, checkpoint_chunk};
use kyuubiki_protocol::{
    ModalFrame2dModeResult, SolveModalFrame2dRequest, SolveModalFrame2dResult,
};
use std::borrow::Cow;

#[path = "modal_frame_2d_ordering.rs"]
mod ordering;

#[cfg(test)]
#[path = "modal_stepped_cantilever_tests.rs"]
mod stepped_tests;

pub fn solve_modal_frame_2d(
    request: &SolveModalFrame2dRequest,
) -> Result<SolveModalFrame2dResult, String> {
    solve_modal_frame_2d_internal(Cow::Borrowed(request))
}

pub fn solve_modal_frame_2d_owned(
    request: SolveModalFrame2dRequest,
) -> Result<SolveModalFrame2dResult, String> {
    solve_modal_frame_2d_internal(Cow::Owned(request))
}

fn solve_modal_frame_2d_internal(
    request: Cow<'_, SolveModalFrame2dRequest>,
) -> Result<SolveModalFrame2dResult, String> {
    validate_modal_frame_2d_request(request.as_ref())?;
    let order = ordering::NodeOrder::prepare(request.as_ref())?;
    let result = solve_assembled(request, order.as_ref())?;
    match order {
        Some(order) => order.restore(result),
        None => Ok(result),
    }
}

fn solve_assembled(
    request: Cow<'_, SolveModalFrame2dRequest>,
    order: Option<&ordering::NodeOrder>,
) -> Result<SolveModalFrame2dResult, String> {
    let dof_count = request.nodes.len() * 3;
    let mut stiffness = SparseMatrix::new(dof_count);
    let mut mass = vec![0.0; dof_count];
    let mut total_mass = 0.0;

    for (index, element) in request.elements.iter().enumerate() {
        checkpoint_chunk(
            SolverStage::ElementPrecompute,
            index,
            request.elements.len(),
        )?;
        let node_i = &request.nodes[element.node_i];
        let node_j = &request.nodes[element.node_j];
        let dx = node_j.x - node_i.x;
        let dy = node_j.y - node_i.y;
        let length = dx.hypot(dy);
        let c = dx / length;
        let s = dy / length;
        let local_stiffness = frame_local_stiffness(
            element.area,
            element.youngs_modulus,
            element.moment_of_inertia,
            length,
        );
        let transform = frame_transform(c, s);
        validate_element_stiffness(&element.id, "local", &local_stiffness)?;
        let element_stiffness = transform_frame_stiffness(&local_stiffness, &transform);
        validate_element_stiffness(&element.id, "global", &element_stiffness)?;
        let map = frame_dof_map(
            order.map_or(element.node_i, |order| order.index(element.node_i)),
            order.map_or(element.node_j, |order| order.index(element.node_j)),
        );

        for row in 0..6 {
            for column in 0..6 {
                add_at(
                    &mut stiffness,
                    map[row],
                    map[column],
                    element_stiffness[row][column],
                );
            }
        }

        let [element_mass, translational_mass, rotary_mass] =
            element_masses(&element.id, element.density, element.area, length)?;
        total_mass += element_mass;
        for node_index in [element.node_i, element.node_j] {
            let node_index = order.map_or(node_index, |order| order.index(node_index));
            mass[node_index * 3] += translational_mass;
            mass[node_index * 3 + 1] += translational_mass;
            mass[node_index * 3 + 2] += rotary_mass;
        }
    }

    validate_assembled_system(&stiffness, &mass, total_mass)?;
    let mut constrained = constrained_dofs(request.as_ref());
    if let Some(order) = order {
        for dof in &mut constrained {
            *dof = 3 * order.index(*dof / 3) + *dof % 3;
        }
    }
    let sparse_system = reduce_sparse_modal_system(&stiffness, &mass, &constrained)?;
    let free_dofs = sparse_system.free_dofs.clone();
    let eigenpairs = frame_eigenpairs(&sparse_system, request.mode_count)?;
    let allow_roundoff = eigenpairs.pairs.len() == 1;

    let modes = eigenpairs
        .pairs
        .into_iter()
        .enumerate()
        .map(|(index, (eigenvalue, vector))| {
            let natural_frequency_rad_s = eigenvalue.sqrt();
            let natural_frequency_hz = natural_frequency_rad_s / std::f64::consts::TAU;
            let period_s = 1.0 / natural_frequency_hz;
            if !period_s.is_finite() {
                return Err("modal frame period is not representable".to_string());
            }
            let (shape, participation_norm) = checked_published_mode_shape(
                &sparse_system,
                &vector,
                &mass,
                dof_count,
                eigenvalue,
                eigenpairs.residual_tolerance,
                allow_roundoff,
            )?;
            Ok(ModalFrame2dModeResult {
                index,
                eigenvalue_rad_s_squared: eigenvalue,
                natural_frequency_rad_s,
                natural_frequency_hz,
                period_s,
                participation_norm,
                shape,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;

    if modes.is_empty() {
        return Err("modal frame 2d did not produce a positive finite mode".to_string());
    }

    let min_frequency_hz = modes
        .iter()
        .map(|mode| mode.natural_frequency_hz)
        .fold(f64::INFINITY, f64::min);
    let max_frequency_hz = modes
        .iter()
        .map(|mode| mode.natural_frequency_hz)
        .fold(0.0_f64, f64::max);

    Ok(SolveModalFrame2dResult {
        input: request.into_owned(),
        modes,
        free_dofs,
        total_mass,
        min_frequency_hz,
        max_frequency_hz,
    })
}

fn constrained_dofs(request: &SolveModalFrame2dRequest) -> Vec<usize> {
    request
        .nodes
        .iter()
        .enumerate()
        .flat_map(|(index, node)| {
            let mut dofs = Vec::new();
            if node.fix_x {
                dofs.push(index * 3);
            }
            if node.fix_y {
                dofs.push(index * 3 + 1);
            }
            if node.fix_rz {
                dofs.push(index * 3 + 2);
            }
            dofs
        })
        .collect()
}

fn frame_dof_map(node_i: usize, node_j: usize) -> [usize; 6] {
    [
        node_i * 3,
        node_i * 3 + 1,
        node_i * 3 + 2,
        node_j * 3,
        node_j * 3 + 1,
        node_j * 3 + 2,
    ]
}
