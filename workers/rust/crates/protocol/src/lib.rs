mod agent_connection_access;
mod agent_lifecycle;
mod agent_network_access;
mod agent_solver_qualification;
mod analysis;
mod artifact_transport;
mod axial_bar_input;
mod benchmark_surface;
mod durable_agent_execution;
mod graph_entity_input;
mod job;
mod operator;
mod operator_deployment;
mod operator_task_admission;
mod operator_task_ir;
mod project_operator;
pub use operator_deployment::*;
mod solver_execution_capability;
mod store_install;
pub use project_operator::*;
mod task_digest_v2;
mod workflow;

mod types {
    pub mod acoustic;
    pub mod acoustic_results;
    pub mod cohesive_interface;
    pub mod cohesive_interface_3d;
    pub mod composite;
    pub mod dynamic_results;
    pub mod electric_conduction;
    pub mod electrostatic_plane_results;
    pub mod field;
    pub mod field_results;
    pub mod fluid_results;
    pub mod heat_contact;
    pub mod linear_results;
    pub mod linear_structural;
    pub mod nonlinear_structural;
    pub mod plane_frame;
    pub mod plane_results;
    pub mod rpc;
    pub mod rpc_descriptor;
    pub mod space_structural;
    pub mod thermal_q9;
    pub mod transport_results;
}

pub use agent_connection_access::{AGENT_CONNECTION_ACCESS_SCHEMA, AgentConnectionAccess};
pub use agent_lifecycle::{AgentLifecycleValidationError, validate_agent_lifecycle_descriptor};
pub use agent_network_access::{
    AGENT_ALLOWED_PEER_IPS_ENV, AGENT_NETWORK_MAX_CONFIG_BYTES, AGENT_NETWORK_MAX_PEERS,
    AGENT_TRUSTED_LAN_CONTROL_ENV, AgentNetworkAccessPolicy,
};
pub use agent_solver_qualification::{
    AGENT_SOLVER_QUALIFICATION_EXPECTED_TIP_DISPLACEMENT, AGENT_SOLVER_QUALIFICATION_OPERATOR_ID,
    AGENT_SOLVER_QUALIFICATION_SCHEMA, AgentSolverQualificationSummary,
    validate_agent_solver_qualification_report,
};
pub use analysis::{AnalysisResult, ResultChunkKind, ResultChunkRequest, ResultChunkResponse};
pub use artifact_transport::{
    DEFAULT_MODEL_ARTIFACT_MAX_BYTES, MODEL_ARTIFACT_MAX_BYTES_ENV,
    configured_model_artifact_max_bytes, model_artifact_max_bytes,
};
pub use benchmark_surface::{
    PROTOCOL_BENCHMARK_SURFACE_SCHEMA_VERSION, ProtocolBenchmarkLane, ProtocolBenchmarkSurface,
    protocol_benchmark_surface,
};
pub use durable_agent_execution::{
    DURABLE_AGENT_CANCELLATION_SCHEMA, DURABLE_AGENT_EXECUTION_SCHEMA, DURABLE_AGENT_INDEX_SCHEMA,
    DURABLE_AGENT_REJECTION_SCHEMA, DurableAgentExecutionCancel, DurableAgentExecutionList,
    DurableAgentExecutionQuery, DurableAgentTask, validate_durable_execution_id,
};
pub use job::{
    JOB_ID_MAX_BYTES, Job, JobStatus, PROGRESS_MESSAGE_MAX_BYTES, ProgressEvent,
    ProgressValidationError, ProgressValidationErrorCode, validate_progress_event,
};
pub use operator::{
    OperatorArtifactRef, OperatorDescriptor, OperatorKind, OperatorOrigin, OperatorPortDescriptor,
    OperatorRunContext, OperatorRunRequest, OperatorRunResult, OperatorSchemaRef,
    OperatorTaskInputEnvelope, OperatorValidationProfile, OperatorValidationStatus,
    WORKFLOW_DATASET_DATA_CLASSES, WorkflowDatasetAxis, WorkflowDatasetContract,
    WorkflowDatasetEncoding, WorkflowDatasetShape, WorkflowDatasetValueInfo,
};
pub use operator_task_admission::{
    OPERATOR_TASK_ADMISSION_SCHEMA, OperatorTaskAdmissionReport, OperatorTaskAdmissionViolation,
    build_operator_task_admission_report, check_operator_task_admission,
};
pub use operator_task_ir::{
    OPERATOR_EXECUTION_PROGRAM_SCHEMA, OPERATOR_TASK_DIGEST_FIELDS, OPERATOR_TASK_IR_SCHEMA,
    OperatorTaskDigestError, OperatorTaskExecutionPreview, OperatorTaskExecutionSummary,
    OperatorTaskPreparationError, OperatorTaskSummaryError, OperatorTaskSummaryErrorCode,
    PreparedOperatorTask, canonical_json, canonical_json_sha256, compute_operator_task_digest,
    operator_task_digest_fields, preview_operator_task_execution, seal_operator_task_digest,
    summarize_operator_task_execution, summarize_operator_task_execution_checked,
    verify_operator_task_digest,
};
pub use solver_execution_capability::{
    AGENT_BUILTIN_SOLVER_OPERATOR_IDS, AgentBuiltinSolver, SolverExecutionCapability,
    SolverExecutionCapabilityReport, check_operator_task_execution_capability,
};
pub use task_digest_v2::{TASK_DIGEST_FIXED15_V1, TASK_DIGEST_TYPED_V2};
pub use types::acoustic::*;
pub use types::acoustic_results::*;
pub use types::cohesive_interface::*;
pub use types::cohesive_interface_3d::*;
pub use types::composite::*;
pub use types::dynamic_results::*;
pub use types::electric_conduction::*;
pub use types::electrostatic_plane_results::*;
pub use types::field::*;
pub use types::field_results::*;
pub use types::fluid_results::*;
pub use types::heat_contact::*;
pub use types::linear_results::*;
pub use types::linear_structural::*;
pub use types::nonlinear_structural::*;
pub use types::plane_frame::*;
pub use types::plane_results::*;
pub use types::rpc::*;
pub use types::space_structural::*;
pub use types::thermal_q9::*;
pub use types::transport_results::*;
pub use workflow::{
    CoupledWorkflowDescriptor, CoupledWorkflowKind, CoupledWorkflowRequest, CoupledWorkflowResult,
    ElectrostaticHeatToThermoPlaneQuad2dWorkflowRequest,
    ElectrostaticHeatToThermoPlaneQuad2dWorkflowResult,
    ElectrostaticHeatToThermoPlaneTriangle2dWorkflowRequest,
    ElectrostaticHeatToThermoPlaneTriangle2dWorkflowResult, HeatToThermoPlaneQuad2dWorkflowRequest,
    HeatToThermoPlaneQuad2dWorkflowResult, HeatToThermoPlaneTriangle2dWorkflowRequest,
    HeatToThermoPlaneTriangle2dWorkflowResult, MagnetostaticHeatToThermoPlaneQuad2dWorkflowRequest,
    MagnetostaticHeatToThermoPlaneQuad2dWorkflowResult, WorkflowArtifactLineage,
    WorkflowArtifactProjection, WorkflowBranchDecision, WorkflowCachePolicy, WorkflowDefaults,
    WorkflowEdge, WorkflowGraph, WorkflowGraphRunOptions, WorkflowGraphRunRequest,
    WorkflowGraphRunResult, WorkflowNativeTaskDigestEncoding, WorkflowNode, WorkflowNodeKind,
    WorkflowNodePortRef, WorkflowNodeRunStatus, WorkflowNodeRunTrace, WorkflowPort,
    WorkflowProgressEvent, coupled_workflow_descriptors, supported_coupled_workflow_kinds,
};

pub const RPC_VERSION: u8 = 1;
pub use store_install::{StoreInstallFile, StoreOperatorInstallRequest};
pub const SOLVER_RPC_PROTOCOL: &str = "kyuubiki.solver-rpc/v1";
pub const CONTROL_PLANE_PROTOCOL: &str = "kyuubiki.control-plane/http-v1";

#[cfg(test)]
mod tests;
