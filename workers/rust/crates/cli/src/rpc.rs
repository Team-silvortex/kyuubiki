use kyuubiki_cli::solve_composite_thermo_electric_panel;
use kyuubiki_protocol::{
    RpcEnvelopeErrorCode, RpcMethod, RpcRequest, RpcResponse, SolveAcousticBar1dRequest,
    SolveAdvectionDiffusionBar1dRequest, SolveBarRequest, SolveBeam1dRequest,
    SolveBucklingBeam1dRequest, SolveBucklingFrame2dRequest, SolveCohesiveInterface1dRequest,
    SolveCohesiveInterface2dRequest, SolveCohesiveInterfaceMesh2dRequest,
    SolveCohesiveInterfaceMesh3dRequest, SolveCompositeThermoElectricPanelRequest,
    SolveContactGap1dRequest, SolveElectricConductionPlaneQuad2dRequest,
    SolveElectrostaticBar1dRequest, SolveElectrostaticPlaneQuad2dRequest,
    SolveElectrostaticPlaneTriangle2dRequest, SolveFrame2dMaterialPDeltaRequest,
    SolveFrame2dPDeltaPathRequest, SolveFrame2dPDeltaRequest, SolveFrame2dRequest,
    SolveFrame3dRequest, SolveHarmonicSpring1dRequest, SolveHeatBar1dRequest,
    SolveHeatPlaneQuad2dRequest, SolveHeatPlaneTriangle2dRequest, SolveMagnetostaticBar1dRequest,
    SolveMagnetostaticPlaneQuad2dRequest, SolveMagnetostaticPlaneTriangle2dRequest,
    SolveModalFrame2dRequest, SolveModalFrame3dRequest, SolveNonlinearSpring1dRequest,
    SolvePlaneQuad2dRequest, SolvePlaneTriangle2dRequest, SolveSolidTetra3dRequest,
    SolveSpring1dRequest, SolveSpring2dRequest, SolveSpring3dRequest,
    SolveStokesFlowPlaneQuad2dRequest, SolveStokesFlowPlaneTriangle2dRequest,
    SolveThermalBar1dRequest, SolveThermalBeam1dRequest, SolveThermalFrame2dRequest,
    SolveThermalFrame3dRequest, SolveThermalPlaneQuad2dRequest, SolveThermalPlaneTriangle2dRequest,
    SolveThermalTruss2dRequest, SolveThermalTruss3dRequest, SolveTorsion1dRequest,
    SolveTransientHeatBar1dRequest, SolveTransientSpring1dRequest, SolveTruss2dRequest,
    SolveTruss3dRequest, validate_rpc_request_envelope,
};
use kyuubiki_solver::{
    solve_acoustic_bar_1d, solve_advection_diffusion_bar_1d, solve_bar_1d, solve_beam_1d,
    solve_buckling_beam_1d, solve_buckling_frame_2d, solve_cohesive_interface_1d,
    solve_cohesive_interface_2d, solve_cohesive_interface_mesh_2d,
    solve_cohesive_interface_mesh_3d, solve_contact_gap_1d,
    solve_electric_conduction_plane_quad_2d, solve_electrostatic_bar_1d,
    solve_electrostatic_plane_quad_2d, solve_electrostatic_plane_triangle_2d, solve_frame_2d,
    solve_frame_2d_material_p_delta, solve_frame_2d_p_delta, solve_frame_2d_p_delta_path,
    solve_frame_3d, solve_harmonic_spring_1d, solve_heat_bar_1d, solve_heat_plane_quad_2d,
    solve_heat_plane_triangle_2d, solve_magnetostatic_bar_1d, solve_magnetostatic_plane_quad_2d,
    solve_magnetostatic_plane_triangle_2d, solve_modal_frame_2d, solve_modal_frame_3d,
    solve_nonlinear_spring_1d, solve_plane_quad_2d, solve_plane_triangle_2d, solve_solid_tetra_3d,
    solve_spring_1d, solve_spring_2d, solve_spring_3d, solve_stokes_flow_plane_quad_2d,
    solve_stokes_flow_plane_triangle_2d, solve_thermal_bar_1d, solve_thermal_beam_1d,
    solve_thermal_frame_2d, solve_thermal_frame_3d, solve_thermal_plane_quad_2d,
    solve_thermal_plane_triangle_2d, solve_thermal_truss_2d, solve_thermal_truss_3d,
    solve_torsion_1d, solve_transient_heat_bar_1d, solve_transient_spring_1d, solve_truss_2d,
    solve_truss_3d,
};

use crate::agent_reply_writer::SharedReplyWriter;
use crate::agent_state::agent_descriptor_payload;
use crate::rpc_execution::{handle_operator_task_ir, run_solver};
use crate::rpc_execution_context::{DeferredTaskReceipt, DurableTransportOwner, ExecutionContext};
use crate::transport::AgentReply;

pub(crate) fn handle_request(request: RpcRequest, writer: Option<SharedReplyWriter>) -> AgentReply {
    handle_request_in(request, ExecutionContext::Transport(writer))
}

pub(crate) fn handle_reserved_request(
    request: RpcRequest,
    guard: crate::agent_lifecycle::ExecutionGuard,
    retained: &DeferredTaskReceipt,
) -> AgentReply {
    handle_request_in(request, ExecutionContext::Durable(guard, retained))
}

pub(crate) fn handle_durable_request(
    request: RpcRequest,
    owner: &DurableTransportOwner,
    retained: &DeferredTaskReceipt,
) -> AgentReply {
    handle_request_in(request, ExecutionContext::DurableTransport(owner, retained))
}

fn handle_request_in(request: RpcRequest, writer: ExecutionContext<'_>) -> AgentReply {
    if let Err(error) = validate_rpc_request_envelope(&request) {
        let response_id = if error.code == RpcEnvelopeErrorCode::InvalidRequestId {
            "unknown".to_string()
        } else {
            request.id
        };
        return AgentReply::Stream(
            Vec::new(),
            RpcResponse::error(response_id, error.code.as_str(), error.message),
        );
    }

    match request.method {
        RpcMethod::Ping => AgentReply::Stream(
            Vec::new(),
            RpcResponse::success(request.id, serde_json::json!({ "pong": true })),
        ),
        RpcMethod::DescribeAgent => AgentReply::Stream(
            Vec::new(),
            RpcResponse::success(request.id, agent_descriptor_payload()),
        ),
        RpcMethod::BeginAgentDrain => crate::agent_lifecycle_rpc::handle_begin_drain(request),
        RpcMethod::ManageOperatorPackage => crate::operator_package_deployment::handle(request),
        RpcMethod::DescribeAgentLifecycle => crate::agent_lifecycle_rpc::handle_describe(request),
        RpcMethod::ResumeAgentAdmission => crate::agent_lifecycle_rpc::handle_resume(request),
        RpcMethod::CancelJob => crate::operator_package_job_runtime::handle_cancel_job(request),
        RpcMethod::CancelExecution => crate::agent_execution_cancellation::handle_cancel(request),
        RpcMethod::ReleaseOperatorPackageJob => {
            crate::operator_package_job_runtime::handle_release_job(request)
        }
        RpcMethod::RunOperatorTaskIr => handle_operator_task_ir(request, writer),
        RpcMethod::FetchOperatorTaskResult => crate::agent_task_results::handle_fetch(request),
        RpcMethod::RunDurableAgentTask => {
            crate::agent_durable_execution::handle_run(request, writer.writer())
        }
        RpcMethod::SubmitDurableAgentTask => crate::agent_durable_execution::handle_submit(request),
        RpcMethod::ListDurableAgentExecutions => {
            crate::agent_durable_execution::handle_list(request)
        }
        RpcMethod::CancelDurableAgentExecution => {
            crate::agent_durable_execution::handle_cancel(request)
        }
        RpcMethod::FetchDurableAgentExecution => {
            crate::agent_durable_execution::handle_fetch(request)
        }
        RpcMethod::SolveBar1d => run_solver::<SolveBarRequest, _, _, _>(
            request,
            writer,
            "axial bar",
            "bar result",
            |params| params.elements + 1,
            solve_bar_1d,
        ),
        RpcMethod::SolveAcousticBar1d => run_solver::<SolveAcousticBar1dRequest, _, _, _>(
            request,
            writer,
            "1d acoustic duct",
            "acoustic bar result",
            |params| params.nodes.len(),
            solve_acoustic_bar_1d,
        ),
        RpcMethod::SolveThermalBar1d => run_solver::<SolveThermalBar1dRequest, _, _, _>(
            request,
            writer,
            "1d thermal bar",
            "thermal bar result",
            |params| params.nodes.len(),
            solve_thermal_bar_1d,
        ),
        RpcMethod::SolveHeatBar1d => run_solver::<SolveHeatBar1dRequest, _, _, _>(
            request,
            writer,
            "1d heat bar",
            "heat bar result",
            |params| params.nodes.len(),
            solve_heat_bar_1d,
        ),
        RpcMethod::SolveTransientHeatBar1d => {
            run_solver::<SolveTransientHeatBar1dRequest, _, _, _>(
                request,
                writer,
                "1d transient heat bar",
                "transient heat bar result",
                |params| params.nodes.len(),
                solve_transient_heat_bar_1d,
            )
        }
        RpcMethod::SolveElectrostaticBar1d => {
            run_solver::<SolveElectrostaticBar1dRequest, _, _, _>(
                request,
                writer,
                "1d electrostatic bar",
                "electrostatic bar result",
                |params| params.nodes.len(),
                solve_electrostatic_bar_1d,
            )
        }
        RpcMethod::SolveMagnetostaticBar1d => {
            run_solver::<SolveMagnetostaticBar1dRequest, _, _, _>(
                request,
                writer,
                "1d magnetostatic bar",
                "magnetostatic bar result",
                |params| params.nodes.len(),
                solve_magnetostatic_bar_1d,
            )
        }
        RpcMethod::SolveAdvectionDiffusionBar1d => {
            run_solver::<SolveAdvectionDiffusionBar1dRequest, _, _, _>(
                request,
                writer,
                "1d advection-diffusion bar",
                "advection-diffusion bar result",
                |params| params.nodes.len(),
                solve_advection_diffusion_bar_1d,
            )
        }
        RpcMethod::SolveThermalTruss2d => run_solver::<SolveThermalTruss2dRequest, _, _, _>(
            request,
            writer,
            "2d thermal truss",
            "thermal truss 2d result",
            |params| params.nodes.len(),
            solve_thermal_truss_2d,
        ),
        RpcMethod::SolveThermalTruss3d => run_solver::<SolveThermalTruss3dRequest, _, _, _>(
            request,
            writer,
            "3d thermal truss",
            "thermal truss 3d result",
            |params| params.nodes.len(),
            solve_thermal_truss_3d,
        ),
        RpcMethod::SolveSpring1d => run_solver::<SolveSpring1dRequest, _, _, _>(
            request,
            writer,
            "1d spring",
            "spring result",
            |params| params.nodes.len(),
            solve_spring_1d,
        ),
        RpcMethod::SolveTransientSpring1d => run_solver::<SolveTransientSpring1dRequest, _, _, _>(
            request,
            writer,
            "1d transient spring",
            "transient spring result",
            |params| params.nodes.len(),
            solve_transient_spring_1d,
        ),
        RpcMethod::SolveHarmonicSpring1d => run_solver::<SolveHarmonicSpring1dRequest, _, _, _>(
            request,
            writer,
            "1d harmonic spring",
            "harmonic spring result",
            |params| params.nodes.len(),
            solve_harmonic_spring_1d,
        ),
        RpcMethod::SolveNonlinearSpring1d => run_solver::<SolveNonlinearSpring1dRequest, _, _, _>(
            request,
            writer,
            "1d nonlinear spring",
            "nonlinear spring result",
            |params| params.nodes.len(),
            solve_nonlinear_spring_1d,
        ),
        RpcMethod::SolveContactGap1d => run_solver::<SolveContactGap1dRequest, _, _, _>(
            request,
            writer,
            "1d contact gap",
            "contact gap result",
            |params| params.nodes.len(),
            solve_contact_gap_1d,
        ),
        RpcMethod::SolveCohesiveInterface1d => {
            run_solver::<SolveCohesiveInterface1dRequest, _, _, _>(
                request,
                writer,
                "1d cohesive interface",
                "cohesive interface result",
                |params| params.separation_history.len(),
                solve_cohesive_interface_1d,
            )
        }
        RpcMethod::SolveCohesiveInterface2d => {
            run_solver::<SolveCohesiveInterface2dRequest, _, _, _>(
                request,
                writer,
                "2d cohesive interface",
                "cohesive interface 2d result",
                |params| params.nodes.len(),
                solve_cohesive_interface_2d,
            )
        }
        RpcMethod::SolveCohesiveInterfaceMesh2d => {
            run_solver::<SolveCohesiveInterfaceMesh2dRequest, _, _, _>(
                request,
                writer,
                "2d cohesive interface mesh",
                "cohesive interface mesh 2d result",
                |params| params.nodes.len(),
                solve_cohesive_interface_mesh_2d,
            )
        }
        RpcMethod::SolveCohesiveInterfaceMesh3d => {
            run_solver::<SolveCohesiveInterfaceMesh3dRequest, _, _, _>(
                request,
                writer,
                "3d cohesive interface mesh",
                "cohesive interface mesh 3d result",
                |params| params.nodes.len(),
                solve_cohesive_interface_mesh_3d,
            )
        }
        RpcMethod::SolveSpring2d => run_solver::<SolveSpring2dRequest, _, _, _>(
            request,
            writer,
            "2d spring",
            "spring 2d result",
            |params| params.nodes.len(),
            solve_spring_2d,
        ),
        RpcMethod::SolveSpring3d => run_solver::<SolveSpring3dRequest, _, _, _>(
            request,
            writer,
            "3d spring",
            "spring 3d result",
            |params| params.nodes.len(),
            solve_spring_3d,
        ),
        RpcMethod::SolveBeam1d => run_solver::<SolveBeam1dRequest, _, _, _>(
            request,
            writer,
            "1d beam",
            "beam result",
            |params| params.nodes.len(),
            solve_beam_1d,
        ),
        RpcMethod::SolveThermalBeam1d => run_solver::<SolveThermalBeam1dRequest, _, _, _>(
            request,
            writer,
            "1d thermal beam",
            "thermal beam result",
            |params| params.nodes.len(),
            solve_thermal_beam_1d,
        ),
        RpcMethod::SolveTorsion1d => run_solver::<SolveTorsion1dRequest, _, _, _>(
            request,
            writer,
            "1d torsion shaft",
            "torsion result",
            |params| params.nodes.len(),
            solve_torsion_1d,
        ),
        RpcMethod::SolveTruss2d => run_solver::<SolveTruss2dRequest, _, _, _>(
            request,
            writer,
            "2d truss",
            "truss result",
            |params| params.nodes.len(),
            solve_truss_2d,
        ),
        RpcMethod::SolveTruss3d => run_solver::<SolveTruss3dRequest, _, _, _>(
            request,
            writer,
            "3d truss",
            "3d truss result",
            |params| params.nodes.len(),
            solve_truss_3d,
        ),
        RpcMethod::SolvePlaneTriangle2d => run_solver::<SolvePlaneTriangle2dRequest, _, _, _>(
            request,
            writer,
            "2d plane triangle",
            "plane result",
            |params| params.nodes.len(),
            solve_plane_triangle_2d,
        ),
        RpcMethod::SolveHeatPlaneTriangle2d => {
            run_solver::<SolveHeatPlaneTriangle2dRequest, _, _, _>(
                request,
                writer,
                "2d heat plane triangle",
                "heat plane triangle result",
                |params| params.nodes.len(),
                solve_heat_plane_triangle_2d,
            )
        }
        RpcMethod::SolveThermalPlaneTriangle2d => {
            run_solver::<SolveThermalPlaneTriangle2dRequest, _, _, _>(
                request,
                writer,
                "2d thermal plane triangle",
                "thermal plane result",
                |params| params.nodes.len(),
                solve_thermal_plane_triangle_2d,
            )
        }
        RpcMethod::SolveElectrostaticPlaneTriangle2d => {
            run_solver::<SolveElectrostaticPlaneTriangle2dRequest, _, _, _>(
                request,
                writer,
                "2d electrostatic plane triangle",
                "electrostatic plane triangle result",
                |params| params.nodes.len(),
                solve_electrostatic_plane_triangle_2d,
            )
        }
        RpcMethod::SolveMagnetostaticPlaneTriangle2d => {
            run_solver::<SolveMagnetostaticPlaneTriangle2dRequest, _, _, _>(
                request,
                writer,
                "2d magnetostatic plane triangle",
                "magnetostatic plane triangle result",
                |params| params.nodes.len(),
                solve_magnetostatic_plane_triangle_2d,
            )
        }
        RpcMethod::SolveMagnetostaticPlaneQuad2d => {
            run_solver::<SolveMagnetostaticPlaneQuad2dRequest, _, _, _>(
                request,
                writer,
                "2d magnetostatic plane quad",
                "magnetostatic plane quad result",
                |params| params.nodes.len(),
                solve_magnetostatic_plane_quad_2d,
            )
        }
        RpcMethod::SolveElectrostaticPlaneQuad2d => {
            run_solver::<SolveElectrostaticPlaneQuad2dRequest, _, _, _>(
                request,
                writer,
                "2d electrostatic plane quad",
                "electrostatic plane quad result",
                |params| params.nodes.len(),
                solve_electrostatic_plane_quad_2d,
            )
        }
        RpcMethod::SolveElectricConductionPlaneQuad2d => {
            run_solver::<SolveElectricConductionPlaneQuad2dRequest, _, _, _>(
                request,
                writer,
                "2d electric conduction plane quad",
                "electric conduction plane quad result",
                |params| params.nodes.len(),
                solve_electric_conduction_plane_quad_2d,
            )
        }
        RpcMethod::SolveCompositeThermoElectricPanel => {
            run_solver::<SolveCompositeThermoElectricPanelRequest, _, _, _>(
                request,
                writer,
                "composite thermo-electric panel",
                "composite thermo-electric panel result",
                SolveCompositeThermoElectricPanelRequest::estimated_node_count,
                solve_composite_thermo_electric_panel,
            )
        }
        RpcMethod::SolveHeatPlaneQuad2d => run_solver::<SolveHeatPlaneQuad2dRequest, _, _, _>(
            request,
            writer,
            "2d heat plane quad",
            "heat plane quad result",
            |params| params.nodes.len(),
            solve_heat_plane_quad_2d,
        ),
        RpcMethod::SolveStokesFlowPlaneTriangle2d => {
            run_solver::<SolveStokesFlowPlaneTriangle2dRequest, _, _, _>(
                request,
                writer,
                "2d Stokes flow plane triangle",
                "stokes flow plane triangle result",
                |params| params.nodes.len(),
                solve_stokes_flow_plane_triangle_2d,
            )
        }
        RpcMethod::SolveStokesFlowPlaneQuad2d => {
            run_solver::<SolveStokesFlowPlaneQuad2dRequest, _, _, _>(
                request,
                writer,
                "2d Stokes flow plane quad",
                "stokes flow plane quad result",
                |params| params.nodes.len(),
                solve_stokes_flow_plane_quad_2d,
            )
        }
        RpcMethod::SolvePlaneQuad2d => run_solver::<SolvePlaneQuad2dRequest, _, _, _>(
            request,
            writer,
            "2d plane quad",
            "plane quad result",
            |params| params.nodes.len(),
            solve_plane_quad_2d,
        ),
        RpcMethod::SolveThermalPlaneQuad2d => {
            run_solver::<SolveThermalPlaneQuad2dRequest, _, _, _>(
                request,
                writer,
                "2d thermal plane quad",
                "thermal plane quad result",
                |params| params.nodes.len(),
                solve_thermal_plane_quad_2d,
            )
        }
        RpcMethod::SolveFrame2d => run_solver::<SolveFrame2dRequest, _, _, _>(
            request,
            writer,
            "2d frame",
            "frame result",
            |params| params.nodes.len(),
            solve_frame_2d,
        ),
        RpcMethod::SolveModalFrame2d => run_solver::<SolveModalFrame2dRequest, _, _, _>(
            request,
            writer,
            "2d modal frame",
            "modal frame result",
            |params| params.nodes.len(),
            solve_modal_frame_2d,
        ),
        RpcMethod::SolveBucklingBeam1d => run_solver::<SolveBucklingBeam1dRequest, _, _, _>(
            request,
            writer,
            "1d buckling beam",
            "buckling beam result",
            |params| params.nodes.len(),
            solve_buckling_beam_1d,
        ),
        RpcMethod::SolveBucklingFrame2d => run_solver::<SolveBucklingFrame2dRequest, _, _, _>(
            request,
            writer,
            "2d buckling frame",
            "buckling frame result",
            |params| params.frame.nodes.len(),
            solve_buckling_frame_2d,
        ),
        RpcMethod::SolveFrame2dPDelta => run_solver::<SolveFrame2dPDeltaRequest, _, _, _>(
            request,
            writer,
            "2d frame p-delta",
            "frame p-delta result",
            |params| params.buckling.frame.nodes.len(),
            solve_frame_2d_p_delta,
        ),
        RpcMethod::SolveFrame2dPDeltaPath => run_solver::<SolveFrame2dPDeltaPathRequest, _, _, _>(
            request,
            writer,
            "2d frame p-delta parameter path",
            "frame p-delta parameter path result",
            |params| {
                params
                    .points
                    .iter()
                    .map(|point| point.buckling.frame.nodes.len())
                    .sum()
            },
            solve_frame_2d_p_delta_path,
        ),
        RpcMethod::SolveFrame2dMaterialPDelta => {
            run_solver::<SolveFrame2dMaterialPDeltaRequest, _, _, _>(
                request,
                writer,
                "2d frame material p-delta",
                "frame material p-delta result",
                |params| params.stability.buckling.frame.nodes.len(),
                solve_frame_2d_material_p_delta,
            )
        }
        RpcMethod::SolveThermalFrame2d => run_solver::<SolveThermalFrame2dRequest, _, _, _>(
            request,
            writer,
            "2d thermal frame",
            "thermal frame result",
            |params| params.nodes.len(),
            solve_thermal_frame_2d,
        ),
        RpcMethod::SolveFrame3d => run_solver::<SolveFrame3dRequest, _, _, _>(
            request,
            writer,
            "3d frame",
            "frame 3d result",
            |params| params.nodes.len(),
            solve_frame_3d,
        ),
        RpcMethod::SolveSolidTetra3d => run_solver::<SolveSolidTetra3dRequest, _, _, _>(
            request,
            writer,
            "3d solid tetra",
            "solid tetra 3d result",
            |params| params.nodes.len(),
            solve_solid_tetra_3d,
        ),
        RpcMethod::SolveSolidTetraP2 => {
            if let Err(code) = crate::agent_solver_build::check_required(&request.params) {
                return AgentReply::Stream(
                    Vec::new(),
                    RpcResponse::error(
                        request.id,
                        code,
                        "Tet10 resume requires the original Agent solver build",
                    ),
                );
            }
            run_solver::<serde_json::Value, _, _, _>(
                request,
                writer,
                "3d quadratic solid tetra",
                "solid tetra P2 result",
                |p| p["nodes"].as_array().map_or(0, Vec::len),
                crate::agent_solver_build::solve_tet10,
            )
        }
        RpcMethod::SolveModalFrame3d => run_solver::<SolveModalFrame3dRequest, _, _, _>(
            request,
            writer,
            "3d modal frame",
            "modal frame 3d result",
            |params| params.nodes.len(),
            solve_modal_frame_3d,
        ),
        RpcMethod::SolveThermalFrame3d => run_solver::<SolveThermalFrame3dRequest, _, _, _>(
            request,
            writer,
            "3d thermal frame",
            "thermal frame 3d result",
            |params| params.nodes.len(),
            solve_thermal_frame_3d,
        ),
    }
}

pub(crate) fn handle_request_from_peer(
    request: RpcRequest,
    writer: Option<SharedReplyWriter>,
    peer_is_loopback: bool,
) -> AgentReply {
    handle_request_from_peer_with_policy(
        request,
        writer,
        peer_is_loopback,
        crate::agent_network_access::current(),
    )
}

fn handle_request_from_peer_with_policy(
    request: RpcRequest,
    writer: Option<SharedReplyWriter>,
    peer_is_loopback: bool,
    policy: &crate::agent_network_access::NetworkAccess,
) -> AgentReply {
    // Validate before any denial can reflect an unchecked correlation ID.
    if validate_rpc_request_envelope(&request).is_err() {
        return handle_request(request, writer);
    }
    if !peer_is_loopback {
        if request.method == RpcMethod::ManageOperatorPackage
            && !crate::agent_api_security::enabled()
        {
            return AgentReply::Stream(
                Vec::new(),
                RpcResponse::error(
                    request.id,
                    "package_deployment_requires_tls",
                    "Package management requires authenticated TLS or a host-loopback SSH tunnel",
                ),
            );
        }
        if crate::agent_lifecycle_rpc::is_mutation(&request.method) {
            return crate::agent_lifecycle_rpc::reject_non_loopback_mutation(request.id);
        }
        if let Some(response) = policy.reject_remote_request(&request.id, &request.method) {
            return AgentReply::Stream(Vec::new(), response);
        }
    }
    let describe = request.method == RpcMethod::DescribeAgent;
    let mut reply = handle_request(request, writer);
    if describe {
        let AgentReply::Stream(_, response) = &mut reply;
        if response.ok
            && let Some(serde_json::Value::Object(result)) = response.result.as_mut()
        {
            // Socket-scoped: never store this in shared descriptors or registration metadata.
            result.insert(
                "connection_access".into(),
                policy.connection_access(peer_is_loopback),
            );
        }
    }
    reply
}

#[cfg(test)]
#[path = "tests/agent_lan_control.rs"]
mod lan_control_tests;
