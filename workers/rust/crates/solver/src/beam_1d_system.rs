use crate::beam_1d_element::{BeamElement, BeamRecovery, finite_fields};
use crate::linear_algebra::{
    PrescribedSystemValidator, SparseMatrix, add_at, reduce_sparse_system,
    solve_spd_system_profile_with_options,
};
use crate::linear_solver_profile::SpdSolveOptions;
use crate::solver_control::{SolverStage, checkpoint, checkpoint_chunk};
use crate::solver_postprocess::restore_solution;

#[path = "beam_1d_chain.rs"]
mod chain;

pub(super) struct BeamSolution {
    pub displacements: Vec<f64>,
    actions: Option<Vec<[f64; 4]>>,
}

impl BeamSolution {
    pub fn recover(
        &self,
        index: usize,
        element: &BeamElement<'_>,
        section: f64,
    ) -> Result<BeamRecovery, String> {
        match &self.actions {
            Some(actions) => element.recover_actions(actions[index], section),
            None => element.recover(&self.displacements, section),
        }
    }
}

pub(super) fn solve_system<'a>(
    nodes: impl ExactSizeIterator<Item = (f64, f64, bool, bool)>,
    elements: impl ExactSizeIterator<Item = Result<BeamElement<'a>, String>>,
    options: Option<SpdSolveOptions>,
) -> Result<BeamSolution, String> {
    checkpoint(SolverStage::LinearPrepare, 0)?;
    let node_count = nodes.len();
    let dof_count = node_count * 2;
    let mut stiffness = SparseMatrix::new(dof_count);
    let mut forces = vec![0.0; dof_count];
    let mut constrained = Vec::new();
    for (index, (load, moment, fix_y, fix_rz)) in nodes.enumerate() {
        forces[index * 2] = load;
        forces[index * 2 + 1] = moment;
        if fix_y {
            constrained.push(index * 2);
        }
        if fix_rz {
            constrained.push(index * 2 + 1);
        }
        checkpoint_chunk(SolverStage::LinearPrepare, index + 1, node_count)?;
    }
    checkpoint(SolverStage::ElementAssembly, 0)?;
    let count = elements.len();
    // An explicit SPD request is also used for preconditioner comparisons.
    let mut chain = if options.is_none() {
        chain::Cantilever::candidate(&constrained, &forces, count)
    } else {
        None
    };
    for (index, element) in elements.enumerate() {
        let element = element?;
        if let Some(candidate) = &mut chain {
            if !candidate.push(&element) {
                chain = None;
            }
        }
        for (row, &global_row) in element.dofs.iter().enumerate() {
            forces[global_row] += element.load[row];
            finite_fields(element.id, "assembled load", &[forces[global_row]])?;
            for (column, &global_column) in element.dofs.iter().enumerate() {
                add_at(
                    &mut stiffness,
                    global_row,
                    global_column,
                    element.stiffness[row][column],
                );
            }
        }
        checkpoint_chunk(SolverStage::ElementAssembly, index + 1, count)?;
    }
    // Fixed DOFs must not hide overflow when the reduced system is empty.
    checkpoint(SolverStage::SparseValidateMatrix, 0)?;
    for row in 0..dof_count {
        if stiffness
            .row_entries(row)
            .iter()
            .any(|(_, value)| !value.is_finite())
        {
            return Err("1d beam assembled stiffness is not representable".into());
        }
        checkpoint_chunk(SolverStage::SparseValidateMatrix, row + 1, dof_count)?;
    }
    let direct = chain.map(chain::Cantilever::solve).transpose()?.flatten();
    let solution = if let Some(solution) = direct {
        solution
    } else {
        let (reduced, force, free) = reduce_sparse_system(&stiffness, &forces, &constrained)?;
        let profile =
            solve_spd_system_profile_with_options(&reduced, &force, options.unwrap_or_default())?;
        BeamSolution {
            displacements: restore_solution(dof_count, &[], &free, &profile.solution)?,
            actions: None,
        }
    };
    PrescribedSystemValidator::new_homogeneous(&stiffness, &constrained)?
        .validate(&forces, &solution.displacements)?;
    Ok(solution)
}
