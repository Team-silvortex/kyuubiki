use super::{REPORT, Receipt, RegressionReport, RegressionRow, RegressionSuite, compare, invalid};
use crate::{ControlPlaneClient, SdkResult, workflow_job::run_graph};
use serde_json::Value;
use std::collections::HashSet;

fn one(
    client: &ControlPlaneClient,
    side: &'static str,
    graph: &Value,
    inputs: &Value,
    jobs: &mut HashSet<String>,
) -> SdkResult<(Receipt, Option<Value>)> {
    let mut reply = run_graph(client, side, graph, inputs, |id| {
        if !jobs.insert(id.to_owned()) {
            return Err(invalid("duplicate job receipt"));
        }
        Ok(())
    })?;
    let id = reply["job"]["job_id"]
        .as_str()
        .ok_or_else(|| invalid("missing job receipt"))?
        .to_owned();
    let completed = reply["job"]["status"] == "completed";
    Ok((
        Receipt {
            side,
            id,
            status: if completed { "completed" } else { "failed" },
        },
        completed.then(|| reply["result"].take()),
    ))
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
