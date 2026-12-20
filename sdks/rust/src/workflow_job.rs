//! A single bounded graph submission shared by regression and design workflows.
use crate::{ControlPlaneClient, SdkError, SdkResult};
use serde_json::{Value, json};
use std::{
    thread,
    time::{Duration, Instant},
};

fn invalid(reason: &str) -> SdkError {
    SdkError::Validation {
        errors: vec![reason.to_owned()],
    }
}

pub(crate) fn valid_job_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

pub(crate) fn check_detail(job: &Value, status: &str) -> SdkResult<()> {
    if !job["progress"]
        .as_f64()
        .is_some_and(|p| (0.0..=1.0).contains(&p))
    {
        return Err(invalid("invalid job progress"));
    }
    let detail = &job["status_detail"];
    if detail.is_null() {
        return Ok(());
    }
    let terminal = matches!(status, "completed" | "failed");
    let failure = &detail["failure_class"];
    let recoverable = match (status, failure.as_str()) {
        ("failed", Some("runtime_failure")) => false,
        ("failed", Some("watchdog_stalled" | "watchdog_timeout" | "execution_timeout")) => true,
        ("failed", _) => return Err(invalid("invalid failure class")),
        _ if failure.is_null() => false,
        _ => return Err(invalid("unexpected failure class")),
    };
    if detail["terminal"] != terminal
        || detail["active"] != !terminal
        || detail["lifecycle"] != if terminal { "terminal" } else { "active" }
        || detail["recoverable"] != recoverable
    {
        return Err(invalid("inconsistent job detail"));
    }
    Ok(())
}

pub(crate) fn run_graph(
    client: &ControlPlaneClient,
    context: &str,
    graph: &Value,
    inputs: &Value,
    on_submit: impl FnOnce(&str) -> SdkResult<()>,
) -> SdkResult<Value> {
    let deadline = Instant::now() + Duration::from_secs(120);

    let body = json!({"graph":graph,"input_artifacts":inputs,"response_options":{
        "include_artifacts":true,"include_branch_decisions":true,"include_node_runs":false,
        "include_dataset_lineage":false,"include_artifact_lineage":false
    }});
    let submitted = client.request_json_bounded(
        "POST",
        "/api/v1/workflows/graph/jobs",
        Some(&body),
        Some(remaining(deadline, context)?),
    )?;
    let id = submitted["job"]["job_id"]
        .as_str()
        .filter(|s| valid_job_id(s))
        .ok_or_else(|| invalid("missing job receipt"))?;
    on_submit(id)?;
    read_graph(client, context, graph, id, deadline)
}

fn remaining(deadline: Instant, context: &str) -> SdkResult<Duration> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|v| !v.is_zero())
        .ok_or_else(|| SdkError::Timeout(format!("{context} workflow timed out")))
}

pub(crate) fn read_graph(
    client: &ControlPlaneClient,
    context: &str,
    graph: &Value,
    id: &str,
    deadline: Instant,
) -> SdkResult<Value> {
    poll_graph(context, graph, id, deadline, |path, timeout| {
        client.request_json_bounded("GET", path, None, Some(timeout))
    })
}

fn receipt_status<'a>(reply: &'a Value, id: &str) -> SdkResult<&'a str> {
    let job = &reply["job"];
    if job["job_id"] != id {
        return Err(invalid("unexpected job receipt"));
    }
    let status = job["status"].as_str().unwrap_or("");
    check_detail(job, status)?;
    Ok(status)
}

fn poll_graph(
    context: &str,
    graph: &Value,
    id: &str,
    deadline: Instant,
    mut get: impl FnMut(&str, Duration) -> SdkResult<Value>,
) -> SdkResult<Value> {
    if !valid_job_id(id) {
        return Err(invalid("invalid job ID"));
    }
    let path = format!("/api/v1/jobs/{id}");
    let status_path = format!("{path}/status");
    // An active job can carry the entire execution envelope and every retained
    // solve. Fetch the full record only once, and never grant it by status alone.
    loop {
        let status_reply = get(&status_path, remaining(deadline, context)?)?;
        remaining(deadline, context)?;
        let status = receipt_status(&status_reply, id)?;
        match status {
            "completed" | "failed" => {
                let reply = get(&path, remaining(deadline, context)?)?;
                remaining(deadline, context)?;
                if receipt_status(&reply, id)? != status {
                    return Err(invalid("workflow status changed while reading result"));
                }
                let result = &reply["result"];
                if status == "completed"
                    && (result["workflow_id"] != graph["id"]
                        || !result["completed_nodes"].is_array())
                {
                    return Err(invalid("missing or mismatched workflow result"));
                }
                return Ok(reply);
            }
            "queued" | "preprocessing" | "partitioning" | "solving" | "postprocessing" => {
                thread::sleep(remaining(deadline, context)?.min(Duration::from_millis(100)))
            }
            _ => return Err(invalid("cancelled or unknown job status")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn receipt(status: &str) -> Value {
        json!({"job": {"job_id": "beam", "status": status, "progress": 1.0}})
    }

    fn poll(replies: Vec<Value>) -> (SdkResult<Value>, Vec<String>) {
        let mut paths = vec![];
        let mut responses = replies.into_iter();
        let result = poll_graph(
            "modal",
            &json!({"id":"graph"}),
            "beam",
            Instant::now() + Duration::from_secs(5),
            |path, _| {
                paths.push(path.to_owned());
                Ok(responses.next().expect("unexpected request"))
            },
        );
        (result, paths)
    }

    #[test]
    fn active_polls_do_not_read_results_and_terminal_record_is_fetched_once() {
        let mut final_reply = receipt("completed");
        final_reply["result"] = json!({"workflow_id":"graph","completed_nodes":["out"]});
        let (answer, paths) = poll(vec![
            receipt("solving"),
            receipt("completed"),
            final_reply.clone(),
        ]);
        assert_eq!(answer.unwrap(), final_reply);
        assert_eq!(
            paths,
            [
                "/api/v1/jobs/beam/status",
                "/api/v1/jobs/beam/status",
                "/api/v1/jobs/beam"
            ]
        );
        let mut failure = receipt("failed");
        failure["job"]["message"] = json!("no convergence");
        assert_eq!(
            poll(vec![receipt("failed"), failure.clone()]).0.unwrap(),
            failure
        );
    }

    #[test]
    fn terminal_status_never_substitutes_for_a_consistent_final_receipt() {
        let mut other = receipt("completed");
        other["job"]["job_id"] = json!("different");
        let mut malformed = receipt("completed");
        malformed["job"]["progress"] = json!(2);
        for wrong in [other, malformed, receipt("cancelled")] {
            assert!(poll(vec![wrong.clone()]).0.is_err());
            assert!(poll(vec![receipt("completed"), wrong]).0.is_err());
        }
        for wrong in [receipt("failed"), receipt("solving"), receipt("completed")] {
            assert!(poll(vec![receipt("completed"), wrong]).0.is_err());
        }
        let mut different = receipt("completed");
        different["result"] = json!({"workflow_id":"other","completed_nodes":[]});
        assert!(poll(vec![receipt("completed"), different]).0.is_err());
    }
}
