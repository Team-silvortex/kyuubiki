//! Cross-host continuation of one Orchestra graph job. A receipt is data, not
//! authority. A host supplies its own client and never retries an ambiguous POST.
use crate::{ControlPlaneClient, SdkError, SdkResult};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    thread,
    time::{Duration, Instant},
};

pub const SCHEMA: &str = "kyuubiki.study-session/v1";
const PATH: &str = "/api/v1/study-sessions";
const TIMEOUT: Duration = Duration::from_secs(30);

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
            || !(1..=2048).contains(&n)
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

    fn matches(&self, before: &Self, segments: &[Segment]) -> SdkResult<()> {
        if self.envelope_sha256 != before.envelope_sha256
            || self.workflow_id != before.workflow_id
            || self.project_id != before.project_id
            || self.model_version_id != before.model_version_id
            || self.node_ids != before.node_ids
            || self.segments != segments
            || !self.receipts.starts_with(&before.receipts)
        {
            return Err(invalid(
                "session changed; read the current receipt before continuing",
            ));
        }
        Ok(())
    }
}

impl ControlPlaneClient {
    /// Supply a fresh 128-bit lowercase hex id and persist it before calling.
    /// On a lost response, read that id. Never submit the same work under a new id.
    pub fn start_study_session(
        &self,
        id: &str,
        graph: &Value,
        inputs: &Value,
        stop_after: usize,
    ) -> SdkResult<StudySession> {
        check_id(id)?;
        let nodes = graph["nodes"]
            .as_array()
            .ok_or_else(|| invalid("missing nodes"))?;
        let mut ids = HashSet::new();
        if !(1..=2048).contains(&nodes.len())
            || !(1..=nodes.len()).contains(&stop_after)
            || !inputs.is_object()
            || !graph["id"].as_str().is_some_and(|id| graph_id(id, true))
            || nodes.iter().any(|node| {
                !node["id"]
                    .as_str()
                    .is_some_and(|id| graph_id(id, false) && ids.insert(id))
            })
        {
            return Err(invalid("invalid inputs or stop"));
        }
        let body = json!({"schema_version":SCHEMA, "session_id":id, "controller":"headless",
                          "stop_after":stop_after, "graph":graph, "input_artifacts":inputs});
        let reply = self.request_json_bounded("POST", PATH, Some(&body), Some(TIMEOUT))?;
        let s = StudySession::from_reply(reply, id)?;
        if s.workflow_id != graph["id"]
            || s.model_version_id.is_some()
            || s.segments
                != [Segment {
                    controller: Controller::Headless,
                    from: 0,
                    stop_after,
                }]
            || !nodes.iter().map(|n| &n["id"]).eq(s.node_ids.iter())
        {
            return Err(invalid("unexpected first segment or workflow"));
        }
        Ok(s)
    }

    /// Read only. This never takes control or launches a runner.
    pub fn read_study_session(&self, id: &str) -> SdkResult<StudySession> {
        self.read_boundary(id, TIMEOUT)
    }

    fn read_boundary(&self, id: &str, timeout: Duration) -> SdkResult<StudySession> {
        check_id(id)?;
        let reply =
            self.request_json_bounded("GET", &format!("{PATH}/{id}"), None, Some(timeout))?;
        StudySession::from_reply(reply, id)
    }

    /// Advance exactly the reviewed pause. A stale or edited receipt never authorizes a POST.
    pub fn advance_study_session(
        &self,
        previous: &StudySession,
        stop_after: usize,
    ) -> SdkResult<StudySession> {
        previous.validate()?;
        if previous.phase != Phase::Paused
            || stop_after <= previous.receipts.len()
            || stop_after > previous.total_nodes
        {
            return Err(invalid("expected a paused session and a later boundary"));
        }
        let id = &previous.session_id;
        if self.read_study_session(id)? != *previous {
            return Err(invalid("stale receipt; read the current session"));
        }
        let body = json!({"schema_version":SCHEMA,"controller":"headless",
            "expected_revision":previous.revision, "envelope_sha256":previous.envelope_sha256, "stop_after":stop_after});
        let reply = self.request_json_bounded(
            "POST",
            &format!("{PATH}/{id}/advance"),
            Some(&body),
            Some(TIMEOUT),
        )?;
        let snapshot = StudySession::from_reply(reply, id)?;
        let mut segments = previous.segments.clone();
        segments.push(Segment {
            controller: Controller::Headless,
            from: previous.receipts.len(),
            stop_after,
        });
        snapshot.matches(previous, &segments)?;
        Ok(snapshot)
    }

    /// Only poll the segment that was accepted. Do not silently follow another host's decisions.
    pub fn wait_study_session(
        &self,
        accepted: &StudySession,
        timeout: Duration,
    ) -> SdkResult<StudySession> {
        accepted.validate()?;
        let start = Instant::now();
        let remaining = || {
            timeout
                .checked_sub(start.elapsed())
                .filter(|d| !d.is_zero())
                .ok_or_else(|| {
                    SdkError::Timeout("study session still pending; read before continuing".into())
                })
        };
        loop {
            let s = self.read_boundary(&accepted.session_id, remaining()?)?;
            s.matches(accepted, &accepted.segments)?;
            remaining()?;
            if s.phase != Phase::Running {
                return Ok(s);
            }
            thread::sleep(Duration::from_millis(80).min(remaining()?));
        }
    }

    /// Read the actual published workflow, not an artifact embedded in a transfer file.
    /// Inspect failed/skipped nodes as well as numerical results before accepting a study.
    pub fn read_study_session_result(&self, snapshot: &StudySession) -> SdkResult<Value> {
        snapshot.validate()?;
        if snapshot.phase != Phase::Completed
            || self.read_study_session(&snapshot.session_id)? != *snapshot
        {
            return Err(invalid("a matching completed session is required"));
        }
        let job = self.fetch_job_bounded(&snapshot.session_id, Some(TIMEOUT))?;
        let record = &job["job"];
        let result = &job["result"];
        crate::workflow_job::check_detail(record, "completed")?;
        let matches = result["node_runs"].as_array().is_some_and(|rows| {
            rows.len() == snapshot.total_nodes
                && rows.iter().zip(&snapshot.receipts).all(|(r, expected)| {
                    r["node_id"] == expected.node_id && r["status"] == json!(expected.status)
                })
        });
        let groups = [
            (NodeStatus::Completed, "completed_nodes"),
            (NodeStatus::Skipped, "skipped_nodes"),
            (NodeStatus::Failed, "failed_nodes"),
        ];
        let grouped = groups.into_iter().all(|(status, key)| {
            result[key].as_array().is_some_and(|ids| {
                ids.iter().map(Value::as_str).eq(snapshot
                    .receipts
                    .iter()
                    .filter(|r| r.status == status)
                    .map(|r| Some(r.node_id.as_str())))
            })
        });
        if record["status"] != "completed"
            || record["progress"].as_f64() != Some(1.0)
            || record["project_id"] != snapshot.project_id
            || record.get("model_version_id") != Some(&json!(snapshot.model_version_id))
            || result["workflow_id"] != snapshot.workflow_id
            || result["recovery"]["envelope_sha256"] != snapshot.envelope_sha256
            || result["recovery"]["state"] != "completed"
            || !matches
            || !grouped
            || !result["artifacts"].is_object()
        {
            return Err(invalid("published result does not match session"));
        }
        Ok(job)
    }
}
