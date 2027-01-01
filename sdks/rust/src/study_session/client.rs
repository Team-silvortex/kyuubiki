use super::{Phase, SCHEMA, StudySession, check_id, check_start, invalid};
use crate::{ControlPlaneClient, SdkError, SdkResult};
use serde_json::{Value, json};
use std::{
    thread,
    time::{Duration, Instant},
};

const PATH: &str = "/api/v1/study-sessions";
const TIMEOUT: Duration = Duration::from_secs(30);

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
        let nodes = check_start(id, graph, inputs, stop_after)?;
        let body = json!({
            "schema_version": SCHEMA, "session_id": id, "controller": "headless",
            "stop_after": stop_after, "graph": graph, "input_artifacts": inputs
        });
        let reply = self.request_json_bounded("POST", PATH, Some(&body), Some(TIMEOUT))?;
        let s = StudySession::from_reply(reply, id)?;
        s.check_first(&graph["id"], nodes, stop_after)?;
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
        let next = previous.next_segment(stop_after)?;
        let id = &previous.session_id;
        if self.read_study_session(id)? != *previous {
            return Err(invalid("stale receipt; read the current session"));
        }
        let body = json!({
            "schema_version": SCHEMA, "controller": next.controller,
            "expected_revision": previous.revision, "envelope_sha256": previous.envelope_sha256,
            "stop_after": next.stop_after
        });
        let reply = self.request_json_bounded(
            "POST",
            &format!("{PATH}/{id}/advance"),
            Some(&body),
            Some(TIMEOUT),
        )?;
        let snapshot = StudySession::from_reply(reply, id)?;
        snapshot.check_progress(previous, Some(next))?;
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
            s.check_progress(accepted, None)?;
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
        snapshot.check_result(&job)?;
        Ok(job)
    }
}
