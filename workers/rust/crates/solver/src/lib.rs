use kyuubiki_protocol::{Job, JobStatus, ProgressEvent};

mod acoustic_bar_1d;
mod acoustic_bar_1d_validation;
mod bar_1d;
mod bar_1d_validation;
mod beam_1d;
mod beam_1d_element;
mod beam_1d_system;
mod beam_1d_validation;
mod buckling_beam_1d;
mod buckling_frame_2d;
mod buckling_math;
mod buckling_sparse;
mod chain_tridiagonal;
mod cohesive_interface_1d;
mod cohesive_interface_2d;
mod cohesive_interface_3d;
mod cohesive_interface_mesh_2d;
mod cohesive_interface_mesh_2d_connector;
mod cohesive_interface_mesh_2d_control;
mod cohesive_interface_mesh_2d_frame;
mod cohesive_interface_mesh_2d_newton;
mod cohesive_interface_mesh_2d_plane;
mod cohesive_interface_mesh_2d_truss;
mod cohesive_interface_mesh_3d;
mod cohesive_interface_mesh_3d_control;
mod cohesive_interface_mesh_3d_newton;
mod cohesive_interface_mesh_3d_solid;
mod cohesive_interface_mesh_3d_topology;
mod cohesive_law;
mod dynamic_spring_1d_validation;
mod electric_conduction_interfaces;
mod electric_conduction_plane_2d;
mod electric_conduction_topology;
mod electrostatic_plane_2d;
mod electrostatic_plane_2d_element;
mod electrostatic_plane_2d_validation;
mod frame_2d;
mod frame_2d_arc_length;
mod frame_2d_branch_constraints;
mod frame_2d_branch_continuation;
mod frame_2d_branch_subspace;
mod frame_2d_branch_switch;
mod frame_2d_continuation_state;
mod frame_2d_corotational;
mod frame_2d_corotational_element;
mod frame_2d_element;
mod frame_2d_equilibrium_metrics;
mod frame_2d_fiber_damage;
mod frame_2d_fiber_section;
mod frame_2d_material_p_delta;
mod frame_2d_math;
mod frame_2d_p_delta;
mod frame_2d_parameter_path;
mod frame_2d_path_events;
mod frame_2d_residual_stress;
mod frame_2d_section_library;
mod frame_2d_section_polygon;
mod frame_2d_stability;
mod frame_2d_stability_metrics;
mod frame_2d_system;
mod frame_2d_transition_refinement;
mod frame_2d_validation;
mod frame_3d;
mod frame_3d_element;
mod frame_3d_math;
mod frame_energy;
mod harmonic_spring_1d;
mod harmonic_spring_linear;
mod heat_plane_2d;
mod heat_plane_2d_element;
mod heat_plane_2d_validation;
mod heat_plane_balance;
mod heat_plane_contact;
mod heat_plane_results;
mod linear_algebra;
mod linear_banded;
mod linear_binary_scale;
mod linear_cholesky;
mod linear_compensated;
mod linear_dense;
mod linear_solver_profile;
mod linear_spd;
mod linear_substitution;
mod linear_symmetric_tangent;
mod magnetostatic_bar_1d;
mod magnetostatic_bar_1d_validation;
mod magnetostatic_plane_2d;
mod magnetostatic_plane_2d_element;
mod magnetostatic_plane_2d_validation;
mod modal_frame_2d;
mod modal_frame_3d;
mod modal_frame_assembly;
mod modal_frame_spectrum;
mod modal_frame_topology;
mod modal_frame_validation;
mod modal_math;
mod modal_sparse;
mod modal_sparse_iteration;
#[cfg(test)]
mod modal_test_wide;
mod modal_tridiagonal;
mod nonlinear_spring_1d;
mod nonlinear_spring_1d_validation;
mod plane_2d;
mod plane_2d_math;
mod plane_2d_profile;
mod plane_2d_quad;
mod plane_2d_summary;
mod plane_2d_validation;
mod rigid_body_restraints_3d;
mod scalar_plane_kernel;
mod solid_tetra_3d;
mod solid_tetra_3d_element;
mod solid_tetra_3d_geometry;
mod solid_tetra_3d_validation;
pub mod solid_tetra_p2;
pub mod solver_control;
mod solver_postprocess;
mod spring;
mod spring_validation;
mod stokes_flow_plane_2d;
mod stokes_flow_plane_2d_results;
mod stokes_flow_plane_2d_validation;
mod symmetric_critical_mode;
mod symmetric_inertia;
mod thermal_bar_1d_fast;
mod thermal_frame_3d;
mod thermal_frame_3d_constraint_basis;
mod thermal_frame_3d_constraints;
mod thermal_frame_3d_validation;
mod thermal_plane_2d;
mod thermal_plane_2d_profile;
mod thermal_plane_2d_quad;
mod thermal_plane_2d_results;
mod thermal_plane_2d_solve;
mod thermal_plane_2d_util;
mod thermal_plane_2d_validation;
mod thermal_q9;
mod thermal_q9_element;
mod thermal_q9_validation;
pub use thermal_q9::{solve_thermal_q9_rect, validate_thermal_q9_rect_model};
mod thermal_truss;
mod thermal_truss_validation;
mod torsion_1d;
mod torsion_1d_validation;
mod transient_heat_bar_1d;
mod transient_heat_bar_1d_validation;
mod transient_history;
mod transient_spring_1d;
mod transport_bar_1d;
mod transport_bar_1d_numerics;
mod transport_bar_1d_validation;
mod truss;
mod truss_numerics;
mod truss_summary;
mod truss_validation;

#[cfg(test)]
mod solver_control_kernels_tests;

pub use acoustic_bar_1d::{solve_acoustic_bar_1d, solve_acoustic_bar_1d_owned};
pub use bar_1d::{
    solve_bar_1d, solve_bar_1d_owned, solve_electrostatic_bar_1d, solve_electrostatic_bar_1d_owned,
    solve_heat_bar_1d, solve_heat_bar_1d_owned, solve_thermal_bar_1d, solve_thermal_bar_1d_owned,
};
pub use beam_1d::{
    solve_beam_1d, solve_beam_1d_owned, solve_beam_1d_with_options, solve_thermal_beam_1d,
    solve_thermal_beam_1d_owned, solve_thermal_beam_1d_with_options,
};
pub use buckling_beam_1d::{solve_buckling_beam_1d, solve_buckling_beam_1d_owned};
pub use buckling_frame_2d::{solve_buckling_frame_2d, solve_buckling_frame_2d_owned};
pub use cohesive_interface_1d::{solve_cohesive_interface_1d, solve_cohesive_interface_1d_owned};
pub use cohesive_interface_2d::{solve_cohesive_interface_2d, solve_cohesive_interface_2d_owned};
pub use cohesive_interface_mesh_2d::{
    solve_cohesive_interface_mesh_2d, solve_cohesive_interface_mesh_2d_owned,
};
pub use cohesive_interface_mesh_3d::{
    solve_cohesive_interface_mesh_3d, solve_cohesive_interface_mesh_3d_owned,
};
pub use electric_conduction_plane_2d::{
    solve_electric_conduction_plane_quad_2d, solve_electric_conduction_plane_quad_2d_owned,
    solve_electric_conduction_plane_quad_2d_with_options,
};
pub use electrostatic_plane_2d::{
    solve_electrostatic_plane_quad_2d, solve_electrostatic_plane_quad_2d_owned,
    solve_electrostatic_plane_quad_2d_with_options, solve_electrostatic_plane_triangle_2d,
    solve_electrostatic_plane_triangle_2d_owned,
    solve_electrostatic_plane_triangle_2d_with_options,
};
pub use frame_2d::{
    solve_frame_2d, solve_frame_2d_owned, solve_frame_2d_with_options, solve_thermal_frame_2d,
    solve_thermal_frame_2d_owned, solve_thermal_frame_2d_with_options,
};
pub use frame_2d_material_p_delta::{
    solve_frame_2d_material_p_delta, solve_frame_2d_material_p_delta_owned,
};
pub use frame_2d_p_delta::{solve_frame_2d_p_delta, solve_frame_2d_p_delta_owned};
pub use frame_2d_parameter_path::{solve_frame_2d_p_delta_path, solve_frame_2d_p_delta_path_owned};
pub use frame_3d::{solve_frame_3d, solve_frame_3d_owned, solve_frame_3d_with_options};
pub use harmonic_spring_1d::{solve_harmonic_spring_1d, solve_harmonic_spring_1d_owned};
pub use heat_plane_2d::{
    HeatPlaneQuadMemoryStage, HeatPlaneQuadProfile, profile_heat_plane_quad_2d,
    profile_heat_plane_quad_2d_with_options, solve_heat_plane_quad_2d,
    solve_heat_plane_quad_2d_owned, solve_heat_plane_triangle_2d,
    solve_heat_plane_triangle_2d_owned, solve_heat_plane_triangle_2d_with_options,
};
pub use linear_solver_profile::{SpdPreconditioner, SpdSolveOptions};
pub use magnetostatic_bar_1d::{solve_magnetostatic_bar_1d, solve_magnetostatic_bar_1d_owned};
pub use magnetostatic_plane_2d::{
    solve_magnetostatic_plane_quad_2d, solve_magnetostatic_plane_quad_2d_owned,
    solve_magnetostatic_plane_quad_2d_with_options, solve_magnetostatic_plane_triangle_2d,
    solve_magnetostatic_plane_triangle_2d_owned,
    solve_magnetostatic_plane_triangle_2d_with_options,
};
pub use modal_frame_2d::{solve_modal_frame_2d, solve_modal_frame_2d_owned};
pub use modal_frame_3d::{solve_modal_frame_3d, solve_modal_frame_3d_owned};
pub use nonlinear_spring_1d::{
    solve_contact_gap_1d, solve_contact_gap_1d_owned, solve_nonlinear_spring_1d,
    solve_nonlinear_spring_1d_owned,
};
pub use plane_2d::{
    profile_plane_quad_2d, profile_plane_quad_2d_with_options,
    profile_plane_triangle_2d_with_options, solve_plane_quad_2d, solve_plane_quad_2d_owned,
    solve_plane_triangle_2d, solve_plane_triangle_2d_owned,
};
pub use plane_2d_profile::{
    PlaneProfileStage as PlaneQuadProfileStage, PlaneQuadProfile, PlaneTriangleProfile,
};
pub use solid_tetra_3d::{solve_solid_tetra_3d, solve_solid_tetra_3d_owned};
pub use spring::{
    solve_spring_1d, solve_spring_1d_owned, solve_spring_2d, solve_spring_2d_owned,
    solve_spring_3d, solve_spring_3d_owned,
};
pub use stokes_flow_plane_2d::{
    solve_stokes_flow_plane_quad_2d, solve_stokes_flow_plane_quad_2d_owned,
    solve_stokes_flow_plane_triangle_2d, solve_stokes_flow_plane_triangle_2d_owned,
};
pub use thermal_frame_3d::{
    solve_thermal_frame_3d, solve_thermal_frame_3d_owned, solve_thermal_frame_3d_with_options,
};
pub use thermal_plane_2d::{
    profile_thermal_plane_quad_2d_with_options, profile_thermal_plane_triangle_2d_with_options,
    solve_thermal_plane_quad_2d, solve_thermal_plane_quad_2d_owned,
    solve_thermal_plane_triangle_2d, solve_thermal_plane_triangle_2d_owned,
};
pub use thermal_plane_2d_profile::{
    ThermalPlaneProfileStage, ThermalPlaneQuadProfile, ThermalPlaneTriangleProfile,
};
pub use thermal_truss::{
    solve_thermal_truss_2d, solve_thermal_truss_2d_owned, solve_thermal_truss_2d_with_options,
    solve_thermal_truss_3d, solve_thermal_truss_3d_owned, solve_thermal_truss_3d_with_options,
};
pub use torsion_1d::{solve_torsion_1d, solve_torsion_1d_owned};
pub use transient_heat_bar_1d::{solve_transient_heat_bar_1d, solve_transient_heat_bar_1d_owned};
pub use transient_spring_1d::{solve_transient_spring_1d, solve_transient_spring_1d_owned};
pub use transport_bar_1d::{
    solve_advection_diffusion_bar_1d, solve_advection_diffusion_bar_1d_owned,
};
pub use truss::{
    Truss2dProfile, Truss2dProfileStage, profile_truss_2d, profile_truss_2d_with_options,
    solve_truss_2d, solve_truss_2d_owned, solve_truss_3d, solve_truss_3d_owned,
};

pub struct MockSolver {
    step_count: u64,
}

impl MockSolver {
    pub fn new(step_count: u64) -> Self {
        Self {
            step_count: step_count.max(1),
        }
    }

    pub fn solve(&self, job: &Job) -> Vec<ProgressEvent> {
        let mut events = Vec::with_capacity((self.step_count + 1) as usize);

        for step in 1..=self.step_count {
            let progress = step as f32 / self.step_count as f32;
            let mut event = ProgressEvent::new(job.job_id.clone(), JobStatus::Solving, progress);
            event.iteration = Some(step);
            event.residual = Some(1.0 / (step as f64 + 1.0));
            event.peak_memory = Some(512 + step * 32);
            event.message = Some(format!("mock solve step {step}/{}", self.step_count));
            events.push(event);
        }

        events.push(ProgressEvent::new(
            job.job_id.clone(),
            JobStatus::Completed,
            1.0,
        ));

        events
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod ci_test_partition_tests;

#[cfg(test)]
mod scalar_plane_benchmark;

#[cfg(test)]
mod solver_preparation_tests;

#[cfg(test)]
mod solver_postprocess_tests;

#[cfg(test)]
mod solver_sweep_tests;
