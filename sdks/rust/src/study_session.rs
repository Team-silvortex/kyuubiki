//! Cross-host continuation of one Orchestra graph job. A receipt is data, not
//! authority. A host supplies its own client and never retries an ambiguous POST.
use crate::{SdkError, SdkResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;

mod client;
#[cfg(test)]
mod tests;

pub const SCHEMA: &str = "kyuubiki.study-session/v1";
const MAX_NODES: usize = 2048;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Phase {
    Running,
    Paused,
    Completed,
    Cancelled,
    Failed,
    RecoveryBlocked,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Controller {
    Workbench,
    Headless,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NodeStatus {
    Completed,
    Skipped,
    Failed,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct NodeReceipt {
    pub node_id: String,
    pub status: NodeStatus,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Segment {
    pub controller: Controller,
    /// Number of nodes already drained at acquisition, not an index into graph.nodes.
    pub from: usize,
    /// Minimum resolved count. A parallel batch always drains together.
    pub stop_after: usize,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct StudySession {
    pub schema_version: String,
    pub session_id: String,
    pub workflow_id: String,
    pub project_id: String,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    pub model_version_id: Option<String>,
    pub envelope_sha256: String,
    pub revision: usize,
    pub phase: Phase,
    pub total_nodes: usize,
    pub node_ids: Vec<String>,
    pub receipts: Vec<NodeReceipt>,
    pub segments: Vec<Segment>,
}

fn invalid(reason: &str) -> SdkError {
    SdkError::Validation {
        errors: vec![format!("study session: {reason}")],
    }
}

fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn check_id(id: &str) -> SdkResult<()> {
    if hex(id, 32) {
        Ok(())
    } else {
        Err(invalid("invalid id"))
    }
}

fn graph_id(id: &str, workflow: bool) -> bool {
    (1..=128).contains(&id.len())
        && id.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-') || (workflow && b == b'.')
        })
}

fn check_start<'a>(
    id: &str,
    graph: &'a Value,
    inputs: &Value,
    stop_after: usize,
) -> SdkResult<&'a [Value]> {
    check_id(id)?;
    let nodes = graph["nodes"]
        .as_array()
        .ok_or_else(|| invalid("missing nodes"))?;
    if !(1..=MAX_NODES).contains(&nodes.len())
        || !(1..=nodes.len()).contains(&stop_after)
        || !inputs.is_object()
        || !graph["id"].as_str().is_some_and(|id| graph_id(id, true))
    {
        return Err(invalid("invalid inputs or stop"));
    }
    let mut ids = HashSet::with_capacity(nodes.len());
    if nodes.iter().any(|node| {
        !node["id"]
            .as_str()
            .is_some_and(|id| graph_id(id, false) && ids.insert(id))
    }) {
        return Err(invalid("invalid inputs or stop"));
    }
    Ok(nodes)
}

impl StudySession {
    /// Check consistency, not authenticity. Always reconcile with Orchestra before a write.
    pub fn validate(&self) -> SdkResult<()> {
        check_id(&self.session_id)?;
        let n = self.total_nodes;
        if self.schema_version != SCHEMA
            || !hex(&self.envelope_sha256, 64)
            || !graph_id(&self.workflow_id, true)
            || self.project_id.trim().is_empty()
            || self
                .model_version_id
                .as_ref()
                .is_some_and(|v| v.trim().is_empty())
            || !(1..=MAX_NODES).contains(&n)
            || self.node_ids.len() != n
            || self.receipts.len() > n
            || self.revision != self.segments.len()
            || !(1..=n).contains(&self.revision)
        {
            return Err(invalid("invalid snapshot identity or counters"));
        }
        let mut pending: HashSet<_> = self.node_ids.iter().collect();
        if pending.len() != n
            || self.node_ids.iter().any(|id| !graph_id(id, false))
            || self
                .receipts
                .iter()
                .any(|row| !pending.remove(&row.node_id))
        {
            return Err(invalid("duplicate or unknown node"));
        }
        let mut min = 0;
        for (i, segment) in self.segments.iter().enumerate() {
            if (i == 0 && segment.from != 0)
                || segment.from < min
                || segment.from > self.receipts.len()
                || segment.stop_after <= segment.from
                || segment.stop_after > n
            {
                return Err(invalid("invalid segment boundary"));
            }
            min = segment.stop_after;
        }
        let drained = self.receipts.len();
        let last = self.segments.last().unwrap();
        let valid = match self.phase {
            Phase::Completed => drained == n,
            Phase::Paused => (min..n).contains(&drained),
            Phase::Running => drained == last.from,
            _ => drained == last.from || (min..n).contains(&drained),
        };
        if !valid {
            return Err(invalid("inconsistent phase or receipt count"));
        }
        Ok(())
    }

    fn from_reply(reply: Value, id: &str) -> SdkResult<Self> {
        let snapshot: Self = serde_json::from_value(reply)?;
        snapshot.validate()?;
        if snapshot.session_id != id {
            return Err(invalid("unexpected session"));
        }
        Ok(snapshot)
    }

    fn check_first(&self, workflow: &Value, nodes: &[Value], stop_after: usize) -> SdkResult<()> {
        if self.workflow_id != *workflow
            || self.model_version_id.is_some()
            || self.segments
                != [Segment {
                    controller: Controller::Headless,
                    from: 0,
                    stop_after,
                }]
            || !nodes.iter().map(|n| &n["id"]).eq(self.node_ids.iter())
        {
            return Err(invalid("unexpected first segment or workflow"));
        }
        Ok(())
    }

    fn next_segment(&self, stop_after: usize) -> SdkResult<Segment> {
        self.validate()?;
        if self.phase != Phase::Paused
            || stop_after <= self.receipts.len()
            || stop_after > self.total_nodes
        {
            return Err(invalid("expected a paused session and a later boundary"));
        }
        Ok(Segment {
            controller: Controller::Headless,
            from: self.receipts.len(),
            stop_after,
        })
    }

    fn check_progress(&self, before: &Self, next: Option<Segment>) -> SdkResult<()> {
        if self.session_id != before.session_id
            || self.envelope_sha256 != before.envelope_sha256
            || self.workflow_id != before.workflow_id
            || self.project_id != before.project_id
            || self.model_version_id != before.model_version_id
            || self.node_ids != before.node_ids
            || self.segments.strip_prefix(before.segments.as_slice()) != Some(next.as_slice())
            || !self.receipts.starts_with(&before.receipts)
        {
            return Err(invalid(
                "session changed; read the current receipt before continuing",
            ));
        }
        Ok(())
    }

    fn check_result(&self, job: &Value) -> SdkResult<()> {
        let record = &job["job"];
        let result = &job["result"];
        crate::workflow_job::check_detail(record, "completed")?;
        let model_matches = match (record.get("model_version_id"), &self.model_version_id) {
            (Some(Value::Null), None) => true,
            (Some(Value::String(id)), Some(expected)) => id == expected,
            _ => false,
        };
        if record["job_id"] != self.session_id
            || record["status"] != "completed"
            || record["progress"].as_f64() != Some(1.0)
            || record["project_id"] != self.project_id
            || !model_matches
            || result["workflow_id"] != self.workflow_id
            || result["recovery"]["envelope_sha256"] != self.envelope_sha256
            || result["recovery"]["state"] != "completed"
            || !result["artifacts"].is_object()
            || !self.matches_nodes(result)
        {
            return Err(invalid("published result does not match session"));
        }
        Ok(())
    }

    fn matches_nodes(&self, result: &Value) -> bool {
        let group = |key: &str| result[key].as_array().map(|ids| ids.iter());
        let (Some(rows), Some(mut completed), Some(mut skipped), Some(mut failed)) = (
            result["node_runs"].as_array(),
            group("completed_nodes"),
            group("skipped_nodes"),
            group("failed_nodes"),
        ) else {
            return false;
        };
        if rows.len() != self.total_nodes || rows.len() != self.receipts.len() {
            return false;
        }
        // Each group is the ordered subsequence of runs with that status, not a set.
        for (row, expected) in rows.iter().zip(&self.receipts) {
            let (status, ids) = match expected.status {
                NodeStatus::Completed => ("completed", &mut completed),
                NodeStatus::Skipped => ("skipped", &mut skipped),
                NodeStatus::Failed => ("failed", &mut failed),
            };
            if row["node_id"] != expected.node_id
                || row["status"] != status
                || ids.next().and_then(Value::as_str) != Some(expected.node_id.as_str())
            {
                return false;
            }
        }
        completed.len() == 0 && skipped.len() == 0 && failed.len() == 0
    }
}
