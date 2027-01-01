use serde::Deserialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

pub const OPERATOR_TASK_IR_SCHEMA: &str = "kyuubiki.operator-task-ir/v1";
pub const OPERATOR_EXECUTION_PROGRAM_SCHEMA: &str = "kyuubiki.operator-execution-program/v1";

pub const OPERATOR_TASK_DIGEST_FIELDS: &[&str] = &[
    "schema_version",
    "task_id",
    "operator",
    "descriptor_authoring",
    "node",
    "input_artifact",
    "config",
    "execution_program",
    "dataset_contract",
    "orchestration_context",
    "runtime_hints",
];

pub fn operator_task_digest_fields() -> &'static [&'static str] {
    OPERATOR_TASK_DIGEST_FIELDS
}

pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Object(object) => canonical_object_json(object),
        Value::Array(values) => {
            let parts = values.iter().map(canonical_json).collect::<Vec<_>>();
            format!("[{}]", parts.join(","))
        }
        Value::Number(number) => canonical_number_json(number),
        _ => serde_json::to_string(value).expect("json scalar should encode"),
    }
}

pub fn canonical_json_sha256(value: &Value) -> String {
    sha256_hex(canonical_json(value).as_bytes())
}

pub fn compute_operator_task_digest(task: &Value) -> Result<String, String> {
    let object = task
        .as_object()
        .ok_or_else(|| "operator task ir must be a json object".to_string())?;

    let integrity = match object.get("integrity") {
        None => None,
        Some(Value::Object(value)) => Some(value),
        _ => return Err("operator task integrity must be an object".to_string()),
    };
    if let Some(algorithm) = integrity.and_then(|value| value.get("digest_algorithm")) {
        if algorithm.as_str() != Some("sha256") {
            return Err("unsupported operator task digest algorithm".to_string());
        }
    }
    let encoding = match integrity.and_then(|value| value.get("task_digest_encoding")) {
        None => crate::TASK_DIGEST_FIXED15_V1,
        Some(Value::String(value)) => value.as_str(),
        _ => return Err("operator task digest encoding must be a string".to_string()),
    };
    compute_digest_with_encoding(object, encoding)
}

fn compute_digest_with_encoding(
    object: &Map<String, Value>,
    encoding: &str,
) -> Result<String, String> {
    match encoding {
        crate::TASK_DIGEST_TYPED_V2 => {
            return crate::task_digest_v2::task_digest(object, OPERATOR_TASK_DIGEST_FIELDS);
        }
        crate::TASK_DIGEST_FIXED15_V1 => {}
        _ => {
            return Err(format!(
                "unsupported operator task digest encoding: {encoding}"
            ));
        }
    }

    let mut digest_payload = Map::new();
    for field in OPERATOR_TASK_DIGEST_FIELDS {
        if let Some(value) = object.get(*field) {
            digest_payload.insert((*field).to_string(), value.clone());
        }
    }

    Ok(sha256_hex(
        canonical_json(&Value::Object(digest_payload)).as_bytes(),
    ))
}

/// Explicit authoring opt-in. Validation never infers an encoding from digest contents.
pub fn seal_operator_task_digest(task: &mut Value, encoding: &str) -> Result<(), String> {
    let object = task
        .as_object_mut()
        .ok_or_else(|| "operator task ir must be a json object".to_string())?;
    if object
        .get("integrity")
        .is_some_and(|value| !value.is_object())
    {
        return Err("operator task integrity must be an object".to_string());
    }
    let digest = compute_digest_with_encoding(object, encoding)?;
    let integrity = object
        .entry("integrity")
        .or_insert_with(|| Value::Object(Map::new()));
    let integrity = integrity.as_object_mut().expect("integrity object checked");
    integrity.insert("digest_algorithm".to_string(), Value::from("sha256"));
    integrity.insert("task_digest_encoding".to_string(), Value::from(encoding));
    integrity.insert("task_digest".to_string(), Value::from(digest));
    Ok(())
}

pub fn verify_operator_task_digest(task: &Value) -> Result<(), OperatorTaskDigestError> {
    verified_digest(task).map(|_| ())
}

fn verified_digest(task: &Value) -> Result<String, OperatorTaskDigestError> {
    let expected = task
        .get("integrity")
        .and_then(Value::as_object)
        .and_then(|integrity| integrity.get("task_digest"))
        .and_then(Value::as_str)
        .ok_or(OperatorTaskDigestError::Missing)?;

    let actual =
        compute_operator_task_digest(task).map_err(OperatorTaskDigestError::InvalidTask)?;

    if expected == actual {
        Ok(actual)
    } else {
        Err(OperatorTaskDigestError::Mismatch {
            expected: expected.to_string(),
            actual,
        })
    }
}

/// Process-local projections of one sealed, admitted TaskIR. Never accepted on the wire.
#[derive(Debug)]
pub struct PreparedOperatorTask {
    pub summary: OperatorTaskExecutionSummary,
    pub preview: OperatorTaskExecutionPreview,
    pub admission_report: crate::OperatorTaskAdmissionReport,
}

#[derive(Debug)]
pub enum OperatorTaskPreparationError {
    Digest(OperatorTaskDigestError),
    Summary(OperatorTaskSummaryError),
    Admission(Box<crate::OperatorTaskAdmissionReport>),
}

impl PreparedOperatorTask {
    pub fn verify(task: &Value) -> Result<Self, OperatorTaskPreparationError> {
        use OperatorTaskPreparationError::*;
        let digest = verified_digest(task).map_err(Digest)?;
        let summary = summarize(task, Some(digest)).map_err(Summary)?;
        let admission_report = crate::build_operator_task_admission_report(task, &summary);
        if !admission_report.accepted {
            return Err(Admission(Box::new(admission_report)));
        }
        let preview = preview_from_summary(task, &summary);
        Ok(Self {
            summary,
            preview,
            admission_report,
        })
    }
}

pub fn summarize_operator_task_execution(
    task: &Value,
) -> Result<OperatorTaskExecutionSummary, String> {
    summarize_operator_task_execution_checked(task).map_err(|error| error.message)
}

pub fn summarize_operator_task_execution_checked(
    task: &Value,
) -> Result<OperatorTaskExecutionSummary, OperatorTaskSummaryError> {
    summarize(task, None)
}

fn summarize(
    task: &Value,
    verified: Option<String>,
) -> Result<OperatorTaskExecutionSummary, OperatorTaskSummaryError> {
    let schema_version = required_string(task, &["schema_version"])?;
    if schema_version != OPERATOR_TASK_IR_SCHEMA {
        return Err(OperatorTaskSummaryError::invalid(format!(
            "operator task schema_version must be {OPERATOR_TASK_IR_SCHEMA}",
        )));
    }

    if required_string(task, &["execution_program", "schema_version"])?
        != OPERATOR_EXECUTION_PROGRAM_SCHEMA
    {
        return Err(OperatorTaskSummaryError::invalid(format!(
            "execution_program.schema_version must be {OPERATOR_EXECUTION_PROGRAM_SCHEMA}"
        )));
    }
    if task
        .pointer("/operator/execution")
        .is_some_and(|v| !v.is_object() && !v.is_null())
        || task
            .get("runtime_hints")
            .is_some_and(|v| !v.is_object() && !v.is_null())
    {
        return Err(OperatorTaskSummaryError::invalid(
            "invalid operator execution or runtime hints",
        ));
    }

    let task_digest = match verified {
        Some(digest) => digest,
        None => compute_operator_task_digest(task).map_err(OperatorTaskSummaryError::invalid)?,
    };
    let operator_id = required_string(task, &["operator", "id"])?.to_string();
    let operator_kind = required_string(task, &["operator", "kind"])?.to_string();
    let program_id = required_string(task, &["execution_program", "program_id"])?.to_string();
    let program_kind = required_string(task, &["execution_program", "program_kind"])?.to_string();
    let runtime_protocol =
        required_string(task, &["execution_program", "runtime_protocol"])?.to_string();
    let abi_kind = required_string(task, &["execution_program", "abi", "kind"])?.to_string();
    let entrypoint_kind =
        required_string(task, &["execution_program", "entrypoint", "kind"])?.to_string();
    let entrypoint_name =
        required_string(task, &["execution_program", "entrypoint", "name"])?.to_string();
    // A malformed pin must not collapse into the legacy, unversioned route.
    for binding in [
        &task["operator"]["execution"],
        &task["execution_program"],
        &task["runtime_hints"],
    ] {
        for field in ["package_ref", "package_version"] {
            if !binding[field].is_null() && !binding[field].is_string() {
                return Err(OperatorTaskSummaryError::invalid(format!(
                    "invalid operator task {field}"
                )));
            }
        }
    }
    let package_ref = optional_string(task, &["execution_program", "package_ref"]);
    let package_version = optional_string(task, &["execution_program", "package_version"]);
    let authority_mode = optional_string(task, &["runtime_hints", "authority_mode"]);
    let execution_mode = optional_string(task, &["runtime_hints", "execution_mode"]);
    let cache_scope = optional_string(task, &["runtime_hints", "cache_scope"]);
    let agent_fetchable = optional_bool(task, &["runtime_hints", "agent_fetchable"]);

    if program_id != operator_id
        || program_kind != operator_kind
        || crate::OperatorKind::from_task_kind(&program_kind).is_none()
    {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::ProgramMismatch,
            "operator task execution program does not match operator",
        ));
    }

    validate_mirror_field(
        "execution_program.entrypoint.operator_kind",
        optional_string(task, &["execution_program", "entrypoint", "operator_kind"]).as_deref(),
        "operator.kind",
        &operator_kind,
    )?;
    validate_mirror_field(
        "runtime_hints.operator_kind",
        optional_string(task, &["runtime_hints", "operator_kind"]).as_deref(),
        "operator.kind",
        &operator_kind,
    )?;
    validate_optional_mirror_field(
        "operator.execution.package_ref",
        optional_string(task, &["operator", "execution", "package_ref"]).as_deref(),
        "execution_program.package_ref",
        package_ref.as_deref(),
    )?;
    validate_optional_mirror_field(
        "runtime_hints.package_ref",
        optional_string(task, &["runtime_hints", "package_ref"]).as_deref(),
        "execution_program.package_ref",
        package_ref.as_deref(),
    )?;
    validate_optional_mirror_field(
        "runtime_hints.package_version",
        optional_string(task, &["runtime_hints", "package_version"]).as_deref(),
        "execution_program.package_version",
        package_version.as_deref(),
    )?;

    let solver_rpc = if program_kind == "solver" {
        builtin_solver_rpc(&operator_id)
    } else {
        None
    };
    // Leave unbundled, unknown RPCs visible to capability negotiation (which
    // can report "operator_id" unsupported). Packages cannot invent an RPC.
    let packaged_solver = program_kind == "solver"
        && solver_rpc.is_none()
        && (package_ref.is_some() || execution_mode.as_deref() != Some("agent_native"));
    if packaged_solver && !is_pinned_package(package_ref.as_deref(), package_version.as_deref()) {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::ExecutionAbiMismatch,
            "external solver requires a versioned bundle or Orchestra package",
        ));
    }
    validate_execution_abi(
        &program_kind,
        &runtime_protocol,
        &abi_kind,
        &entrypoint_kind,
        packaged_solver,
    )?;

    // A library-managed descriptor can be resolved later, a pinned one cannot.
    validate_mirror_field(
        "operator.execution.package_version",
        task.pointer("/operator/execution/package_version")
            .and_then(Value::as_str)
            .filter(|version| !matches!(*version, "" | "library-managed")),
        "execution_program.package_version",
        package_version.as_deref().unwrap_or_default(),
    )?;
    validate_package_integrity(
        task,
        &abi_kind,
        package_ref.as_deref(),
        package_version.as_deref(),
    )?;

    // Built-in solver IDs have explicit RPC names; do not ignore a contradictory
    // entrypoint simply because dispatch ultimately uses the operator ID.
    if (abi_kind == "operator_task" && entrypoint_name != operator_id)
        || solver_rpc.is_some_and(|method| entrypoint_name != method)
    {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::EntrypointMismatch,
            "operator task entrypoint does not match operator id",
        ));
    }

    Ok(OperatorTaskExecutionSummary {
        task_digest,
        task_id: required_string(task, &["task_id"])?.to_string(),
        operator_id,
        operator_kind,
        program_id,
        program_kind,
        runtime_protocol,
        abi_kind,
        entrypoint_kind,
        entrypoint_name,
        package_ref,
        package_version,
        authority_mode,
        execution_mode,
        cache_scope,
        agent_fetchable,
    })
}

pub fn preview_operator_task_execution(
    task: &Value,
) -> Result<OperatorTaskExecutionPreview, OperatorTaskSummaryError> {
    let summary = summarize_operator_task_execution_checked(task)?;
    Ok(preview_from_summary(task, &summary))
}

pub(crate) fn preview_from_summary(
    task: &Value,
    summary: &OperatorTaskExecutionSummary,
) -> OperatorTaskExecutionPreview {
    let package_fetch_required = task_requires_package_fetch(summary);
    let package_readiness_gate = package_readiness_gate(summary, package_fetch_required);
    let result_serialization =
        optional_string(task, &["execution_program", "abi", "output_encoding"])
            .unwrap_or_else(|| "json".to_string());
    let dispatch_route = dispatch_route(summary, package_fetch_required);
    let offline_runnable = task_is_offline_runnable(summary, package_fetch_required);
    let dispatch_warnings = dispatch_warnings(summary, package_fetch_required, offline_runnable);

    OperatorTaskExecutionPreview {
        task_digest: summary.task_digest.clone(),
        task_id: summary.task_id.clone(),
        operator_id: summary.operator_id.clone(),
        operator_kind: summary.operator_kind.clone(),
        dispatch_route,
        package_ref: summary.package_ref.clone(),
        package_version: summary.package_version.clone(),
        package_fetch_required,
        package_readiness_gate,
        result_serialization,
        authority_mode: summary.authority_mode.clone(),
        execution_mode: summary.execution_mode.clone(),
        cache_scope: summary.cache_scope.clone(),
        agent_fetchable: summary.agent_fetchable,
        offline_runnable,
        dispatch_warnings,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OperatorTaskDigestError {
    Missing,
    InvalidTask(String),
    Mismatch { expected: String, actual: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OperatorTaskSummaryErrorCode {
    Invalid,
    MissingField,
    MirrorMismatch,
    ExecutionAbiMismatch,
    ProgramMismatch,
    EntrypointMismatch,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatorTaskSummaryError {
    pub code: OperatorTaskSummaryErrorCode,
    pub message: String,
}

impl OperatorTaskSummaryError {
    fn new(code: OperatorTaskSummaryErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn invalid(message: impl Into<String>) -> Self {
        Self::new(OperatorTaskSummaryErrorCode::Invalid, message)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatorTaskExecutionSummary {
    pub task_digest: String,
    pub task_id: String,
    pub operator_id: String,
    pub operator_kind: String,
    pub program_id: String,
    pub program_kind: String,
    pub runtime_protocol: String,
    pub abi_kind: String,
    pub entrypoint_kind: String,
    pub entrypoint_name: String,
    pub package_ref: Option<String>,
    pub package_version: Option<String>,
    pub authority_mode: Option<String>,
    pub execution_mode: Option<String>,
    pub cache_scope: Option<String>,
    pub agent_fetchable: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OperatorTaskExecutionPreview {
    pub task_digest: String,
    pub task_id: String,
    pub operator_id: String,
    pub operator_kind: String,
    pub dispatch_route: String,
    pub package_ref: Option<String>,
    pub package_version: Option<String>,
    pub package_fetch_required: bool,
    pub package_readiness_gate: String,
    pub result_serialization: String,
    pub authority_mode: Option<String>,
    pub execution_mode: Option<String>,
    pub cache_scope: Option<String>,
    pub agent_fetchable: Option<bool>,
    pub offline_runnable: bool,
    pub dispatch_warnings: Vec<String>,
}

fn canonical_object_json(object: &Map<String, Value>) -> String {
    let mut keys = object.keys().collect::<Vec<_>>();
    keys.sort();

    let parts = keys
        .into_iter()
        .map(|key| {
            let encoded_key = serde_json::to_string(key).expect("json object key should encode");
            let encoded_value = canonical_json(&object[key]);
            format!("{encoded_key}:{encoded_value}")
        })
        .collect::<Vec<_>>();

    format!("{{{}}}", parts.join(","))
}

fn canonical_number_json(number: &serde_json::Number) -> String {
    if let Some(value) = number.as_i64() {
        return value.to_string();
    }
    if let Some(value) = number.as_u64() {
        return value.to_string();
    }
    let value = number.as_f64().expect("json number should be finite");
    let mut encoded = format!("{value:.15}");
    while encoded.ends_with('0') {
        encoded.pop();
    }
    if encoded.ends_with('.') {
        encoded.push('0');
    }
    encoded
}

fn validate_package_integrity(
    task: &Value,
    abi: &str,
    reference: Option<&str>,
    version: Option<&str>,
) -> Result<(), OperatorTaskSummaryError> {
    let pin = &task["execution_program"]["package_integrity"];
    let authored = &task["operator"]["execution"]["integrity"];
    if !authored.is_null() {
        let digest = match authored["algorithm"].as_str() {
            Some("sha256") => authored["digest"].as_str(),
            None if authored.get("algorithm").is_none() => authored["sha256"].as_str(),
            _ => None,
        };
        if digest.is_none() || pin["algorithm"] != "sha256" || pin["digest"].as_str() != digest {
            return Err(OperatorTaskSummaryError::new(
                OperatorTaskSummaryErrorCode::MirrorMismatch,
                "operator.execution.integrity must match execution_program.package_integrity",
            ));
        }
    }
    if pin.is_null() {
        return Ok(());
    }
    if abi != "operator_task" {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::ExecutionAbiMismatch,
            "a solver RPC cannot execute a pinned library",
        ));
    }
    if !is_pinned_package(reference, version) {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::MissingField,
            "an operator package digest requires a package reference and concrete version",
        ));
    }
    if pin.as_object().map(Map::len) != Some(2)
        || pin["algorithm"] != "sha256"
        || !pin["digest"].as_str().is_some_and(|value| {
            value.len() == 64
                && value
                    .bytes()
                    .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        })
    {
        return Err(OperatorTaskSummaryError::invalid(
            "invalid execution_program.package_integrity",
        ));
    }
    Ok(())
}

fn is_pinned_package(reference: Option<&str>, version: Option<&str>) -> bool {
    reference.is_some_and(|value| {
        ["bundle://", "orchestra://"].iter().any(|prefix| {
            value
                .strip_prefix(prefix)
                .is_some_and(|path| !path.trim().is_empty())
        })
    }) && version.is_some_and(|value| !matches!(value.trim(), "" | "library-managed"))
}

fn builtin_solver_rpc(operator_id: &str) -> Option<String> {
    use serde::de::value::{Error, StrDeserializer};
    let name = operator_id.strip_prefix("solve.")?;
    // Reserve all native RPC solvers, not only the smaller TaskIR dispatch subset.
    // The public Stokes operator IDs predate the RPC's explicit "plane" spelling.
    let name = match name {
        "stokes_flow_quad_2d" => "stokes_flow_plane_quad_2d",
        "stokes_flow_triangle_2d" => "stokes_flow_plane_triangle_2d",
        name => name,
    };
    let method = format!("solve_{name}");
    crate::RpcMethod::deserialize(StrDeserializer::<Error>::new(&method)).ok()?;
    Some(method)
}

fn validate_execution_abi(
    program_kind: &str,
    runtime_protocol: &str,
    abi_kind: &str,
    entrypoint_kind: &str,
    packaged_solver: bool,
) -> Result<(), OperatorTaskSummaryError> {
    let expected = if program_kind == "solver" && !packaged_solver {
        (
            "kyuubiki.solver-rpc/v1",
            "solver_rpc",
            "solver_method",
            "solver execution program",
        )
    } else {
        (
            "kyuubiki.operator-execution/v1",
            "operator_task",
            "operator_id",
            "operator execution program",
        )
    };

    if runtime_protocol != expected.0 || abi_kind != expected.1 || entrypoint_kind != expected.2 {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::ExecutionAbiMismatch,
            format!(
                "{} has inconsistent runtime protocol, abi, or entrypoint",
                expected.3
            ),
        ));
    }

    Ok(())
}

fn task_requires_package_fetch(summary: &OperatorTaskExecutionSummary) -> bool {
    summary.execution_mode.as_deref() == Some("orchestra_fetch")
        || summary.authority_mode.as_deref() == Some("central_operator_library")
        || summary.agent_fetchable == Some(true)
        || summary
            .package_ref
            .as_deref()
            .is_some_and(|package_ref| package_ref.starts_with("orchestra://"))
}

fn package_readiness_gate(
    summary: &OperatorTaskExecutionSummary,
    package_fetch_required: bool,
) -> String {
    if package_fetch_required {
        return "central_package_readiness".to_string();
    }
    if summary.package_ref.is_some() {
        return "local_package_readiness".to_string();
    }
    "built_in_operator_descriptor".to_string()
}

fn dispatch_route(summary: &OperatorTaskExecutionSummary, package_fetch_required: bool) -> String {
    if summary.abi_kind == "solver_rpc" {
        return "solver_rpc".to_string();
    }
    if package_fetch_required {
        return "fetch_package_then_operator_task".to_string();
    }
    "local_operator_task".to_string()
}

fn task_is_offline_runnable(
    summary: &OperatorTaskExecutionSummary,
    package_fetch_required: bool,
) -> bool {
    !package_fetch_required
        && !matches!(
            summary.authority_mode.as_deref(),
            Some("central_operator_library")
        )
        && !matches!(summary.execution_mode.as_deref(), Some("orchestra_fetch"))
}

fn dispatch_warnings(
    summary: &OperatorTaskExecutionSummary,
    package_fetch_required: bool,
    offline_runnable: bool,
) -> Vec<String> {
    let mut warnings = Vec::new();
    if package_fetch_required && summary.package_ref.is_none() {
        warnings.push(
            "package fetch is required but execution_program.package_ref is missing".to_string(),
        );
    }
    if !offline_runnable && summary.cache_scope.is_none() {
        warnings.push(
            "remote or centralized execution should declare runtime_hints.cache_scope".to_string(),
        );
    }
    warnings
}

fn validate_mirror_field(
    mirror_name: &str,
    mirror_value: Option<&str>,
    source_name: &str,
    source_value: &str,
) -> Result<(), OperatorTaskSummaryError> {
    if let Some(value) = mirror_value
        && value != source_value
    {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::MirrorMismatch,
            format!("operator task {mirror_name} must match {source_name}"),
        ));
    }

    Ok(())
}

fn validate_optional_mirror_field(
    mirror_name: &str,
    mirror_value: Option<&str>,
    source_name: &str,
    source_value: Option<&str>,
) -> Result<(), OperatorTaskSummaryError> {
    if let (Some(mirror), Some(source)) = (mirror_value, source_value)
        && mirror != source
    {
        return Err(OperatorTaskSummaryError::new(
            OperatorTaskSummaryErrorCode::MirrorMismatch,
            format!("operator task {mirror_name} must match {source_name}"),
        ));
    }

    Ok(())
}

fn required_string<'a>(
    value: &'a Value,
    path: &[&str],
) -> Result<&'a str, OperatorTaskSummaryError> {
    value
        .pointer(&format!("/{}", path.join("/")))
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            OperatorTaskSummaryError::new(
                OperatorTaskSummaryErrorCode::MissingField,
                format!("operator task missing {}", path.join(".")),
            )
        })
}

fn optional_string(value: &Value, path: &[&str]) -> Option<String> {
    value
        .pointer(&format!("/{}", path.join("/")))
        .and_then(Value::as_str)
        .map(ToString::to_string)
}

fn optional_bool(value: &Value, path: &[&str]) -> Option<bool> {
    value
        .pointer(&format!("/{}", path.join("/")))
        .and_then(Value::as_bool)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}
