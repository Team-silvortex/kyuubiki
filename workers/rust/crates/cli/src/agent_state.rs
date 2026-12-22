use std::sync::{Mutex, OnceLock};

use kyuubiki_protocol::{
    AgentClusterDescriptor, AgentDescriptor, ClusterPeerDescriptor, JobStatus, ProgressEvent,
    RpcProgress, RuntimeAuthorityDescriptor, RuntimeEngineDescriptor,
};

use crate::agent_control_link;
use crate::agent_deployment::{
    AgentDeploymentReadiness, build_agent_deployment_readiness, default_agent_deployment_readiness,
};
pub(crate) use crate::agent_execution_control::register_cancel;
#[cfg(test)]
pub(crate) use crate::agent_execution_control::take_cancelled;
use crate::agent_headless_bridge::agent_headless_bridge_manifest;
use crate::config::AgentConfig;
use crate::operator_task_runtime::{
    operator_package_runtime_snapshot, operator_package_runtime_snapshot_for_config,
    operator_task_execution_reliability_snapshot,
};
use crate::{agent_fault_injection, agent_lifecycle, agent_watchdog};

pub(crate) fn agent_descriptor() -> AgentDescriptor {
    runtime_descriptor()
        .lock()
        .map(|descriptor| descriptor.clone())
        .unwrap_or_else(|_| AgentDescriptor::solver_agent_default())
}

pub(crate) fn runtime_descriptor() -> &'static Mutex<AgentDescriptor> {
    static DESCRIPTOR: OnceLock<Mutex<AgentDescriptor>> = OnceLock::new();
    DESCRIPTOR.get_or_init(|| Mutex::new(AgentDescriptor::solver_agent_default()))
}

pub(crate) fn store_runtime_descriptor(descriptor: AgentDescriptor) {
    if let Ok(mut current) = runtime_descriptor().lock() {
        *current = descriptor;
    }
}

pub(crate) fn agent_deployment_readiness() -> AgentDeploymentReadiness {
    deployment_readiness()
        .lock()
        .map(|readiness| readiness.clone())
        .unwrap_or_else(|_| default_agent_deployment_readiness())
}

pub(crate) fn deployment_readiness() -> &'static Mutex<AgentDeploymentReadiness> {
    static READINESS: OnceLock<Mutex<AgentDeploymentReadiness>> = OnceLock::new();
    READINESS.get_or_init(|| Mutex::new(default_agent_deployment_readiness()))
}

pub(crate) fn store_deployment_readiness(readiness: AgentDeploymentReadiness) {
    if let Ok(mut current) = deployment_readiness().lock() {
        *current = readiness;
    }
}

pub(crate) fn build_agent_descriptor(config: &AgentConfig) -> AgentDescriptor {
    let mut descriptor = AgentDescriptor::solver_agent_default();
    let runtime_mode = agent_runtime_mode(config);
    let peers = crate::agent_mesh::configured_peers(config);
    descriptor.runtime = AgentClusterDescriptor {
        cluster_id: config.cluster_id.clone(),
        runtime_mode: runtime_mode.to_string(),
        headless: true,
        cluster_size: 1 + peers.len(),
        health_score: if peers.is_empty() { 100 } else { 0 },
        peers: peers
            .into_iter()
            .map(|address| ClusterPeerDescriptor {
                address,
                status: "seed".to_string(),
                failure_count: 0,
                last_seen_unix_s: None,
            })
            .collect(),
    };
    descriptor.authority = build_runtime_authority_descriptor(config, runtime_mode);
    descriptor.engine = build_runtime_engine_descriptor(runtime_mode);
    descriptor
}

pub(crate) fn build_agent_deployment_readiness_for_config(
    config: &AgentConfig,
) -> AgentDeploymentReadiness {
    let descriptor = build_agent_descriptor(config);
    let mut readiness = build_agent_deployment_readiness(config, &descriptor);
    if let Some(code) = crate::operator_package_runtime::startup_activation_error() {
        readiness.ready = false;
        readiness.status = "needs_attention".into();
        readiness.operator_package_runtime_ready = false;
        readiness.issues.push(code.into());
    }
    readiness
}

fn build_runtime_authority_descriptor(
    config: &AgentConfig,
    runtime_mode: &str,
) -> RuntimeAuthorityDescriptor {
    match runtime_mode {
        "orchestrated" => RuntimeAuthorityDescriptor {
            control_mode: "orch_managed".to_string(),
            authority_mode: "single_orchestrator".to_string(),
            orchestrator_id: config.orchestrator_url.clone(),
            orchestrator_session_id: None,
            accepts_multi_orchestrator_binding: false,
            agent_library_replication: "central_fetch".to_string(),
        },
        "peer_mesh" => RuntimeAuthorityDescriptor {
            control_mode: "offline_mesh".to_string(),
            authority_mode: "offline_mesh".to_string(),
            orchestrator_id: None,
            orchestrator_session_id: None,
            accepts_multi_orchestrator_binding: false,
            agent_library_replication: "central_fetch".to_string(),
        },
        _ => RuntimeAuthorityDescriptor {
            control_mode: "standalone".to_string(),
            authority_mode: "self_directed".to_string(),
            orchestrator_id: None,
            orchestrator_session_id: None,
            accepts_multi_orchestrator_binding: false,
            agent_library_replication: "central_fetch".to_string(),
        },
    }
}

fn build_runtime_engine_descriptor(runtime_mode: &str) -> RuntimeEngineDescriptor {
    let task_source = match runtime_mode {
        "orchestrated" => "bound_orchestra_dispatch",
        "peer_mesh" => "manual_or_mesh_dispatch",
        _ => "manual_or_sdk",
    };

    RuntimeEngineDescriptor {
        engine_id: "kyuubiki-engine/embedded".to_string(),
        engine_name: "kyuubiki-rust-engine".to_string(),
        lifecycle: "agent_embedded".to_string(),
        task_source: task_source.to_string(),
        operator_source: "bound_orchestra_fetch".to_string(),
        operator_cache_policy: "temporary_execution_cache".to_string(),
    }
}

pub(crate) fn registration_payload(config: &AgentConfig) -> serde_json::Value {
    let descriptor = agent_descriptor();
    let runtime_snapshot = operator_package_runtime_snapshot();
    let package_runtime = if runtime_snapshot["ready"].as_bool() == Some(true)
        || runtime_snapshot["status"] == "activation_failed"
    {
        runtime_snapshot
    } else {
        operator_package_runtime_snapshot_for_config(config)
    };

    serde_json::json!({
        "id": config.agent_id,
        "host": config.advertise_host.clone().unwrap_or_else(|| config.host.clone()),
        "port": config.port,
        "role": "solver",
        "cluster_id": config.cluster_id,
        "tags": registration_tags(config),
        "methods": descriptor.protocol.methods,
        "capabilities": descriptor.capabilities,
        "headless_bridge": agent_headless_bridge_manifest(),
        "operator_package_runtime": package_runtime,
        "deployment_readiness": build_agent_deployment_readiness_for_config(config),
        "health_score": descriptor.runtime.health_score,
        "watchdog": agent_watchdog::snapshot(),
        "reply_delivery": crate::agent_reply_writer::snapshot(),
        "request_ingress": crate::agent_ingress::snapshot(),
        "shutdown_policy": crate::agent_shutdown::snapshot(),
        "lifecycle": agent_lifecycle::snapshot(),
        "execution_admission": agent_lifecycle::execution_admission_snapshot(),
        "solver_control": crate::agent_execution_control::snapshot(),
        "fault_injection": agent_fault_injection::snapshot(),
        "control_plane_link": agent_control_link::snapshot()
    })
}

pub(crate) fn registration_payload_for_session(
    config: &AgentConfig,
    agent_session_id: &str,
) -> serde_json::Value {
    let mut payload = registration_payload(config);
    if let Some(object) = payload.as_object_mut() {
        object.insert(
            "agent_session_id".to_string(),
            serde_json::Value::String(agent_session_id.to_string()),
        );
    }
    payload
}

pub(crate) fn agent_descriptor_payload() -> serde_json::Value {
    let mut payload =
        serde_json::to_value(agent_descriptor()).expect("agent descriptor should serialize");

    if let Some(object) = payload.as_object_mut() {
        if let Some(build) = crate::agent_solver_build::identity() {
            object.insert("solver_build".into(), build.clone());
        }
        object.insert(
            "peer_discovery".into(),
            crate::agent_mesh::peer_mesh_policy(),
        );
        object.insert("request_ingress".into(), crate::agent_ingress::snapshot());
        object.insert(
            "solver_control".into(),
            crate::agent_execution_control::snapshot(),
        );
        object.insert(
            "execution_admission".into(),
            agent_lifecycle::execution_admission_snapshot(),
        );
        object.insert(
            "watchdog".to_string(),
            serde_json::to_value(agent_watchdog::snapshot())
                .expect("agent watchdog snapshot should serialize"),
        );
        object.insert(
            "lifecycle".to_string(),
            serde_json::to_value(agent_lifecycle::snapshot())
                .expect("agent lifecycle snapshot should serialize"),
        );
        object.insert(
            "shutdown_policy".to_string(),
            crate::agent_shutdown::snapshot(),
        );
        object.insert(
            "reply_delivery".to_string(),
            crate::agent_reply_writer::snapshot(),
        );
        object.insert(
            "task_result_retention".into(),
            crate::agent_task_results::policy(),
        );
        object.insert(
            "durable_execution".into(),
            crate::agent_durable_execution::policy(),
        );
        object.insert(
            "fault_injection".to_string(),
            agent_fault_injection::snapshot(),
        );
        object.insert(
            "control_plane_link".to_string(),
            serde_json::to_value(agent_control_link::snapshot())
                .expect("Agent control-plane link snapshot should serialize"),
        );
        object.insert(
            "operator_package_runtime".to_string(),
            operator_package_runtime_snapshot(),
        );
        object.insert(
            "operator_task_reliability".to_string(),
            operator_task_execution_reliability_snapshot(),
        );
        object.insert(
            "headless_bridge".to_string(),
            agent_headless_bridge_manifest(),
        );
        object.insert(
            "deployment_readiness".to_string(),
            serde_json::to_value(agent_deployment_readiness())
                .expect("agent deployment readiness should serialize"),
        );
    }

    payload
}

fn registration_tags(config: &AgentConfig) -> Vec<&'static str> {
    let mut tags = if config.peers.is_empty() {
        vec!["headless", "standalone"]
    } else {
        vec!["headless", "peer-mesh"]
    };
    if config.certificate_id.is_some() || config.cert_path.is_some() {
        tags.push("certificate-bound");
    }
    if config.agent_fingerprint.is_some() {
        tags.push("fingerprint-bound");
    }
    tags
}

fn agent_runtime_mode(config: &AgentConfig) -> &'static str {
    if !config.peers.is_empty() {
        "peer_mesh"
    } else if config.orchestrator_url.is_some() {
        "orchestrated"
    } else {
        "standalone"
    }
}

pub(crate) fn build_progress_frames(
    model_name: &str,
    request_id: &str,
    job_id: Option<&str>,
    node_count: usize,
) -> Vec<RpcProgress> {
    // These compatibility milestones accompany the completed RPC result.
    // A stage index is not a solver iteration, residual or memory sample.
    let steps = [
        (
            JobStatus::Preprocessing,
            0.1_f32,
            Some("study inputs accepted".to_string()),
        ),
        (
            JobStatus::Partitioning,
            0.25_f32,
            Some(format!("{model_name} topology processed")),
        ),
        (
            JobStatus::Solving,
            0.7_f32,
            Some(format!("solved {model_name} with {node_count} nodes")),
        ),
        (
            JobStatus::Postprocessing,
            0.92_f32,
            Some("result prepared".to_string()),
        ),
    ];

    steps
        .into_iter()
        .map(|(stage, progress, message)| {
            let mut event = ProgressEvent::new(job_id.unwrap_or(request_id), stage, progress);
            event.message = message;

            RpcProgress::new(request_id.to_string(), event)
        })
        .collect()
}

pub(crate) fn extract_job_id(params: &serde_json::Value) -> Option<String> {
    params
        .as_object()
        .and_then(|value| value.get("job_id"))
        .and_then(|value| value.as_str())
        .map(|value| value.to_string())
}

#[cfg(test)]
mod cancellation_tests {
    use super::*;

    #[test]
    fn progress_keeps_transport_and_job_identities_separate() {
        for (request, job) in [("rpc-1", Some("pilot-T3-F2")), ("rpc-2", None)] {
            let frames = build_progress_frames("beam", request, job, 3);
            assert!(!frames.is_empty());
            for frame in frames {
                assert_eq!(frame.id, request);
                assert_eq!(frame.progress.job_id, job.unwrap_or(request));
            }
        }
    }

    #[test]
    fn stage_milestones_do_not_claim_solver_or_memory_measurements() {
        let frames = build_progress_frames("beam", "rpc-1", Some("study"), 3);
        assert_eq!(frames.len(), 4);
        for frame in frames {
            let event = frame.progress;
            assert_eq!(event.iteration, None);
            assert_eq!(event.residual, None);
            assert_eq!(event.peak_memory, None);
        }
    }

    #[test]
    fn transport_cancellation_is_scoped_to_one_request_generation() {
        let old = crate::agent_execution_control::begin(
            "request-generation-one".into(),
            1,
            Some("shared-job".into()),
        )
        .unwrap();
        let next = crate::agent_execution_control::begin(
            "request-generation-two".into(),
            2,
            Some("shared-job".into()),
        )
        .unwrap();
        old.solver.request_cancel();
        assert!(old.solver.cancellation_requested());
        assert!(!next.solver.cancellation_requested());
        assert!(!take_cancelled("shared-job"));
    }
}
