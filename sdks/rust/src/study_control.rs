//! In-process, caller-owned FEM control. No VM, UI thread, background retry or event bus.
use crate::{
    JobRequest, JobWaitOutcome, KyuubikiAgentClient, KyuubikiSession, SdkError, SdkResult,
    StudyRunOutcome, workflow_job::valid_job_id,
};
use serde_json::Value;
use std::{ops::ControlFlow, time::Duration};

/// Next permitted operation. Finished includes failed and cancelled solver jobs;
/// always check the terminal status. Reconcile never authorizes another POST.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StudyStage {
    Submit,
    Wait,
    ReadResult,
    Finished,
    Reconcile,
}

/// Borrowed state at an operation boundary, never a copy of the submitted model.
#[derive(Debug)]
pub struct StudyCheckpoint<'a> {
    pub stage: StudyStage,
    pub job_id: Option<&'a str>,
    pub receipt: Option<&'a Value>,
}

/// A single submission opportunity. This handle is intentionally not Clone.
/// Dropping or pausing it never cancels a job on the server.
pub struct ControlledStudy<'a> {
    client: &'a KyuubikiAgentClient,
    kind: &'a str,
    payload: &'a Value,
    poll: Duration,
    timeout: Duration,
    stage: StudyStage,
    submitted: Option<Value>,
    waited: Option<JobWaitOutcome>,
    result: Option<Value>,
}

fn invalid(reason: &str) -> SdkError {
    SdkError::Validation {
        errors: vec![reason.to_owned()],
    }
}

impl KyuubikiSession {
    /// Run an in-process feedback loop against just the configured native Agent.
    /// No control plane, VM, task queue or automatic retry is involved. On each
    /// successful solve, the callback owns the result and sees the remaining
    /// allowance. Break returns its value; Continue must supply the next input.
    /// Asking for a further solve with zero remaining is an error, not success.
    pub fn drive_direct<T>(
        &self,
        mut request: JobRequest,
        max_solves: usize,
        mut feedback: impl FnMut(usize, Value) -> SdkResult<ControlFlow<T, JobRequest>>,
    ) -> SdkResult<T> {
        for remaining in (0..max_solves).rev() {
            let result = self.solve_direct(&request.solve_kind, request.payload)?;
            match feedback(remaining, result)? {
                ControlFlow::Break(value) => return Ok(value),
                ControlFlow::Continue(next) => request = next,
            }
        }
        Err(invalid("direct study solve limit reached"))
    }
}

impl KyuubikiAgentClient {
    /// Prepare a caller-controlled study without sending a request. The host fixes
    /// the endpoint, study kind and input before an optional controller sees it.
    pub fn prepare_study<'a>(
        &'a self,
        kind: &'a str,
        payload: &'a Value,
        poll: Duration,
        timeout: Duration,
    ) -> SdkResult<ControlledStudy<'a>> {
        crate::solver_catalog::job_path(kind)?;
        if self.session.control_plane.is_none() || !payload.is_object() {
            return Err(invalid("study requires a control plane and a model object"));
        }
        if poll.is_zero() || poll > timeout || timeout > Duration::from_secs(86_400) {
            return Err(invalid("study requires 0 < poll <= timeout <= 24 hours"));
        }
        Ok(ControlledStudy {
            client: self,
            kind,
            payload,
            poll,
            timeout,
            stage: StudyStage::Submit,
            submitted: None,
            waited: None,
            result: None,
        })
    }
}

impl ControlledStudy<'_> {
    pub fn checkpoint(&self) -> StudyCheckpoint<'_> {
        StudyCheckpoint {
            stage: self.stage,
            job_id: self
                .submitted
                .as_ref()
                .and_then(|s| s["job"]["job_id"].as_str()),
            receipt: self
                .result
                .as_ref()
                .or_else(|| self.waited.as_ref().map(|w| &w.terminal))
                .or(self.submitted.as_ref()),
        }
    }

    /// Run until the caller yields (Break), a callback returns an error, or the
    /// job ends. Calling drive again starts at the same boundary, not at submit.
    /// A controller can stop between operations, not interrupt an in-flight call.
    pub fn drive(
        &mut self,
        mut control: impl FnMut(StudyCheckpoint<'_>) -> SdkResult<ControlFlow<()>>,
    ) -> SdkResult<StudyStage> {
        loop {
            if self.stage == StudyStage::Reconcile {
                return Err(invalid(
                    "submission unconfirmed; reconcile before starting another study",
                ));
            }
            if control(self.checkpoint())?.is_break() || self.stage == StudyStage::Finished {
                return Ok(self.stage);
            }
            self.advance(self.stage)?;
        }
    }

    /// Execute exactly one expected step. A stale or out-of-order command is inert.
    pub fn advance(&mut self, expected: StudyStage) -> SdkResult<()> {
        if self.stage != expected {
            return Err(invalid("study step does not match the current checkpoint"));
        }
        let plane = self
            .client
            .session
            .control_plane
            .as_ref()
            .ok_or_else(|| invalid("missing study control plane"))?;
        match expected {
            StudyStage::Submit => {
                // Set before I/O: a transport error cannot establish that the write did not commit.
                self.stage = StudyStage::Reconcile;
                let submitted = plane.request_json_bounded(
                    "POST",
                    crate::solver_catalog::job_path(self.kind)?,
                    Some(self.payload),
                    Some(self.timeout),
                )?;
                if !submitted["job"]["job_id"]
                    .as_str()
                    .is_some_and(valid_job_id)
                {
                    return Err(invalid(
                        "unconfirmed study submission; reconcile without resubmitting",
                    ));
                }
                self.submitted = Some(submitted);
                self.stage = StudyStage::Wait;
            }
            StudyStage::Wait => {
                let id = self.job_id()?;
                let waited =
                    crate::KyuubikiSession::poll_job(id, self.poll, self.timeout, |remaining| {
                        let row = plane.fetch_job_bounded(id, Some(remaining))?;
                        if row["job"]["job_id"] != id {
                            return Err(invalid("study status refers to a different job"));
                        }
                        Ok(row)
                    })?;
                self.stage = match waited.terminal["job"]["status"].as_str() {
                    Some("completed") => StudyStage::ReadResult,
                    Some("failed" | "cancelled") => StudyStage::Finished,
                    _ => return Err(invalid("study did not reach a terminal status")),
                };
                self.waited = Some(waited);
            }
            StudyStage::ReadResult => {
                let id = self.job_id()?;
                let result = plane.fetch_result_bounded(id, Some(self.timeout))?;
                if result["job_id"] != id || !result["result"].is_object() {
                    return Err(invalid("missing study result or mismatched job"));
                }
                self.result = Some(result);
                self.stage = StudyStage::Finished;
            }
            StudyStage::Finished | StudyStage::Reconcile => {
                return Err(invalid("no more study operations authorized"));
            }
        }
        Ok(())
    }

    fn job_id(&self) -> SdkResult<&str> {
        self.checkpoint()
            .job_id
            .ok_or_else(|| invalid("missing study job receipt"))
    }

    /// Consume the completed run using the normal SDK's outcome validation.
    pub fn into_outcome(self) -> SdkResult<StudyRunOutcome> {
        if self.stage != StudyStage::Finished {
            return Err(invalid("study is paused or awaiting reconciliation"));
        }
        KyuubikiAgentClient::assemble_outcome(
            self.submitted
                .ok_or_else(|| invalid("missing study submission"))?,
            self.waited
                .ok_or_else(|| invalid("missing terminal study receipt"))?,
            self.result,
            None,
        )
    }
}
