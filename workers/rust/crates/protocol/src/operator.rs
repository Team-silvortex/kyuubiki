use serde::ser::SerializeStruct;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const WORKFLOW_DATASET_DATA_CLASSES: &[&str] = &[
    "study_model",
    "result",
    "field",
    "table",
    "report",
    "export",
    "scalar",
    "metadata",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperatorKind {
    Solver,
    Transform,
    Extract,
    Export,
    WorkflowBridge,
}

impl OperatorKind {
    /// Older project manifests use the graph node spelling. Preserve the pin
    /// verbatim; only the task and the loaded handler index use the wire name.
    pub fn package_task_kind(kind: &str) -> &str {
        match kind {
            "solve" => "solver",
            other => other,
        }
    }

    pub fn from_task_kind(kind: &str) -> Option<Self> {
        use serde::de::value::{Error, StrDeserializer};
        Self::deserialize(StrDeserializer::<Error>::new(kind)).ok()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperatorOrigin {
    BuiltIn,
    ExternalLocal,
    ExternalRemote,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorSchemaRef {
    pub schema: String,
    pub version: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OperatorValidationStatus {
    Verified,
    Partial,
    Unverified,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorPortDescriptor {
    pub id: String,
    pub artifact_type: String,
    pub description: String,
    #[serde(default)]
    pub dataset_value: Option<String>,
    #[serde(default)]
    pub schema_ref: Option<OperatorSchemaRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct OperatorValidationProfile {
    pub baseline_status: OperatorValidationStatus,
    #[serde(default)]
    pub baseline_cases: Vec<String>,
    #[serde(default)]
    pub smoke_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowDatasetEncoding {
    Json,
    JsonLines,
    F64Le,
    F32Le,
    I64Le,
    I32Le,
    U8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkflowDatasetAxis {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub semantic: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct WorkflowDatasetShape {
    #[serde(default)]
    pub axes: Vec<WorkflowDatasetAxis>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkflowDatasetValueInfo {
    pub id: String,
    pub data_class: String,
    pub element_type: String,
    pub shape: WorkflowDatasetShape,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub semantic_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub encoding: Option<WorkflowDatasetEncoding>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub schema_ref: Option<OperatorSchemaRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Default)]
#[serde(from = "WorkflowDatasetContractWire")]
pub struct WorkflowDatasetContract {
    pub id: String,
    pub version: String,
    #[serde(default)]
    pub values: Vec<WorkflowDatasetValueInfo>,
    #[serde(default)]
    pub metadata: BTreeMap<String, String>,
}

// Keep the wire marker mandatory without adding a field to Rust authoring structs.
#[derive(Deserialize)]
enum WorkflowDatasetSchema {
    #[serde(rename = "kyuubiki.workflow-dataset/v1")]
    V1,
}

#[derive(Deserialize)]
struct WorkflowDatasetContractWire {
    #[serde(rename = "schema_version")]
    _schema_version: WorkflowDatasetSchema,
    id: String,
    version: String,
    #[serde(default)]
    values: Vec<WorkflowDatasetValueInfo>,
    #[serde(default)]
    metadata: BTreeMap<String, String>,
}

impl From<WorkflowDatasetContractWire> for WorkflowDatasetContract {
    fn from(wire: WorkflowDatasetContractWire) -> Self {
        Self {
            id: wire.id,
            version: wire.version,
            values: wire.values,
            metadata: wire.metadata,
        }
    }
}

impl Serialize for WorkflowDatasetContract {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut state = serializer.serialize_struct("WorkflowDatasetContract", 5)?;
        state.serialize_field("schema_version", "kyuubiki.workflow-dataset/v1")?;
        state.serialize_field("id", &self.id)?;
        state.serialize_field("version", &self.version)?;
        state.serialize_field("values", &self.values)?;
        state.serialize_field("metadata", &self.metadata)?;
        state.end()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OperatorDescriptor {
    pub id: String,
    pub version: String,
    pub domain: String,
    pub family: String,
    pub kind: OperatorKind,
    pub summary: String,
    pub capability_tags: Vec<String>,
    pub origin: OperatorOrigin,
    pub input_schema: OperatorSchemaRef,
    pub output_schema: OperatorSchemaRef,
    #[serde(default)]
    pub inputs: Vec<OperatorPortDescriptor>,
    #[serde(default)]
    pub outputs: Vec<OperatorPortDescriptor>,
    pub validation: OperatorValidationProfile,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
pub struct OperatorRunContext {
    pub orchestrated: bool,
    pub project_id: Option<String>,
    pub model_id: Option<String>,
    pub workflow_run_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OperatorRunRequest {
    pub operator_id: String,
    pub input: Value,
    #[serde(default)]
    pub context: OperatorRunContext,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OperatorTaskInputEnvelope<P = Value, C = Value> {
    pub payload: P,
    #[serde(default)]
    pub config: C,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OperatorArtifactRef {
    pub kind: String,
    pub id: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OperatorRunResult {
    pub operator_id: String,
    pub summary: Value,
    #[serde(default)]
    pub artifacts: Vec<OperatorArtifactRef>,
}
