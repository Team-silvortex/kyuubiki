//! Author a bounded feedback region without adding cycles to the execution IR.
use crate::workflow_contract_validation::case_limit;
use crate::workflow_contracts::{
    WorkflowGraphDefinition, WorkflowGraphEdge, WorkflowGraphPort, WorkflowNodePortRef,
};
use crate::{SdkError, SdkResult, workflow_edge, workflow_node};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Authoring instructions, not an executable graph or an Agent-side program.
/// `condition.if_true` exits on success; `if_false` exits only at the round limit.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkflowIteration {
    pub seed: WorkflowNodePortRef,
    pub feedback: WorkflowNodePortRef,
    pub condition: String,
    pub max_rounds: u8,
}

impl WorkflowIteration {
    pub fn new(
        seed: (&str, &str),
        feedback: (&str, &str),
        condition: &str,
        max_rounds: u8,
    ) -> Self {
        Self {
            seed: endpoint(seed.0, seed.1),
            feedback: endpoint(feedback.0, feedback.1),
            condition: condition.into(),
            max_rounds,
        }
    }
}

fn invalid(message: impl Into<String>) -> SdkError {
    SdkError::Validation {
        errors: vec![format!("iteration: {}", message.into())],
    }
}

fn endpoint(node: &str, port: &str) -> WorkflowNodePortRef {
    WorkflowNodePortRef {
        node: node.into(),
        port: port.into(),
    }
}

fn renamed(port: &WorkflowGraphPort, id: &str) -> WorkflowGraphPort {
    WorkflowGraphPort {
        id: id.into(),
        ..port.clone()
    }
}

fn compatible(a: &WorkflowGraphPort, b: &WorkflowGraphPort) -> bool {
    a.artifact_type == b.artifact_type
        && a.dataset_value == b.dataset_value
        && a.cardinality.as_deref().unwrap_or("one") == b.cardinality.as_deref().unwrap_or("one")
}

fn round_id(id: &str, round: u8) -> String {
    if round == 1 {
        id.into()
    } else {
        format!("{id}__r{round}")
    }
}

fn wire(
    id: String,
    source: (&str, &str),
    target: (&str, &str),
    port: &WorkflowGraphPort,
) -> WorkflowGraphEdge {
    let mut edge = workflow_edge(
        id,
        source.0,
        source.1,
        target.0,
        target.1,
        &port.artifact_type,
    );
    edge.dataset_value = port.dataset_value.clone();
    edge
}

// Only the selected seed outlet crosses the boundary. This prevents an
// unrelated input or a partial join from reactivating a stopped iteration.
fn region(graph: &WorkflowGraphDefinition, spec: &WorkflowIteration) -> SdkResult<HashSet<String>> {
    let nodes: HashMap<_, _> = graph
        .nodes
        .iter()
        .map(|node| (node.id.as_str(), node))
        .collect();
    let mut incoming: HashMap<&str, Vec<&WorkflowGraphEdge>> = HashMap::new();
    let mut targets = HashSet::new();
    for edge in &graph.edges {
        if !targets.insert((&edge.to.node, &edge.to.port)) {
            return Err(invalid("duplicate incoming port"));
        }
        incoming.entry(&edge.to.node).or_default().push(edge);
    }
    let mut pending = vec![spec.condition.as_str()];
    let mut body = HashSet::new();
    while let Some(id) = pending.pop() {
        if !body.insert(id.to_string()) {
            continue;
        }
        let node = nodes
            .get(id)
            .ok_or_else(|| invalid(format!("missing node {id}")))?;
        if id == spec.seed.node || matches!(node.kind.as_str(), "input" | "output" | "export") {
            return Err(invalid(format!("unexpected boundary at {id}")));
        }
        let edges = incoming
            .get(id)
            .ok_or_else(|| invalid(format!("unconnected node {id}")))?;
        for edge in edges {
            if edge.from.node == spec.seed.node {
                if edge.from.port != spec.seed.port {
                    return Err(invalid("body must use only the selected seed port"));
                }
            } else {
                pending.push(&edge.from.node);
            }
        }
    }
    if !body.contains(&spec.feedback.node) || spec.feedback.node == spec.condition {
        return Err(invalid(
            "feedback must come from inside the condition's input pipeline",
        ));
    }
    let mut exits = HashSet::new();
    for edge in &graph.edges {
        if body.contains(&edge.from.node) && !body.contains(&edge.to.node) {
            if edge.from.node != spec.condition {
                return Err(invalid(format!(
                    "edge {} bypasses the exit condition",
                    edge.id
                )));
            }
            exits.insert(edge.from.port.as_str());
        }
    }
    if exits != HashSet::from(["if_true", "if_false"]) {
        return Err(invalid("wire both success and exhausted exits"));
    }
    Ok(body)
}

fn check_limits(
    graph: &WorkflowGraphDefinition,
    body: &HashSet<String>,
    rounds: u8,
) -> SdkResult<()> {
    let extra = usize::from(rounds - 1);
    let mut total = if extra == 0 { 0 } else { extra + 1 };
    let mut degrees = HashMap::new();
    let mut outgoing: HashMap<&str, Vec<&str>> = HashMap::new();
    for node in &graph.nodes {
        let count = if body.contains(&node.id) {
            extra + 1
        } else {
            1
        };
        total += count * case_limit(node).map_err(invalid)?.unwrap_or(1);
        degrees.insert(node.id.as_str(), 0usize);
    }
    let mut edges = if extra == 0 {
        0
    } else {
        2 * extra + usize::from(rounds)
    };
    for edge in &graph.edges {
        edges += if body.contains(&edge.to.node) {
            extra + 1
        } else {
            1
        };
        *degrees.get_mut(edge.to.node.as_str()).unwrap() += 1;
        outgoing
            .entry(&edge.from.node)
            .or_default()
            .push(&edge.to.node);
    }
    if total > 2048 || edges > 4096 {
        return Err(invalid("expanded graph exceeds 2048 nodes or 4096 edges"));
    }
    let mut ready: Vec<_> = degrees
        .iter()
        .filter_map(|(&id, &n)| (n == 0).then_some(id))
        .collect();
    let mut visited = 0;
    while let Some(id) = ready.pop() {
        visited += 1;
        for &target in outgoing.get(id).into_iter().flatten() {
            let count = degrees.get_mut(target).unwrap();
            *count -= 1;
            if *count == 0 {
                ready.push(target);
            }
        }
    }
    if visited != graph.nodes.len() {
        return Err(invalid("source graph contains a cycle"));
    }
    Ok(())
}

impl WorkflowGraphDefinition {
    /// Compile one wired pipeline to an ordinary, bounded v1 DAG. Each round
    /// has distinct node IDs for task receipts, progress and branch recovery.
    pub fn try_repeat_until(mut self, spec: WorkflowIteration) -> SdkResult<Self> {
        self.validate()?;
        let rounds = spec.max_rounds;
        if !(1..=32).contains(&rounds) {
            return Err(invalid("max_rounds must be in 1..=32"));
        }
        let body = region(&self, &spec)?;
        check_limits(&self, &body, rounds)?;
        let output = |source: &WorkflowNodePortRef| {
            self.nodes
                .iter()
                .find(|n| n.id == source.node)
                .and_then(|node| node.outputs.iter().find(|p| p.id == source.port))
                .cloned()
                .ok_or_else(|| invalid(format!("unknown outlet {}.{}", source.node, source.port)))
        };
        let state = output(&spec.seed)?;
        if !compatible(&state, &output(&spec.feedback)?) {
            return Err(invalid(
                "feedback type, dataset or cardinality differs from seed",
            ));
        }
        let stop = spec.condition.as_str();
        let test = self.nodes.iter().find(|n| n.id == stop).unwrap();
        let yes = output(&endpoint(stop, "if_true"))?;
        let no = output(&endpoint(stop, "if_false"))?;
        if test.kind != "condition"
            || test.inputs.len() != 1
            || test.outputs.len() != 2
            || !compatible(&yes, &no)
            || !compatible(&test.inputs[0], &yes)
        {
            return Err(invalid(
                "exit must be a condition with matching input and branch types",
            ));
        }
        if rounds == 1 {
            return Ok(self);
        }

        let nodes: Vec<_> = self
            .nodes
            .iter()
            .filter(|n| body.contains(&n.id))
            .cloned()
            .collect();
        let edges: Vec<_> = self
            .edges
            .iter()
            .filter(|e| body.contains(&e.to.node))
            .cloned()
            .collect();
        let fetches: Vec<_> = self
            .operator_fetch_plan
            .iter()
            .filter(|entry| body.contains(&entry.node_id))
            .cloned()
            .collect();
        let join = format!("{stop}__accepted");
        // A failed predicate only reaches the external fallback at the limit.
        // Earlier failures are internal signals, never completed decisions.
        for edge in self.edges.iter_mut().filter(|e| e.from.node == stop) {
            edge.from = if edge.from.port == "if_true" {
                endpoint(&join, "merged")
            } else {
                endpoint(&round_id(stop, rounds), "if_false")
            };
        }
        for round in 2..=rounds {
            let gate = format!("{stop}__carry{round}");
            let previous = round_id(stop, round - 1);
            let source = round_id(&spec.feedback.node, round - 1);
            self.nodes.push(
                workflow_node(&gate, "transform")
                    .with_operator_id("transform.pass_when")
                    .with_inputs(vec![renamed(&state, "value"), renamed(&no, "gate")])
                    .with_outputs(vec![renamed(&state, "forwarded")]),
            );
            self.edges.push(wire(
                format!("{gate}.value"),
                (&source, &spec.feedback.port),
                (&gate, "value"),
                &state,
            ));
            self.edges.push(wire(
                format!("{gate}.gate"),
                (&previous, "if_false"),
                (&gate, "gate"),
                &no,
            ));
            for mut node in nodes.iter().cloned() {
                node.id = round_id(&node.id, round);
                self.nodes.push(node);
            }
            for mut entry in fetches.iter().cloned() {
                entry.node_id = round_id(&entry.node_id, round);
                self.operator_fetch_plan.push(entry);
            }
            for mut edge in edges.iter().cloned() {
                edge.id = round_id(&edge.id, round);
                edge.to.node = round_id(&edge.to.node, round);
                if edge.from.node == spec.seed.node {
                    edge.from = endpoint(&gate, "forwarded");
                } else {
                    edge.from.node = round_id(&edge.from.node, round);
                }
                self.edges.push(edge);
            }
        }
        let mut exits = Vec::new();
        for round in 1..=rounds {
            let port = format!("round_{round}");
            exits.push(renamed(&yes, &port));
            self.edges.push(wire(
                format!("{join}.{port}"),
                (&round_id(stop, round), "if_true"),
                (&join, &port),
                &yes,
            ));
        }
        self.nodes.push(
            workflow_node(join, "transform")
                .with_operator_id("transform.first_available")
                .with_inputs(exits)
                .with_outputs(vec![renamed(&yes, "merged")]),
        );
        if self.nodes.iter().any(|node| node.id.len() > 128)
            || self.edges.iter().any(|edge| edge.id.len() > 128)
        {
            return Err(invalid("generated identifiers exceed 128 bytes"));
        }
        self.validate()?;
        Ok(self)
    }
}
