use crate::{
    KyuubikiSession, SdkError, SdkResult, WorkflowOutputManifest, WorkflowProgression,
    WorkflowRuntimeSnapshot, WorkflowValidatedArtifacts, build_workflow_output_manifest,
    normalize_workflow_progression, normalize_workflow_runtime,
    validate_workflow_result_against_graph,
};
use serde_json::Value;
use std::time::Duration;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum FailureClass {
    Timeout,
    Transport,
    Auth,
    NotFound,
    Server,
    Http,
    Rpc,
    Failed,
    Cancelled,
    Pending,
    Completed,
    Unknown,
}

pub struct RetryPolicy {
    pub max_attempts: usize,
    pub retry_on: Vec<FailureClass>,
    pub backoff: Duration,
    pub backoff_multiplier: f32,
}

pub struct StudyRunOutcome {
    pub submitted: Value,
    pub terminal: Value,
    pub history: Vec<Value>,
    pub result: Option<Value>,
    pub workflow_runtime: Option<WorkflowRuntimeSnapshot>,
    pub workflow_progression: Option<WorkflowProgression>,
    pub output_manifest: Option<WorkflowOutputManifest>,
    pub validated_outputs: Option<WorkflowValidatedArtifacts>,
}

pub struct RetriedStudyRunOutcome {
    pub outcome: StudyRunOutcome,
    pub attempt_count: usize,
    pub attempts: Vec<(usize, FailureClass, String)>,
}

pub struct KyuubikiAgentClient {
    pub session: KyuubikiSession,
}

impl KyuubikiAgentClient {
    pub fn new(session: KyuubikiSession) -> Self {
        Self { session }
    }

    pub fn run_study(
        &self,
        solve_kind: &str,
        payload: &Value,
        poll_interval: Duration,
        timeout: Duration,
        include_result: bool,
    ) -> SdkResult<StudyRunOutcome> {
        let submitted = self.session.submit_job(solve_kind, payload)?;
        let job_id = submitted
            .get("job")
            .and_then(|job| job.get("job_id"))
            .and_then(Value::as_str)
            .ok_or_else(|| SdkError::Transport("submit response did not include job_id".into()))?
            .to_string();
        let waited = self.session.wait_for_job(&job_id, poll_interval, timeout)?;
        self.build_run_outcome(submitted, &job_id, waited, include_result, None)
    }

    pub fn run_workflow_catalog(
        &self,
        workflow_id: &str,
        input_artifacts: &Value,
        workflow_graph: Option<&Value>,
        poll_interval: Duration,
        timeout: Duration,
        include_result: bool,
    ) -> SdkResult<StudyRunOutcome> {
        let fetched_graph = if workflow_graph.is_none() {
            self.fetch_workflow_catalog_graph(workflow_id)?
        } else {
            None
        };
        let resolved_graph = workflow_graph.or(fetched_graph.as_ref());
        let submitted = self
            .session
            .submit_workflow_catalog_job(workflow_id, input_artifacts)?;
        let job_id = submitted
            .get("job")
            .and_then(|job| job.get("job_id"))
            .and_then(Value::as_str)
            .ok_or_else(|| SdkError::Transport("submit response did not include job_id".into()))?
            .to_string();
        let waited = self.session.wait_for_job(&job_id, poll_interval, timeout)?;
        self.build_run_outcome(submitted, &job_id, waited, include_result, resolved_graph)
    }

    pub fn run_workflow_graph(
        &self,
        graph: &Value,
        input_artifacts: &Value,
        poll_interval: Duration,
        timeout: Duration,
        include_result: bool,
    ) -> SdkResult<StudyRunOutcome> {
        let submitted = self
            .session
            .submit_workflow_graph_job(graph, input_artifacts)?;
        let job_id = submitted
            .get("job")
            .and_then(|job| job.get("job_id"))
            .and_then(Value::as_str)
            .ok_or_else(|| SdkError::Transport("submit response did not include job_id".into()))?
            .to_string();
        let waited = self.session.wait_for_job(&job_id, poll_interval, timeout)?;
        self.build_run_outcome(submitted, &job_id, waited, include_result, Some(graph))
    }

    fn build_run_outcome(
        &self,
        submitted: Value,
        job_id: &str,
        waited: crate::session::JobWaitOutcome,
        include_result: bool,
        workflow_graph: Option<&Value>,
    ) -> SdkResult<StudyRunOutcome> {
        let result = self.read_completed_result(job_id, &waited.terminal, include_result)?;
        Self::assemble_outcome(submitted, waited, result, workflow_graph)
    }

    fn read_completed_result(
        &self,
        job_id: &str,
        terminal: &Value,
        include_result: bool,
    ) -> SdkResult<Option<Value>> {
        if include_result && terminal["job"]["status"] == "completed" {
            let plane = self.session.control_plane.as_ref().ok_or_else(|| {
                SdkError::Transport("control plane client is not configured".into())
            })?;
            plane.fetch_result(job_id).map(Some)
        } else {
            Ok(None)
        }
    }

    pub(crate) fn assemble_outcome(
        submitted: Value,
        waited: crate::session::JobWaitOutcome,
        result: Option<Value>,
        workflow_graph: Option<&Value>,
    ) -> SdkResult<StudyRunOutcome> {
        let workflow_runtime = match result.as_ref() {
            Some(result) => Some(normalize_workflow_runtime(result)?),
            None => None,
        };
        let workflow_progression = Some(normalize_workflow_progression(
            &waited.history,
            result.as_ref(),
        )?);
        let (output_manifest, validated_outputs) = match (workflow_graph, result.as_ref()) {
            (Some(graph), Some(result)) => {
                let graph = serde_json::from_value(graph.clone())?;
                let manifest = build_workflow_output_manifest(&graph)?;
                let validated = validate_workflow_result_against_graph(&graph, result)?;
                (Some(manifest), Some(validated))
            }
            _ => (None, None),
        };

        Ok(StudyRunOutcome {
            submitted,
            terminal: waited.terminal,
            history: waited.history,
            result,
            workflow_runtime,
            workflow_progression,
            output_manifest,
            validated_outputs,
        })
    }

    pub fn fetch_job_bundle(
        &self,
        job_id: &str,
        include_result: bool,
    ) -> SdkResult<(Value, Option<Value>)> {
        let control_plane =
            self.session.control_plane.as_ref().ok_or_else(|| {
                SdkError::Transport("control plane client is not configured".into())
            })?;
        let job = control_plane.fetch_job(job_id)?;
        let result = if include_result {
            match control_plane.fetch_result(job_id) {
                Ok(result) => Some(result),
                Err(SdkError::HttpStatus {
                    status_code: 404, ..
                }) if job["job"]["status"] != "completed" => None,
                Err(error) => return Err(error),
            }
        } else {
            None
        };
        Ok((job, result))
    }

    pub fn browse_result_chunks(
        &self,
        job_id: &str,
        kind: &str,
        offset: usize,
        limit: usize,
    ) -> SdkResult<Value> {
        let control_plane =
            self.session.control_plane.as_ref().ok_or_else(|| {
                SdkError::Transport("control plane client is not configured".into())
            })?;
        control_plane.fetch_result_chunk(job_id, kind, Some(offset), Some(limit))
    }

    pub fn iter_result_chunks<'a>(
        &'a self,
        job_id: impl Into<String>,
        kind: impl Into<String>,
        page_size: usize,
        start_offset: usize,
        max_pages: Option<usize>,
    ) -> ResultChunkIter<'a> {
        ResultChunkIter {
            client: self,
            job_id: job_id.into(),
            kind: kind.into(),
            offset: start_offset,
            limit: page_size,
            max_pages,
            total: None,
            pages: 0,
            done: false,
        }
    }

    /// Submit once. The status and result reads share one retry budget.
    pub fn run_study_with_retry(
        &self,
        solve_kind: &str,
        payload: &Value,
        poll_interval: Duration,
        timeout: Duration,
        include_result: bool,
        policy: &RetryPolicy,
    ) -> SdkResult<RetriedStudyRunOutcome> {
        if policy.max_attempts == 0 {
            return Err(SdkError::Validation {
                errors: vec!["max_attempts must be positive".to_owned()],
            });
        }
        let submitted = self.session.submit_job(solve_kind, payload)?;
        let id = submitted["job"]["job_id"]
            .as_str()
            .ok_or_else(|| SdkError::Validation {
                errors: vec!["missing job receipt".to_owned()],
            })?;
        let mut attempts = Vec::new();
        let mut backoff = policy.backoff;
        let waited = Self::retry_read(policy, &mut attempts, &mut backoff, || {
            self.session.wait_for_job(id, poll_interval, timeout)
        })?;
        let result = Self::retry_read(policy, &mut attempts, &mut backoff, || {
            self.read_completed_result(id, &waited.terminal, include_result)
        })?;
        Ok(RetriedStudyRunOutcome {
            outcome: Self::assemble_outcome(submitted, waited, result, None)?,
            attempt_count: attempts.len() + 1,
            attempts,
        })
    }

    fn retry_read<T>(
        policy: &RetryPolicy,
        attempts: &mut Vec<(usize, FailureClass, String)>,
        backoff: &mut Duration,
        mut read: impl FnMut() -> SdkResult<T>,
    ) -> SdkResult<T> {
        loop {
            let error = match read() {
                Ok(value) => return Ok(value),
                Err(error) => error,
            };
            let class = Self::classify_error(&error);
            let attempt = attempts.len() + 1;
            if matches!(error, SdkError::Validation { .. })
                || attempt >= policy.max_attempts
                || !policy.retry_on.contains(&class)
            {
                return Err(error);
            }
            attempts.push((attempt, class, error.to_string()));
            std::thread::sleep(*backoff);
            if attempt + 1 < policy.max_attempts {
                *backoff =
                    Duration::try_from_secs_f32(backoff.as_secs_f32() * policy.backoff_multiplier)
                        .map_err(|_| SdkError::Validation {
                            errors: vec!["invalid retry backoff".to_owned()],
                        })?;
            }
        }
    }

    pub fn classify_error(error: &SdkError) -> FailureClass {
        match error {
            SdkError::Timeout(_) => FailureClass::Timeout,
            SdkError::Transport(_) | SdkError::Io(_) => FailureClass::Transport,
            SdkError::Rpc { .. } | SdkError::DurableAdmissionRejected { .. } => FailureClass::Rpc,
            SdkError::HttpStatus {
                status_code: 401 | 403,
                ..
            } => FailureClass::Auth,
            SdkError::HttpStatus {
                status_code: 404, ..
            } => FailureClass::NotFound,
            SdkError::HttpStatus { status_code, .. } if *status_code >= 500 => FailureClass::Server,
            SdkError::HttpStatus { .. } => FailureClass::Http,
            _ => FailureClass::Unknown,
        }
    }

    pub fn classify_terminal(terminal: &Value) -> FailureClass {
        match terminal
            .get("job")
            .and_then(|job| job.get("status"))
            .and_then(Value::as_str)
        {
            Some("completed") => FailureClass::Completed,
            Some("failed") => FailureClass::Failed,
            Some("cancelled") => FailureClass::Cancelled,
            Some(_) => FailureClass::Pending,
            None => FailureClass::Unknown,
        }
    }

    fn fetch_workflow_catalog_graph(&self, workflow_id: &str) -> SdkResult<Option<Value>> {
        let control_plane = match self.session.control_plane.as_ref() {
            Some(client) => client,
            None => return Ok(None),
        };
        let descriptor = control_plane.fetch_workflow_catalog_workflow(workflow_id)?;
        Ok(descriptor
            .get("workflow")
            .and_then(|workflow| workflow.get("graph"))
            .cloned())
    }
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_attempts: 3,
            retry_on: vec![FailureClass::Timeout, FailureClass::Transport],
            backoff: Duration::from_secs(1),
            backoff_multiplier: 2.0,
        }
    }
}

pub struct ResultChunkIter<'a> {
    client: &'a KyuubikiAgentClient,
    job_id: String,
    kind: String,
    offset: usize,
    limit: usize,
    max_pages: Option<usize>,
    total: Option<usize>,
    pages: usize,
    done: bool,
}

impl<'a> Iterator for ResultChunkIter<'a> {
    type Item = SdkResult<Value>;

    fn next(&mut self) -> Option<Self::Item> {
        if self.done {
            return None;
        }

        if let Some(max_pages) = self.max_pages {
            if self.pages >= max_pages {
                self.done = true;
                return None;
            }
        }

        let page =
            self.client
                .browse_result_chunks(&self.job_id, &self.kind, self.offset, self.limit);

        match page {
            Ok(payload) => {
                // The transport checked these counters and the requested offset.
                let total = payload["total"].as_u64().unwrap_or(0) as usize;
                let returned = payload["returned"].as_u64().unwrap_or(0) as usize;
                if self.total.is_some_and(|previous| previous != total) {
                    self.done = true;
                    return Some(Err(SdkError::Validation {
                        errors: vec!["result total changed during scan".into()],
                    }));
                }
                self.total = Some(total);
                self.pages += 1;
                if returned == 0 || self.offset + returned >= total {
                    self.done = true;
                } else {
                    self.offset += returned;
                }
                Some(Ok(payload))
            }
            Err(error) => {
                self.done = true;
                Some(Err(error))
            }
        }
    }
}
