use crate::models::BenchmarkWorkload;
use std::collections::BTreeMap;

/// Check every repetition before the next sample replaces these values.
/// A physical zero or a signed result is valid; a non-finite JSON number is not.
pub(super) fn validate_sample(
    first: f64,
    second: f64,
    residual: Option<f64>,
) -> Result<(), &'static str> {
    if !first.is_finite() || !second.is_finite() {
        return Err("non-finite workload output");
    }
    if residual.is_some_and(|value| !value.is_finite() || value < 0.0) {
        return Err("invalid solver residual norm");
    }
    Ok(())
}

/// The timed kernels return two scalars. Bind them to the workload, never to
/// a case ID or a user-facing label. Do not guess units for unit-free fixtures.
pub(super) fn measured(
    workload: &BenchmarkWorkload,
    first: f64,
    second: f64,
) -> BTreeMap<String, f64> {
    use BenchmarkWorkload::*;
    let (a, b) = match workload {
        AxialBar(_)
        | ThermalBar1d(_)
        | Beam1d(_)
        | ThermalBeam1d(_)
        | Frame2d(_)
        | Frame3d(_)
        | ThermalFrame2d(_)
        | ThermalFrame3d(_)
        | Truss2d(_)
        | Truss3d(_)
        | ThermalTruss2d(_)
        | ThermalTruss3d(_)
        | PlaneTriangle2d(_)
        | PlaneQuad2d(_)
        | ThermalPlaneTriangle2d(_)
        | ThermalPlaneQuad2d(_) => ("max_displacement_m", "max_stress_pa"),
        ModalFrame2d(_) | ModalFrame3d(_) => ("min_frequency_hz", "max_frequency_hz"),
        Spring1d(_) | Spring2d(_) | Spring3d(_) | TransientSpring1d(_) | HarmonicSpring1d(_)
        | NonlinearSpring1d(_) => ("max_displacement_m", "max_force_n"),
        ContactGap1d(_) => ("max_displacement_m", "max_contact_force_n"),
        SolidTetra3d(_) => ("max_displacement_m", "max_von_mises_stress_pa"),
        Torsion1d(_) => ("max_rotation_rad", "max_stress_pa"),
        BucklingBeam1d(_) | BucklingFrame2d(_) => {
            ("minimum_load_factor", "first_mode_residual_norm")
        }
        Frame2dPDelta(_) => ("max_imperfection_amplification", "max_step_residual_norm"),
        Frame2dMaterialPDelta(_) => ("max_abs_final_dof", "max_abs_axial_stress_pa"),
        CohesiveInterface1d(_) => ("max_separation", "max_traction"),
        CohesiveInterface2d(_) => ("max_separation", "max_resultant_traction"),
        CohesiveInterfaceMesh2d(_) | CohesiveInterfaceMesh3d(_) => {
            ("max_displacement_m", "max_resultant_traction")
        }
        HeatBar1d(_) | TransientHeatBar1d(_) | HeatPlaneTriangle2d(_) | HeatPlaneQuad2d(_) => {
            ("max_temperature", "max_heat_flux")
        }
        AcousticBar1d(_) => ("max_pressure", "max_acoustic_intensity"),
        ElectrostaticBar1d(_) | ElectrostaticPlaneTriangle2d(_) | ElectrostaticPlaneQuad2d(_) => {
            ("max_potential", "max_electric_field")
        }
        MagnetostaticBar1d(_) => ("max_magnetic_potential", "max_magnetic_field_strength"),
        MagnetostaticPlaneTriangle2d(_) | MagnetostaticPlaneQuad2d(_) => {
            ("max_vector_potential", "max_magnetic_field_strength")
        }
        ElectricConductionPlaneQuad2d(_) => {
            ("max_electric_potential_v", "max_current_density_a_m2")
        }
        AdvectionDiffusionBar1d(_) => ("max_concentration", "max_total_flux"),
        StokesFlowPlaneTriangle2d(_) | StokesFlowPlaneQuad2d(_) => ("max_velocity", "max_pressure"),
        HeadlessActionManifest => ("direct_fem_route_count", "encoded_bytes"),
        DirectFemManifest => ("manifest_entries", "encoded_bytes"),
        ProtocolOperatorTaskPreview(_) => ("task_digest_bytes", "dispatch_route_bytes"),
        ProtocolWorkflowRoundTrip(_) => ("encoded_bytes", "input_artifact_count"),
    };
    BTreeMap::from([(a.to_owned(), first), (b.to_owned(), second)])
}

#[test]
fn samples_require_finite_outputs_and_nonnegative_norms_but_allow_physical_zero() {
    assert!(validate_sample(-2.0, 0.0, None).is_ok());
    assert!(validate_sample(0.0, 0.0, Some(0.0)).is_ok());
    assert!(validate_sample(0.0, 0.0, Some(-1.0)).is_err());
    for invalid in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
        assert!(validate_sample(invalid, 0.0, None).is_err());
        assert!(validate_sample(0.0, invalid, None).is_err());
        assert!(validate_sample(0.0, 0.0, Some(invalid)).is_err());
    }
}
