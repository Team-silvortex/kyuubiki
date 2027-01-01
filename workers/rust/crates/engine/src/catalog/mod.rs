mod bridges;
mod builtins;
mod descriptors;
mod reporting;
mod workflow_transform_diagnostics;
mod workflow_transform_physics;
mod workflow_transform_summary;
mod workflow_transforms;

use kyuubiki_protocol::OperatorDescriptor;
use std::sync::LazyLock;

// Only static metadata is shared. A package host still owns its own activated handlers.
static BUILTINS: LazyLock<Vec<OperatorDescriptor>> =
    LazyLock::new(builtins::built_in_operator_descriptors);

pub fn built_in_operator_descriptors() -> Vec<OperatorDescriptor> {
    BUILTINS.clone()
}

pub fn describe_built_in_operator(id: &str) -> Option<OperatorDescriptor> {
    BUILTINS
        .iter()
        .find(|descriptor| descriptor.id == id)
        .cloned()
}
