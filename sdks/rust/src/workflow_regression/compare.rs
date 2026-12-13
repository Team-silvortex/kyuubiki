use super::{GateProgram, Graph, Limit};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

#[derive(Default)]
struct Samples {
    visits: usize,
    count: usize,
    worst: Option<(f64, Value)>,
}

impl Samples {
    fn walk(
        &mut self,
        limit: &Limit,
        a: &Value,
        b: &Value,
        tokens: &[&str],
        path: &str,
    ) -> Option<()> {
        self.visits += 1;
        if self.visits > 2_000_000 {
            return None;
        }
        let Some((token, tail)) = tokens.split_first() else {
            let (x, y) = (a.as_f64()?, b.as_f64()?);
            let delta = (y - x).abs();
            let allowed = limit.absolute + x.abs() * (limit.relative_percent / 100.);
            if !delta.is_finite() || !allowed.is_finite() {
                return None;
            }
            self.count += 1;
            let margin = delta - allowed;
            if self.worst.as_ref().is_none_or(|(old, _)| margin > *old) {
                self.worst = Some((
                    margin,
                    json!({
                        "kind":"metric","path":path,"before":x,"after":y,"difference":delta,
                        "allowed":allowed,"pass":margin<=0.
                    }),
                ));
            }
            return Some(());
        };
        let key = token.replace("~1", "/").replace("~0", "~");
        match (a, b) {
            (Value::Array(x), Value::Array(y)) if x.len() == y.len() && !x.is_empty() => {
                if key == "*" {
                    for (i, (l, r)) in x.iter().zip(y).enumerate() {
                        self.walk(limit, l, r, tail, &format!("{path}/{i}"))?;
                    }
                    Some(())
                } else {
                    let i = key.parse::<usize>().ok()?;
                    if key != i.to_string() {
                        return None;
                    }
                    self.walk(limit, x.get(i)?, y.get(i)?, tail, &format!("{path}/{i}"))
                }
            }
            (Value::Object(x), Value::Object(y)) => self.walk(
                limit,
                x.get(&key)?,
                y.get(&key)?,
                tail,
                &format!("{path}/{token}"),
            ),
            _ => None,
        }
    }
}

fn failed(kind: &str, field: &str) -> Value {
    json!({"kind":kind,"field":field,"pass":false})
}

fn measure(m: &Limit, a: &Value, b: &Value) -> Value {
    let mut samples = Samples::default();
    let tokens = m.path[1..].split('/').collect::<Vec<_>>();
    let field = format!("{}{}", m.artifact, m.path);
    if samples.walk(m, a, b, &tokens, "").is_some()
        && let Some((_, mut check)) = samples.worst
    {
        check["field"] = json!(field);
        check["count"] = json!(samples.count);
        return check;
    }
    failed("missing", &field)
}

#[derive(Default)]
struct Inspection {
    artifacts: HashMap<String, Value>,
    branches: HashMap<String, String>,
    order: Vec<String>,
}

fn matches_output(ports: &[crate::WorkflowGraphPort], decision: &Value) -> bool {
    let Some(predicate) = decision["predicate_result"].as_bool() else {
        return false;
    };
    let ids = if predicate {
        ["true", "if_true"]
    } else {
        ["false", "if_false"]
    };
    ports
        .iter()
        .find(|p| ids.contains(&p.id.as_str()))
        .or_else(|| ports.get(usize::from(!predicate)))
        .or_else(|| ports.first())
        .is_some_and(|p| decision["chosen_output"] == p.id)
}

fn inspect(graph: &Graph, result: &Value, checks: &mut Vec<Value>) -> Inspection {
    let mut out = Inspection::default();
    let names = |key: &str| {
        result[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect::<HashSet<_>>()
    };
    let completed = names("completed_nodes");
    let skipped = names("skipped_nodes");
    if completed.len() != result["completed_nodes"].as_array().map_or(0, Vec::len)
        || skipped.len() != result["skipped_nodes"].as_array().map_or(0, Vec::len)
        || !completed.is_disjoint(&skipped)
    {
        checks.push(failed("contract", "node_status"));
    }
    let mut decisions = HashMap::new();
    let mut order = vec![];
    for d in result["branch_decisions"].as_array().into_iter().flatten() {
        let id = d["node_id"].as_str().unwrap_or("");
        if decisions.insert(id, d).is_some() {
            checks.push(failed("decision", id));
        } else {
            order.push(id);
        }
    }
    for node in &graph.nodes {
        let id = node.id.as_str();
        let done = completed.contains(id);
        let skip = skipped.contains(id);
        let ports = match node.kind.as_str() {
            "condition" => {
                let label = match (done, skip, decisions.remove(id)) {
                    (true, false, Some(d)) if matches_output(&node.outputs, d) => {
                        format!(
                            "{} ({})",
                            d["chosen_output"].as_str().unwrap(),
                            d["predicate_result"]
                        )
                    }
                    (false, true, None) => "—".to_owned(),
                    _ => {
                        checks.push(failed("decision", id));
                        continue;
                    }
                };
                out.branches.insert(node.id.clone(), label);
                out.order.push(node.id.clone());
                continue;
            }
            "solve" => &node.outputs,
            "output" => &node.inputs,
            _ => continue,
        };
        for port in ports {
            let key = format!("{id}.{}", port.id);
            let contract = if done && !skip && !out.artifacts.contains_key(&key) {
                json!([
                    id,
                    node.kind,
                    node.operator_id,
                    port.id,
                    port.artifact_type,
                    port.dataset_value
                ])
            } else {
                Value::Null
            };
            out.artifacts.insert(key, contract);
        }
    }
    for id in order {
        if decisions.contains_key(id) {
            checks.push(failed("decision", id));
        }
    }
    out
}

pub(super) fn evaluate(
    program: &GateProgram,
    left: &Graph,
    right: &Graph,
    a: &Value,
    b: &Value,
) -> Vec<Value> {
    let valid_id = |id: &Value| id.as_str().is_some_and(|id| !id.is_empty());
    for result in [a, b] {
        for list in [&result["completed_nodes"], &result["skipped_nodes"]] {
            if !list.is_null() && !list.as_array().is_some_and(|xs| xs.iter().all(valid_id)) {
                return vec![failed("contract", "node_status")];
            }
        }
        let decisions = &result["branch_decisions"];
        if !decisions.is_null()
            && !decisions
                .as_array()
                .is_some_and(|ds| ds.iter().all(|d| valid_id(&d["node_id"])))
        {
            return vec![failed("contract", "branch_decisions")];
        }
    }
    let mut checks = vec![];
    let from = inspect(left, a, &mut checks);
    let to = inspect(right, b, &mut checks);
    for m in &program.metrics {
        let key = &m.artifact;
        if from.artifacts.get(key).is_none_or(Value::is_null)
            || from.artifacts.get(key) != to.artifacts.get(key)
        {
            checks.push(failed("contract", key));
        } else {
            checks.push(measure(m, &a["artifacts"][key], &b["artifacts"][key]));
        }
    }
    for id in from.order.iter().chain(
        to.order
            .iter()
            .filter(|id| !from.branches.contains_key(*id)),
    ) {
        let x = from.branches.get(id);
        let y = to.branches.get(id);
        if x != y {
            let mut check = json!({"kind":"branch","field":id,"pass":program.allow_branch_changes.contains(id)});
            if let Some(v) = x {
                check["before"] = json!(v);
            }
            if let Some(v) = y {
                check["after"] = json!(v);
            }
            checks.push(check);
        }
    }
    checks
}
