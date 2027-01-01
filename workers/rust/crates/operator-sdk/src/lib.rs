mod builder;
mod distribution;
mod json_abi;
mod loader;
mod manifest;
#[cfg(test)]
mod manifest_fuzz;
mod model_authoring;
mod readiness;
mod surface;
use kyuubiki_protocol::{
    OperatorDescriptor, OperatorRunContext, OperatorRunRequest, OperatorRunResult,
};
use serde::de::DeserializeOwned;
use std::collections::BTreeMap;
use std::fmt::{Display, Formatter};
use std::sync::Arc;

pub use builder::{
    OperatorDescriptorBuilder, operator_port, operator_port_with_dataset, operator_summary_result,
    partial_validation, verified_validation,
};
pub use distribution::{
    OPERATOR_PACKAGE_DISTRIBUTION_FILE, OPERATOR_PACKAGE_DISTRIBUTION_SCHEMA_VERSION,
    OperatorDistributionError, OperatorPackageDistributionArtifact,
    OperatorPackageDistributionManifest, operator_distribution_artifact_for_target,
    read_operator_package_distribution, validate_operator_package_distribution,
};
pub use json_abi::{
    MAX_OPERATOR_JSON_ABI_BYTES, OPERATOR_JSON_ABI_ERROR, OPERATOR_JSON_ABI_FREE_SYMBOL,
    OPERATOR_JSON_ABI_INVALID_OUTPUT, OPERATOR_JSON_ABI_OK, OPERATOR_JSON_ABI_SCHEMA_VERSION,
    OperatorJsonAbiBuffer, OperatorJsonEntrypoint, OperatorJsonFreeEntrypoint,
    decode_operator_json_abi_response, execute_operator_json_abi, free_operator_json_abi_buffer,
};
pub use kyuubiki_platform::{
    LIB_EXTENSION_PLACEHOLDER, LIB_PREFIX_PLACEHOLDER, current_platform_library_extension,
    current_platform_library_file_name, current_platform_library_path,
    current_platform_library_prefix, current_platform_target_id, expand_platform_library_template,
};
pub use kyuubiki_resource_contract::{PhysicalResource, PhysicalResources, ResourceBasis};
pub use loader::{
    OperatorPackageActivator, OperatorPackageLoadError, OperatorPackageLoadPlan,
    OperatorPackageLoadSummary, activate_discovered_operator_packages,
    build_operator_package_load_plan, discover_and_activate_operator_packages,
};
pub use manifest::{
    DiscoveredOperatorPackage, OPERATOR_PACKAGE_MANIFEST_FILE, OPERATOR_PACKAGE_SCHEMA_VERSION,
    OPERATOR_SDK_API_VERSION, OperatorManifestError, OperatorPackageManifest,
    OperatorPackageOperatorEntry, discover_operator_packages, read_operator_package_manifest,
};
pub use model_authoring::{
    OPERATOR_MODEL_AUTHORING_MANIFEST_SCHEMA_VERSION, OPERATOR_MODEL_DRAFT_SCHEMA_VERSION,
    OperatorModelAuthoringManifest, OperatorModelAuthoringPolicy, OperatorModelDraft,
    OperatorModelDraftReport, OperatorModelHandlerTrait, OperatorModelImplementationDraft,
    operator_model_authoring_manifest, validate_operator_model_draft,
};
pub use readiness::{
    OperatorSdkReadinessIssue, OperatorSdkReadinessReport, OperatorSdkReadinessSeverity,
    operator_descriptor_readiness, operator_package_descriptor_readiness,
    operator_package_manifest_readiness,
};
pub use surface::{
    OPERATOR_SDK_SURFACE_SCHEMA_VERSION, OperatorSdkSurfaceArea, OperatorSdkSurfaceManifest,
    find_operator_sdk_surface_area, operator_sdk_surface_areas, operator_sdk_surface_manifest,
};

pub trait OperatorHandler: Send + Sync {
    fn descriptor(&self) -> &OperatorDescriptor;
    fn run(&self, request: OperatorRunRequest) -> Result<OperatorRunResult, OperatorSdkError>;
}

pub trait JsonOperator: Send + Sync {
    type Input: DeserializeOwned;

    fn descriptor(&self) -> &OperatorDescriptor;

    fn run_typed(
        &self,
        input: Self::Input,
        context: &OperatorRunContext,
    ) -> Result<OperatorRunResult, OperatorSdkError>;
}

pub struct JsonOperatorAdapter<T> {
    inner: T,
}

impl<T> JsonOperatorAdapter<T> {
    pub fn new(inner: T) -> Self {
        Self { inner }
    }
}

impl<T> OperatorHandler for JsonOperatorAdapter<T>
where
    T: JsonOperator,
{
    fn descriptor(&self) -> &OperatorDescriptor {
        self.inner.descriptor()
    }

    fn run(&self, request: OperatorRunRequest) -> Result<OperatorRunResult, OperatorSdkError> {
        let input_shape = operator_input_shape(&request.input);
        let decoded = serde_json::from_value::<T::Input>(request.input).map_err(|error| {
            OperatorSdkError::DecodeInput {
                operator_id: request.operator_id.clone(),
                message: format!("{error}; input_shape={input_shape}"),
            }
        })?;
        let result = self.inner.run_typed(decoded, &request.context)?;
        validate_run_result(&request.operator_id, result)
    }
}

fn operator_input_shape(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Object(entries) => format!(
            "object(key_count={},payload={},config={})",
            entries.len(),
            json_value_kind(entries.get("payload")),
            json_value_kind(entries.get("config"))
        ),
        serde_json::Value::Array(entries) => format!("array(length={})", entries.len()),
        other => json_value_kind(Some(other)).to_string(),
    }
}

fn json_value_kind(value: Option<&serde_json::Value>) -> &'static str {
    match value {
        None => "missing",
        Some(serde_json::Value::Null) => "null",
        Some(serde_json::Value::Bool(_)) => "boolean",
        Some(serde_json::Value::Number(_)) => "number",
        Some(serde_json::Value::String(_)) => "string",
        Some(serde_json::Value::Array(_)) => "array",
        Some(serde_json::Value::Object(_)) => "object",
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OperatorSdkError {
    DuplicateOperator {
        operator_id: String,
    },
    UnknownOperator {
        operator_id: String,
    },
    DecodeInput {
        operator_id: String,
        message: String,
    },
    Handler {
        operator_id: String,
        message: String,
    },
}

impl Display for OperatorSdkError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::DuplicateOperator { operator_id } => {
                write!(f, "operator already registered: {operator_id}")
            }
            Self::UnknownOperator { operator_id } => {
                write!(f, "operator is not registered: {operator_id}")
            }
            Self::DecodeInput {
                operator_id,
                message,
            } => {
                write!(f, "operator {operator_id} input decode failed: {message}")
            }
            Self::Handler {
                operator_id,
                message,
            } => {
                write!(f, "operator {operator_id} failed: {message}")
            }
        }
    }
}

impl std::error::Error for OperatorSdkError {}

pub(crate) fn validate_run_result(
    requested_id: &str,
    result: OperatorRunResult,
) -> Result<OperatorRunResult, OperatorSdkError> {
    if result.operator_id != requested_id {
        return Err(OperatorSdkError::Handler {
            operator_id: requested_id.to_owned(),
            message: "operator result identity mismatch; result was rejected, not relabeled".into(),
        });
    }
    Ok(result)
}

#[derive(Default, Clone)]
pub struct OperatorRegistry {
    handlers: BTreeMap<String, Arc<dyn OperatorHandler>>,
}

impl OperatorRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register<H>(&mut self, handler: H) -> Result<(), OperatorSdkError>
    where
        H: OperatorHandler + 'static,
    {
        self.insert_handler(Arc::new(handler))
    }

    pub fn register_json<T>(&mut self, operator: T) -> Result<(), OperatorSdkError>
    where
        T: JsonOperator + 'static,
    {
        self.insert_handler(Arc::new(JsonOperatorAdapter::new(operator)))
    }

    /// Read the handler set without cloning schemas and port descriptions.
    pub fn operator_ids(&self) -> impl Iterator<Item = &str> {
        self.handlers.keys().map(String::as_str)
    }

    pub fn contains(&self, operator_id: &str) -> bool {
        self.handlers.contains_key(operator_id)
    }

    pub fn descriptors(&self) -> Vec<OperatorDescriptor> {
        self.handlers
            .values()
            .map(|handler| handler.descriptor().clone())
            .collect()
    }

    pub fn describe(&self, operator_id: &str) -> Option<OperatorDescriptor> {
        self.handlers
            .get(operator_id)
            .map(|handler| handler.descriptor().clone())
    }

    pub fn run(&self, request: OperatorRunRequest) -> Result<OperatorRunResult, OperatorSdkError> {
        let handler = self.handlers.get(&request.operator_id).ok_or_else(|| {
            OperatorSdkError::UnknownOperator {
                operator_id: request.operator_id.clone(),
            }
        })?;
        let requested_id = request.operator_id.clone();
        let result = handler.run(request)?;
        validate_run_result(&requested_id, result)
    }

    pub fn try_transaction<E>(
        &mut self,
        apply: impl FnOnce(&mut OperatorRegistry) -> Result<(), E>,
    ) -> Result<(), E> {
        let mut staged = self.clone();
        apply(&mut staged)?;
        *self = staged;
        Ok(())
    }

    fn insert_handler(
        &mut self,
        handler: Arc<dyn OperatorHandler>,
    ) -> Result<(), OperatorSdkError> {
        let operator_id = handler.descriptor().id.clone();
        if self.handlers.contains_key(&operator_id) {
            return Err(OperatorSdkError::DuplicateOperator { operator_id });
        }
        self.handlers.insert(operator_id, handler);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        JsonOperator, OperatorDescriptorBuilder, OperatorHandler, OperatorRegistry,
        OperatorSdkError, operator_summary_result, partial_validation,
    };
    use kyuubiki_protocol::{
        OperatorDescriptor, OperatorKind, OperatorRunContext, OperatorRunRequest, OperatorRunResult,
    };
    use serde::Deserialize;

    #[derive(Debug, Deserialize)]
    struct EchoInput {
        value: i64,
    }

    struct EchoOperator {
        descriptor: OperatorDescriptor,
    }

    struct WrongIdentity {
        descriptor: OperatorDescriptor,
        returned_id: &'static str,
    }

    impl OperatorHandler for WrongIdentity {
        fn descriptor(&self) -> &OperatorDescriptor {
            &self.descriptor
        }
        fn run(&self, _request: OperatorRunRequest) -> Result<OperatorRunResult, OperatorSdkError> {
            Ok(operator_summary_result(
                self.returned_id,
                serde_json::json!({"value": 999}),
            ))
        }
    }

    impl JsonOperator for WrongIdentity {
        type Input = serde_json::Value;
        fn descriptor(&self) -> &OperatorDescriptor {
            &self.descriptor
        }
        fn run_typed(
            &self,
            _input: Self::Input,
            _context: &OperatorRunContext,
        ) -> Result<OperatorRunResult, OperatorSdkError> {
            Ok(operator_summary_result(
                self.returned_id,
                serde_json::json!({"value": 999}),
            ))
        }
    }

    #[test]
    fn registry_rejects_wrong_result_identity_for_native_and_json_handlers() {
        for returned_id in [
            "",
            "extract.other",
            " transform.fixture",
            "transform.fixture ",
            "Transform.fixture",
        ] {
            for typed in [false, true] {
                let mut registry = OperatorRegistry::new();
                let handler = WrongIdentity {
                    descriptor: EchoOperator::with_id("transform.fixture").descriptor,
                    returned_id,
                };
                if typed {
                    registry.register_json(handler).unwrap();
                } else {
                    registry.register(handler).unwrap();
                }
                registry.register_json(EchoOperator::new()).unwrap();
                let request = |id: &str| OperatorRunRequest {
                    operator_id: id.into(),
                    input: serde_json::json!({"value":42}),
                    context: OperatorRunContext::default(),
                };
                let error = registry.run(request("transform.fixture")).unwrap_err();
                assert!(
                    matches!(error, OperatorSdkError::Handler { ref operator_id, ref message }
                    if operator_id == "transform.fixture" && message.contains("operator result identity mismatch"))
                );
                let healthy = registry.run(request("transform.echo_integer")).unwrap();
                assert_eq!(healthy.operator_id, "transform.echo_integer");
                assert_eq!(healthy.summary["echo"], 42);
            }
        }
    }

    #[test]
    fn json_adapter_rejects_wrong_result_identity_without_registry() {
        let adapter = super::JsonOperatorAdapter::new(WrongIdentity {
            descriptor: EchoOperator::with_id("transform.fixture").descriptor,
            returned_id: "extract.other",
        });
        let error = adapter
            .run(OperatorRunRequest {
                operator_id: "transform.fixture".into(),
                input: serde_json::json!({}),
                context: OperatorRunContext::default(),
            })
            .unwrap_err();
        assert!(
            error
                .to_string()
                .contains("operator result identity mismatch")
        );
    }

    impl EchoOperator {
        fn new() -> Self {
            Self::with_id("transform.echo_integer")
        }

        fn with_id(operator_id: &str) -> Self {
            Self {
                descriptor: OperatorDescriptorBuilder::new(
                    operator_id,
                    OperatorKind::Transform,
                    "multi_domain",
                    "echo_integer",
                )
                .summary("Echo an integer payload for operator-SDK testing.")
                .capability_tags(["test", "headless_safe"])
                .validation(partial_validation("operator_sdk_echo"))
                .build(),
            }
        }
    }

    impl JsonOperator for EchoOperator {
        type Input = EchoInput;

        fn descriptor(&self) -> &OperatorDescriptor {
            &self.descriptor
        }

        fn run_typed(
            &self,
            input: Self::Input,
            context: &OperatorRunContext,
        ) -> Result<OperatorRunResult, OperatorSdkError> {
            Ok(operator_summary_result(
                self.descriptor.id.clone(),
                serde_json::json!({
                    "echo": input.value,
                    "project_id": context.project_id,
                    "orchestrated": context.orchestrated,
                }),
            ))
        }
    }

    #[test]
    fn registers_json_operator_and_runs_it() {
        let mut registry = OperatorRegistry::new();
        registry
            .register_json(EchoOperator::new())
            .expect("operator should register");

        let descriptors = registry.descriptors();
        assert_eq!(descriptors.len(), 1);
        assert_eq!(descriptors[0].id, "transform.echo_integer");

        let result = registry
            .run(OperatorRunRequest {
                operator_id: "transform.echo_integer".to_string(),
                input: serde_json::json!({ "value": 42 }),
                context: OperatorRunContext {
                    orchestrated: true,
                    project_id: Some("project-alpha".to_string()),
                    model_id: None,
                    workflow_run_id: None,
                },
            })
            .expect("operator should run");

        assert_eq!(result.summary["echo"].as_i64(), Some(42));
        assert_eq!(result.summary["project_id"].as_str(), Some("project-alpha"));
    }

    #[test]
    fn rejects_duplicate_operator_registration() {
        let mut registry = OperatorRegistry::new();
        registry
            .register_json(EchoOperator::new())
            .expect("first registration should succeed");

        let error = registry
            .register_json(EchoOperator::new())
            .expect_err("duplicate registration should fail");

        assert_eq!(
            error,
            OperatorSdkError::DuplicateOperator {
                operator_id: "transform.echo_integer".to_string(),
            }
        );
    }

    #[test]
    fn registry_transaction_rolls_back_partial_registration() {
        let mut registry = OperatorRegistry::new();
        registry
            .register_json(EchoOperator::new())
            .expect("base operator should register");

        let result: Result<(), &str> = registry.try_transaction(|staged| {
            staged
                .register_json(EchoOperator::with_id("transform.staged_echo"))
                .map_err(|_| "staged registration failed")?;
            Err("forced package failure")
        });

        assert_eq!(result, Err("forced package failure"));
        assert!(registry.describe("transform.echo_integer").is_some());
        assert!(registry.describe("transform.staged_echo").is_none());
    }

    #[test]
    fn reports_decode_failures_with_operator_context() {
        let mut registry = OperatorRegistry::new();
        registry
            .register_json(EchoOperator::new())
            .expect("operator should register");

        let error = registry
            .run(OperatorRunRequest {
                operator_id: "transform.echo_integer".to_string(),
                input: serde_json::json!({ "value": "not-an-integer" }),
                context: OperatorRunContext::default(),
            })
            .expect_err("invalid input should fail");

        match error {
            OperatorSdkError::DecodeInput {
                operator_id,
                message,
            } => {
                assert_eq!(operator_id, "transform.echo_integer");
                assert!(
                    message
                        .contains("input_shape=object(key_count=1,payload=missing,config=missing)")
                );
            }
            other => panic!("unexpected error: {other}"),
        }
    }
}
