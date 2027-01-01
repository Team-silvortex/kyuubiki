use crate::{EngineSolveRequest, solve};
use kyuubiki_protocol::{AnalysisResult, canonical_json_sha256};
use serde_json::Value;

// Keep the local workflow manifest and the typed dispatch arms in lockstep.
// Parenthesized handlers already own their payload and provenance contract.
macro_rules! workflow_solvers {
    (@run ($handler:path), $id:expr, $payload:expr) => {
        $handler(&$payload)
    };
    (@run $variant:ident, $id:expr, $payload:expr) => {
        encode_solve_result(
            solve(EngineSolveRequest::$variant(decode($payload)?))?,
            |result| match result {
                AnalysisResult::$variant(result) => Some(result),
                _ => None,
            },
            $id,
        )
    };
    ($($id:literal => $binding:tt),+ $(,)?) => {
        pub const SUPPORTED_SOLVE_OPERATORS: &[&str] = &[$($id),+];

        pub fn run_solve_operator(operator_id: &str, payload: Value) -> Result<Value, String> {
            match operator_id {
                $($id => workflow_solvers!(@run $binding, $id, payload),)+
                _ => Err(format!("unsupported solve operator in first executor: {operator_id}")),
            }
        }
    };
}

workflow_solvers! {
    "solve.bar_1d" => Bar1d,
    "solve.acoustic_bar_1d" => AcousticBar1d,
    "solve.thermal_bar_1d" => ThermalBar1d,
    "solve.heat_bar_1d" => HeatBar1d,
    "solve.transient_heat_bar_1d" => TransientHeatBar1d,
    "solve.electrostatic_bar_1d" => ElectrostaticBar1d,
    "solve.magnetostatic_bar_1d" => MagnetostaticBar1d,
    "solve.advection_diffusion_bar_1d" => AdvectionDiffusionBar1d,
    "solve.magnetostatic_plane_triangle_2d" => MagnetostaticPlaneTriangle2d,
    "solve.magnetostatic_plane_quad_2d" => MagnetostaticPlaneQuad2d,
    "solve.electrostatic_plane_triangle_2d" => ElectrostaticPlaneTriangle2d,
    "solve.electrostatic_plane_quad_2d" => ElectrostaticPlaneQuad2d,
    "solve.electric_conduction_plane_quad_2d" => ElectricConductionPlaneQuad2d,
    "solve.heat_plane_triangle_2d" => HeatPlaneTriangle2d,
    "solve.heat_plane_quad_2d" => HeatPlaneQuad2d,
    "solve.stokes_flow_triangle_2d" => StokesFlowPlaneTriangle2d,
    "solve.stokes_flow_quad_2d" => StokesFlowPlaneQuad2d,
    "solve.thermal_truss_2d" => ThermalTruss2d,
    "solve.frame_3d" => Frame3d,
    "solve.solid_tetra_3d" => SolidTetra3d,
    "solve.solid_tetra_p2" => (solve_tetra_p2_payload),
    "solve.plane_triangle_2d" => PlaneTriangle2d,
    "solve.thermal_plane_triangle_2d" => ThermalPlaneTriangle2d,
    "solve.plane_quad_2d" => PlaneQuad2d,
    "solve.thermal_frame_3d" => ThermalFrame3d,
    "solve.thermal_plane_quad_2d" => ThermalPlaneQuad2d,
    "solve.thermal_truss_3d" => ThermalTruss3d,
    "solve.torsion_1d" => Torsion1d,
    "solve.spring_1d" => Spring1d,
    "solve.transient_spring_1d" => TransientSpring1d,
    "solve.harmonic_spring_1d" => HarmonicSpring1d,
    "solve.nonlinear_spring_1d" => NonlinearSpring1d,
    "solve.contact_gap_1d" => ContactGap1d,
    "solve.cohesive_interface_1d" => CohesiveInterface1d,
    "solve.cohesive_interface_2d" => CohesiveInterface2d,
    "solve.cohesive_interface_mesh_2d" => CohesiveInterfaceMesh2d,
    "solve.cohesive_interface_mesh_3d" => CohesiveInterfaceMesh3d,
    "solve.spring_2d" => Spring2d,
    "solve.spring_3d" => Spring3d,
    "solve.truss_2d" => Truss2d,
    "solve.truss_3d" => Truss3d,
    "solve.frame_2d" => Frame2d,
    "solve.modal_frame_2d" => ModalFrame2d,
    "solve.buckling_beam_1d" => BucklingBeam1d,
    "solve.buckling_frame_2d" => BucklingFrame2d,
    "solve.frame_2d_p_delta" => Frame2dPDelta,
    "solve.frame_2d_p_delta_path" => Frame2dPDeltaPath,
    "solve.frame_2d_material_p_delta" => Frame2dMaterialPDelta,
    "solve.modal_frame_3d" => ModalFrame3d,
    "solve.beam_1d" => Beam1d,
    "solve.thermal_beam_1d" => ThermalBeam1d,
    "solve.thermal_frame_2d" => ThermalFrame2d,
}

const SOLVER_PROVENANCE_SCHEMA_VERSION: &str = "kyuubiki.engine-solver-provenance/v1";
const SOLVE_OPERATOR_RUNTIME_MANIFEST_SCHEMA_VERSION: &str =
    "kyuubiki.engine-solve-operator-runtime-manifest/v1";

pub fn solve_operator_runtime_manifest() -> Value {
    let operators = SUPPORTED_SOLVE_OPERATORS
        .iter()
        .map(|operator_id| {
            serde_json::json!({
                "operator_id": operator_id,
                "result_type": result_type_for_operator(operator_id),
                "provenance_schema": SOLVER_PROVENANCE_SCHEMA_VERSION,
            })
        })
        .collect::<Vec<_>>();

    serde_json::json!({
        "schema_version": SOLVE_OPERATOR_RUNTIME_MANIFEST_SCHEMA_VERSION,
        "runtime_owner": "runtime_engine_solver",
        "runtime_api": "workflow_solve_executor",
        "operator_count": operators.len(),
        "operators": operators,
        "provenance_schema": SOLVER_PROVENANCE_SCHEMA_VERSION,
        "execution_contract": {
            "input_encoding": "json",
            "output_encoding": "json",
            "result_provenance_field": "_solver_provenance",
            "result_digest_field": "result_digest",
            "result_digest_algorithm": "sha256"
        }
    })
}

pub fn solve_tetra_p2_payload(payload: &Value) -> Result<Value, String> {
    let mut result = crate::solid_face_loads::quadratic::execute(payload)?;
    attach_solver_provenance(&mut result, "solve.solid_tetra_p2")?;
    Ok(result)
}

fn decode<T>(payload: Value) -> Result<T, String>
where
    T: serde::de::DeserializeOwned,
{
    serde_json::from_value(payload).map_err(|err| err.to_string())
}

fn encode_solve_result<T>(
    result: AnalysisResult,
    selector: impl FnOnce(AnalysisResult) -> Option<T>,
    operator_id: &str,
) -> Result<Value, String>
where
    T: serde::Serialize,
{
    let selected = selector(result)
        .ok_or_else(|| format!("{operator_id} returned an unexpected result variant"))?;
    let mut encoded = serde_json::to_value(selected).map_err(|err| err.to_string())?;
    attach_solver_provenance(&mut encoded, operator_id)?;
    verify_solver_result_provenance(&encoded, operator_id)?;
    Ok(encoded)
}

fn attach_solver_provenance(result: &mut Value, operator_id: &str) -> Result<(), String> {
    if result.get("_solver_provenance").is_some() {
        return Err("solver result contains the reserved provenance field".to_string());
    }
    let result_digest = canonical_json_sha256(result);
    let Some(object) = result.as_object_mut() else {
        return Err("solver result must serialize as an object".to_string());
    };
    object.insert(
        "_solver_provenance".to_string(),
        serde_json::json!({
            "schema_version": SOLVER_PROVENANCE_SCHEMA_VERSION,
            "provenance_owner": "runtime_engine_solver",
            "operator_id": operator_id,
            "result_type": result_type_for_operator(operator_id),
            "engine": "kyuubiki-engine",
            "execution_path": "workflow_solve_executor",
            "digest_algorithm": "sha256",
            "result_digest": result_digest,
            "persistence_hint": {
                "artifact_type": result_type_for_operator(operator_id),
                "recommended_retention_scope": "run",
                "stable_key_fields": ["operator_id", "result_type"]
            },
            "lineage": {
                "solver_dispatch_verified": true,
                "result_serialized": true,
                "result_digest_verified": true
            }
        }),
    );
    Ok(())
}

pub fn verify_solver_result_provenance(
    result: &Value,
    expected_operator_id: &str,
) -> Result<(), String> {
    if !SUPPORTED_SOLVE_OPERATORS.contains(&expected_operator_id) {
        return Err("solver provenance expected operator is not registered".to_string());
    }
    let object = result
        .as_object()
        .ok_or_else(|| "solver result must be an object".to_string())?;
    let provenance = object
        .get("_solver_provenance")
        .and_then(Value::as_object)
        .ok_or_else(|| "solver result provenance is missing".to_string())?;

    require_provenance_value(
        provenance,
        "schema_version",
        SOLVER_PROVENANCE_SCHEMA_VERSION,
    )?;
    require_provenance_value(provenance, "provenance_owner", "runtime_engine_solver")?;
    require_provenance_value(provenance, "operator_id", expected_operator_id)?;
    require_provenance_value(
        provenance,
        "result_type",
        &result_type_for_operator(expected_operator_id),
    )?;
    require_provenance_value(provenance, "engine", "kyuubiki-engine")?;
    require_provenance_value(provenance, "execution_path", "workflow_solve_executor")?;
    require_provenance_value(provenance, "digest_algorithm", "sha256")?;

    let expected_digest = provenance
        .get("result_digest")
        .and_then(Value::as_str)
        .filter(|digest| {
            digest.len() == 64
                && digest
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
        })
        .ok_or_else(|| "solver result provenance digest is invalid".to_string())?;
    let mut digest_payload = result.clone();
    digest_payload
        .as_object_mut()
        .expect("result object was checked")
        .remove("_solver_provenance");
    if canonical_json_sha256(&digest_payload) != expected_digest {
        return Err("solver result provenance digest mismatch".to_string());
    }

    let lineage = provenance
        .get("lineage")
        .and_then(Value::as_object)
        .ok_or_else(|| "solver result provenance lineage is missing".to_string())?;
    for key in [
        "solver_dispatch_verified",
        "result_serialized",
        "result_digest_verified",
    ] {
        if lineage.get(key).and_then(Value::as_bool) != Some(true) {
            return Err(format!(
                "solver result provenance lineage {key} is not verified"
            ));
        }
    }
    Ok(())
}

fn require_provenance_value(
    provenance: &serde_json::Map<String, Value>,
    key: &str,
    expected: &str,
) -> Result<(), String> {
    if provenance.get(key).and_then(Value::as_str) != Some(expected) {
        return Err(format!("solver result provenance {key} mismatch"));
    }
    Ok(())
}

fn result_type_for_operator(operator_id: &str) -> String {
    operator_id
        .strip_prefix("solve.")
        .map(|suffix| format!("result/{}", suffix.replace('.', "_")))
        .unwrap_or_else(|| "result/unknown".to_string())
}
