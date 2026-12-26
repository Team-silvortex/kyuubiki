//! Portable workflow regression v1. Run a reviewed suite, never a diagnostic repair.
//! Terminal solver failures block the migration; inconclusive transport errors stop the run.
mod compare;
mod run;
#[cfg(test)]
mod tests;

use crate::{SdkError, SdkResult, WorkflowGraphDefinition as Graph};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashSet};

pub const SUITE: &str = "kyuubiki.workflow-regression-suite/v1";
pub const REPORT: &str = "kyuubiki.workflow-regression-report/v1";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Limit {
    pub artifact: String,
    pub path: String,
    pub absolute: f64,
    pub relative_percent: f64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Case {
    pub name: String,
    pub inputs: Map<String, Value>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct GateProgram {
    pub version: u8,
    pub metrics: Vec<Limit>,
    pub allow_branch_changes: Vec<String>,
    pub cases: Vec<Case>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct WorkflowPair {
    // Submit the original graph, not a reserialization that inserts defaults or drops fields.
    pub before: Value,
    pub after: Value,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RegressionSuite {
    pub schema_version: String,
    pub program: GateProgram,
    pub workflows: Vec<WorkflowPair>,
}

#[derive(Debug, Serialize)]
pub struct RegressionReport {
    pub schema_version: &'static str,
    pub program: GateProgram,
    pub passed: bool,
    pub rows: Vec<RegressionRow>,
}

#[derive(Debug, Serialize)]
pub struct RegressionRow {
    pub index: usize,
    pub workflow_id: String,
    pub name: String,
    pub state: &'static str,
    pub receipts: [Receipt; 2],
    pub checks: Vec<Value>,
}

#[derive(Debug, Serialize)]
pub struct Receipt {
    pub side: &'static str,
    pub id: String,
    pub status: &'static str,
}

fn invalid(reason: &str) -> SdkError {
    SdkError::Validation {
        errors: vec![reason.to_owned()],
    }
}

fn text(s: &str) -> bool {
    !s.is_empty() && s.trim() == s && s.chars().count() <= 256
}

fn valid_input(value: &Value, depth: usize) -> bool {
    depth <= 128
        && match value {
            Value::Null => depth > 0,
            Value::Array(items) => items.iter().all(|v| valid_input(v, depth + 1)),
            Value::Object(items) => items.values().all(|v| valid_input(v, depth + 1)),
            _ => true,
        }
}

impl GateProgram {
    pub fn validate(&self) -> SdkResult<()> {
        if self.version != 1
            || !(1..=32).contains(&self.metrics.len())
            || !(1..=32).contains(&self.cases.len())
            || self.allow_branch_changes.len() > 128
        {
            return Err(invalid("unsupported gate version or collection size"));
        }
        let mut selectors = HashSet::new();
        for (i, m) in self.metrics.iter().enumerate() {
            let pointer =
                m.path.len() > 1 && m.path.starts_with('/') && m.path.matches('/').count() <= 32;
            let escapes = m
                .path
                .split('~')
                .skip(1)
                .all(|part| part.starts_with('0') || part.starts_with('1'));
            if !text(&m.artifact)
                || !text(&m.path)
                || !pointer
                || !escapes
                || !selectors.insert((&m.artifact, &m.path))
                || ![m.absolute, m.relative_percent]
                    .iter()
                    .all(|v| v.is_finite() && *v >= 0.)
            {
                return Err(invalid(&format!("metrics[{i}]")));
            }
        }
        let mut branches = HashSet::new();
        for id in &self.allow_branch_changes {
            if id == "*" || !text(id) || !branches.insert(id) {
                return Err(invalid("allowBranchChanges"));
            }
        }
        let mut names = HashSet::new();
        for (i, c) in self.cases.iter().enumerate() {
            if !text(&c.name)
                || !names.insert(&c.name)
                || !c.inputs.values().all(|v| valid_input(v, 0))
            {
                return Err(invalid(&format!("cases[{i}]")));
            }
        }
        if serde_json::to_vec(self)?.len() > 262144 {
            return Err(invalid("gate size"));
        }
        Ok(())
    }
}

fn parse_graph(raw: &Value) -> SdkResult<Graph> {
    if raw.get("editor_subgraphs").is_some() || raw.get("editor_results").is_some() {
        return Err(invalid("expected an execution graph"));
    }
    let graph: Graph = serde_json::from_value(raw.clone())?;
    graph.validate_for_execution()?;
    Ok(graph)
}

impl RegressionSuite {
    /// Preflight every pair before admitting even the first job.
    pub fn validate(&self) -> SdkResult<()> {
        self.prepare().map(|_| ())
    }

    fn prepare(&self) -> SdkResult<Vec<(Graph, Graph)>> {
        self.program.validate()?;
        if self.schema_version != SUITE
            || self.workflows.is_empty()
            || self.workflows.len() > 128 / self.program.cases.len()
        {
            return Err(invalid("gateSize"));
        }
        let mut contract = None;
        let mut pairs = Vec::new();
        for pair in &self.workflows {
            let left = parse_graph(&pair.before)?;
            let right = parse_graph(&pair.after)?;
            if left.id != right.id {
                return Err(invalid("workflow_id"));
            }
            let mut conditions = HashSet::new();
            for graph in [&left, &right] {
                let mut inputs = BTreeMap::new();
                let mut channels = HashSet::new();
                for node in &graph.nodes {
                    let ports = match node.kind.as_str() {
                        "condition" => {
                            conditions.insert(&node.id);
                            continue;
                        }
                        "input" => {
                            let ports = node
                                .outputs
                                .iter()
                                .map(|p| json!([p.id, p.artifact_type, p.dataset_value]))
                                .collect::<Vec<_>>();
                            inputs.insert(node.id.clone(), ports);
                            continue;
                        }
                        "solve" => &node.outputs,
                        "output" => &node.inputs,
                        _ => continue,
                    };
                    for port in ports {
                        channels.insert(format!("{}.{}", node.id, port.id));
                    }
                }
                if contract.as_ref().is_some_and(|v| v != &inputs)
                    || self.program.cases.iter().any(|c| {
                        c.inputs.len() != inputs.len()
                            || inputs.keys().any(|k| !c.inputs.contains_key(k))
                    })
                {
                    return Err(invalid("gateInputs"));
                }
                contract = Some(inputs);
                if self
                    .program
                    .metrics
                    .iter()
                    .any(|m| !channels.contains(&m.artifact))
                {
                    return Err(invalid("gateChannel"));
                }
            }
            if self
                .program
                .allow_branch_changes
                .iter()
                .any(|id| !conditions.contains(id))
            {
                return Err(invalid("gateBranch"));
            }
            pairs.push((left, right));
        }
        Ok(pairs)
    }
}
