use super::{REPORT, Receipt, RegressionReport, RegressionRow, RegressionSuite, compare, invalid};
use crate::{ControlPlaneClient, SdkError, SdkResult};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    thread,
    time::{Duration, Instant},
};

fn check_detail(job: &Value, status: &str) -> SdkResult<()> {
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

fn one(
    client: &ControlPlaneClient,
    side: &'static str,
    graph: &Value,
    inputs: &Value,
    jobs: &mut HashSet<String>,
) -> SdkResult<(Receipt, Option<Value>)> {
    let deadline = Instant::now() + Duration::from_secs(120);
    let remaining = || {
        deadline
            .checked_duration_since(Instant::now())
            .filter(|v| !v.is_zero())
            .ok_or_else(|| SdkError::Timeout(format!("{side} workflow regression timed out")))
    };
    let body = json!({"graph":graph,"input_artifacts":inputs,"response_options":{
        "include_artifacts":true,"include_branch_decisions":true,"include_node_runs":false,
        "include_dataset_lineage":false,"include_artifact_lineage":false
    }});
    let submitted = client.request_json_bounded(
        "POST",
        "/api/v1/workflows/graph/jobs",
        Some(&body),
        Some(remaining()?),
    )?;
    let id = submitted["job"]["job_id"]
        .as_str()
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 256
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
        .ok_or_else(|| invalid("missing job receipt"))?;
    if !jobs.insert(id.to_owned()) {
        return Err(invalid("duplicate job receipt"));
    }
    let path = format!("/api/v1/jobs/{id}");
    loop {
        let mut reply = client.request_json_bounded("GET", &path, None, Some(remaining()?))?;
        remaining()?;
        let job = &reply["job"];
        if job["job_id"] != id {
            return Err(invalid("unexpected job receipt"));
        }
        let status = job["status"].as_str().unwrap_or("");
        check_detail(job, status)?;
        match status {
            "completed" => {
                let result = reply["result"].take();
                if result["workflow_id"] != graph["id"] || !result["completed_nodes"].is_array() {
                    return Err(invalid("missing or mismatched workflow result"));
                }
                return Ok((
                    Receipt {
                        side,
                        id: id.into(),
                        status: "completed",
                    },
                    Some(result),
                ));
            }
            "failed" => {
                return Ok((
                    Receipt {
                        side,
                        id: id.into(),
                        status: "failed",
                    },
                    None,
                ));
            }
            "queued" | "preprocessing" | "partitioning" | "solving" | "postprocessing" => {
                thread::sleep(remaining()?.min(Duration::from_millis(100)))
            }
            _ => return Err(invalid("cancelled or unknown job status")),
        }
    }
}

impl ControlPlaneClient {
    /// Submit two real jobs per pair and case. Never replay a write after an ambiguous response.
    pub fn run_workflow_regression(&self, suite: &RegressionSuite) -> SdkResult<RegressionReport> {
        let graphs = suite.prepare()?;
        let mut jobs = HashSet::new();
        let mut rows = Vec::new();
        let mut passed = true;
        for (index, (left, right)) in graphs.iter().enumerate() {
            let pair = &suite.workflows[index];
            for case in &suite.program.cases {
                let inputs = Value::Object(case.inputs.clone());
                let (before, a) = one(self, "before", &pair.before, &inputs, &mut jobs)?;
                let (after, b) = one(self, "after", &pair.after, &inputs, &mut jobs)?;
                let checks = match (a, b) {
                    (Some(x), Some(y)) => compare::evaluate(&suite.program, left, right, &x, &y),
                    _ => vec![],
                };
                let ok = !checks.is_empty() && checks.iter().all(|c| c["pass"] == true);
                passed &= ok;
                rows.push(RegressionRow {
                    index,
                    workflow_id: left.id.clone(),
                    name: case.name.clone(),
                    state: if ok { "passed" } else { "blocked" },
                    receipts: [before, after],
                    checks,
                });
            }
        }
        Ok(RegressionReport {
            schema_version: REPORT,
            program: suite.program.clone(),
            passed,
            rows,
        })
    }
}
