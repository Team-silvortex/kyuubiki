//! Prospective physical inputs for one pass over the selected workflow graph.
//! No library loading, live price lookup, billing or changes to solver inputs.
use crate::{
    PhysicalResources, ResourceBasis, SdkError, SdkResult, WorkflowGraphDefinition,
    WorkflowGraphNode,
};
pub use kyuubiki_resource_contract::valid_resource_code;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Read only the planning projection of a selected kyuubiki-operator.json.
/// This does not validate a package for installation or execution.
#[derive(Debug, Deserialize)]
pub struct OperatorResourceManifest {
    schema_version: String,
    package_id: String,
    package_version: String,
    operators: Vec<OperatorDefaults>,
}

#[derive(Debug, Deserialize)]
struct OperatorDefaults {
    operator_id: String,
    #[serde(default, deserialize_with = "PhysicalResources::deserialize_present")]
    physical_resources: Option<PhysicalResources>,
}

#[derive(Debug, Serialize)]
pub struct ResourceUse {
    pub node_id: String,
    pub quantity: u32,
    /// Only set for quantities taken from the operator's defaults.
    pub package_id: Option<String>,
    pub package_version: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Requirement {
    pub resource_id: String,
    pub unit: String,
    pub basis: ResourceBasis,
    pub quantity: u64,
    pub uses: Vec<ResourceUse>,
}

#[derive(Debug, Serialize)]
pub struct ResourcePlan {
    pub graph_id: String,
    pub graph_version: Option<String>,
    items: Vec<Requirement>,
    undeclared_nodes: Vec<String>,
}

fn invalid(message: impl Into<String>) -> SdkError {
    SdkError::Validation {
        errors: vec![message.into()],
    }
}

impl WorkflowGraphDefinition {
    /// Count each node once. Supply only the selected versions, not a whole store.
    pub fn physical_resource_plan(
        &self,
        packages: &[OperatorResourceManifest],
    ) -> SdkResult<ResourcePlan> {
        self.validate()?;
        ResourcePlan::collect(&self.id, Some(&self.version), &self.nodes, packages)
    }
}

impl ResourcePlan {
    /// Read planning metadata only. Workbench packages may omit execution-only
    /// graph fields such as entry_nodes; this is not an execution preflight.
    pub fn from_workflow_package(
        bytes: &[u8],
        packages: &[OperatorResourceManifest],
    ) -> SdkResult<Self> {
        #[derive(Deserialize)]
        struct Package {
            format: String,
            version: u32,
            workflow: Workflow,
        }
        #[derive(Deserialize)]
        struct Workflow {
            id: String,
            graph: Graph,
        }
        #[derive(Deserialize)]
        struct Graph {
            schema_version: String,
            id: String,
            version: Option<String>,
            nodes: Vec<WorkflowGraphNode>,
        }

        let package: Package = serde_json::from_slice(bytes)?;
        let graph = package.workflow.graph;
        if package.format != "kyuubiki.workflow-package"
            || package.version != 1
            || !matches!(
                graph.schema_version.as_str(),
                "kyuubiki.workflow-graph/v1" | "kyuubiki.workflow/v1"
            )
            || graph.id.trim().is_empty()
            || graph.id != package.workflow.id
            || graph.nodes.is_empty()
        {
            return Err(invalid("invalid workflow package or graph identity"));
        }
        let mut ids = BTreeSet::new();
        for node in &graph.nodes {
            if node.id.trim().is_empty()
                || !ids.insert(&node.id)
                || node.kind.trim().is_empty()
                || node
                    .operator_id
                    .as_ref()
                    .is_some_and(|id| id.trim().is_empty())
            {
                return Err(invalid("invalid or duplicate workflow node identity"));
            }
        }
        Self::collect(&graph.id, graph.version.as_deref(), &graph.nodes, packages)
    }

    fn collect(
        graph_id: &str,
        graph_version: Option<&str>,
        nodes: &[WorkflowGraphNode],
        packages: &[OperatorResourceManifest],
    ) -> SdkResult<Self> {
        let mut defaults = BTreeMap::new();
        for pkg in packages {
            if pkg.schema_version != "kyuubiki.operator-package/v1"
                || pkg.package_id.trim().is_empty()
                || pkg.package_version.trim().is_empty()
                || pkg.operators.is_empty()
            {
                return Err(invalid("expected a versioned operator package manifest"));
            }
            for entry in &pkg.operators {
                let id = entry.operator_id.as_str();
                if id.trim().is_empty() || defaults.insert(id, (pkg, entry)).is_some() {
                    return Err(invalid(format!("empty or ambiguous operator id: {id}")));
                }
            }
        }
        let mut requirements = BTreeMap::<&str, Requirement>::new();
        let mut undeclared_nodes = Vec::new();
        for node in nodes {
            let selected = node.operator_id.as_deref().and_then(|id| defaults.get(id));
            let base = selected.and_then(|(_, entry)| entry.physical_resources.as_ref());
            let local = node.physical_resources.as_ref();
            // Local quantities may be partial overrides. Never silently drop defaults
            // just because the selected package was not supplied for estimation.
            let unresolved = node.operator_id.is_some() && selected.is_none();
            let no_declaration = base.is_none() && local.is_none();
            if unresolved
                || (no_declaration
                    && (selected.is_some() || !matches!(node.kind.as_str(), "input" | "output")))
            {
                undeclared_nodes.push(node.id.clone());
            }
            // A node can refine a quantity or add a resource, never erase other defaults.
            let mut uses = BTreeMap::new();
            if let Some(resources) = base {
                for item in resources.items() {
                    uses.insert(
                        item.resource_id.as_str(),
                        (item, selected.map(|(pkg, _)| *pkg)),
                    );
                }
            }
            if let Some(resources) = local {
                for item in resources.items() {
                    if let Some((previous, _)) = uses.insert(&item.resource_id, (item, None))
                        && (previous.unit != item.unit || previous.basis != item.basis)
                    {
                        return Err(invalid(format!(
                            "{}: conflicting resource unit or basis",
                            item.resource_id
                        )));
                    }
                }
            }
            for (id, (item, source)) in uses {
                let row = requirements.entry(id).or_insert_with(|| Requirement {
                    resource_id: id.into(),
                    unit: item.unit.clone(),
                    basis: item.basis,
                    quantity: 0,
                    uses: Vec::new(),
                });
                if row.unit != item.unit || row.basis != item.basis {
                    return Err(invalid(format!("{id}: conflicting resource unit or basis")));
                }
                let count = u64::from(item.quantity);
                row.quantity = match item.basis {
                    ResourceBasis::PerUse => row
                        .quantity
                        .checked_add(count)
                        .ok_or_else(|| invalid(format!("{id}: quantity overflow")))?,
                    ResourceBasis::PerWorkflow if row.quantity == 0 || row.quantity == count => {
                        count
                    }
                    ResourceBasis::PerWorkflow => {
                        return Err(invalid(format!("{id}: inconsistent shared quantity")));
                    }
                };
                row.uses.push(ResourceUse {
                    node_id: node.id.clone(),
                    quantity: item.quantity,
                    package_id: source.map(|p| p.package_id.clone()),
                    package_version: source.map(|p| p.package_version.clone()),
                });
            }
        }
        Ok(ResourcePlan {
            graph_id: graph_id.into(),
            graph_version: graph_version.map(str::to_owned),
            items: requirements.into_values().collect(),
            undeclared_nodes,
        })
    }
}

impl ResourcePlan {
    pub fn requirements(&self) -> &[Requirement] {
        &self.items
    }

    pub fn undeclared_nodes(&self) -> &[String] {
        &self.undeclared_nodes
    }
}
