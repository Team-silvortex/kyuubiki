use super::{
    Plan, Stage, check, digest, invalid,
    plan::{CHUNK, Point},
};
use crate::{
    ControlPlaneClient, SdkResult, WorkflowGraphDefinition, workflow_defaults, workflow_edge,
    workflow_graph,
    workflow_job::{check_detail, read_graph, run_graph, valid_job_id},
    workflow_node, workflow_port,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashSet;

pub(super) fn graph_id(key: &str, index: usize, first: usize) -> String {
    format!("robust-{}-{index}-{first}", &key[..32])
}

pub(super) fn mapped(
    key: &str,
    stage: &Stage,
    index: usize,
    first: usize,
    parallel: u8,
) -> SdkResult<WorkflowGraphDefinition> {
    let cases = workflow_port("cases", "artifact/sweep_cases");
    let root = workflow_node("input", "input").with_outputs(vec![cases.clone()]);
    let mut solve = workflow_node("mapped", "solve")
        .with_operator_id(&stage.operator_id)
        .try_with_case_map(CHUNK as u8, stage.fields.clone())?
        .with_inputs(vec![cases])
        .with_outputs(vec![workflow_port("joined", "artifact/sweep_joined")]);
    if let Some(config) = &mut solve.config {
        config.sort_all_objects();
    }
    let output = workflow_node("output", "output")
        .with_inputs(vec![workflow_port("joined", "artifact/sweep_joined")]);
    let graph = workflow_graph(
        graph_id(key, index, first),
        format!("Robust study: {}", stage.id),
        "1.0.0",
        vec!["input".into()],
        vec![root, solve, output],
        vec![
            workflow_edge(
                "feed",
                "input",
                "cases",
                "mapped",
                "cases",
                "artifact/sweep_cases",
            ),
            workflow_edge(
                "emit",
                "mapped",
                "joined",
                "output",
                "joined",
                "artifact/sweep_joined",
            ),
        ],
    )
    .with_defaults(
        workflow_defaults()
            .with_cache_policy("ephemeral")
            .with_max_parallel_solves(parallel),
    )
    .with_output_nodes(vec!["output".into()]);
    graph.validate_for_execution()?;
    Ok(graph)
}

/// One graph accepted by the regular Workflow API. Never dispatch a batch twice on timeout.
#[derive(Debug, Serialize)]
pub struct Batch {
    pub stage: String,
    pub graph: WorkflowGraphDefinition,
    pub input_artifacts: Value,
}

#[derive(Debug, Serialize)]
pub struct Receipt {
    pub stage: String,
    pub job_id: String,
    pub workflow_id: String,
    pub batch_sha256: String,
    pub case_count: usize,
}

impl Batch {
    pub fn sha256(&self) -> SdkResult<String> {
        digest(self)
    }

    /// Look up an already submitted graph; never POST again when polling was interrupted.
    /// The plan still validates job identity, input echoes and every metric.
    pub fn poll(&self, client: &ControlPlaneClient, job_id: &str) -> SdkResult<Value> {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(120);
        read_graph(
            client,
            &self.stage,
            &serde_json::to_value(&self.graph)?,
            job_id,
            deadline,
        )
    }

    /// A host may journal the assigned ID here. If the callback fails, no write is retried.
    pub fn submit(
        &self,
        client: &ControlPlaneClient,
        on_submit: impl FnOnce(&str) -> SdkResult<()>,
    ) -> SdkResult<Value> {
        run_graph(
            client,
            &self.stage,
            &serde_json::to_value(&self.graph)?,
            &self.input_artifacts,
            on_submit,
        )
    }
}

// JSON transports may spell -3.0 as -3. Widen integers rather than rounding
// them to f64: 2^53 and 2^53+1 must not compare equal. No epsilon here.
pub(super) fn same_input(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_input(x, y))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(k, v)| b.get(k).is_some_and(|w| same_input(v, w)))
        }
        (Value::Number(a), Value::Number(b)) if a.is_f64() != b.is_f64() => {
            let (f, n) = if a.is_f64() { (a, b) } else { (b, a) };
            let integer = n
                .as_i64()
                .map(i128::from)
                .or_else(|| n.as_u64().map(i128::from));
            f.as_f64()
                .is_some_and(|x| x.fract() == 0. && Some(x as i128) == integer)
        }
        _ => left == right,
    }
}

impl Plan {
    pub(super) fn batch(&self, index: usize, first: usize, points: &[Point]) -> SdkResult<Batch> {
        let stage = &self.spec.stages[index];
        let mut cases = Vec::with_capacity(points.len());
        for point in points {
            let model = self.templates[index].render(&point.values)?;
            cases.push(json!({"id":point.id, "model":model,
                "metadata":{"program":self.info.program_sha256, "stage":stage.id}}));
        }
        let mut input_artifacts = json!({"input":{"case_count":cases.len(),"cases":cases}});
        input_artifacts.sort_all_objects();
        check(
            serde_json::to_vec(&input_artifacts)?.len() <= 8 * 1024 * 1024,
            "case map too large",
        )?;
        Ok(Batch {
            stage: stage.id.clone(),
            graph: self.graph(index, first)?,
            input_artifacts,
        })
    }

    pub(super) fn accept(
        &self,
        batch: &Batch,
        reply: &Value,
        index: usize,
        points: &mut [Point],
        seen: &mut HashSet<String>,
    ) -> SdkResult<Receipt> {
        let job = &reply["job"];
        let id = job["job_id"]
            .as_str()
            .filter(|id| valid_job_id(id))
            .ok_or_else(|| invalid("missing job ID"))?;
        check(seen.insert(id.to_owned()), "duplicate job receipt")?;
        check(
            job["status"] == "completed"
                && job["progress"].as_f64() == Some(1.)
                && job["has_result"] == true,
            &format!("job {id} did not complete"),
        )?;
        check_detail(job, "completed")?;
        let result = &reply["result"];
        check(
            result["workflow_id"] == batch.graph.id
                && result["completed_nodes"] == json!(["input", "mapped", "output"])
                && result["failed_nodes"] == json!([])
                && result["node_failures"] == json!([])
                && result["skipped_nodes"] == json!([]),
            "mismatched or incomplete graph",
        )?;
        let joined = &result["artifacts"]["mapped.joined"];
        check(
            same_input(
                &result["artifacts"]["input.cases"],
                &batch.input_artifacts["input"],
            ),
            "recorded input differs from requested samples",
        )?;
        check(
            same_input(&result["artifacts"]["output.joined"], joined),
            "output differs from joined samples",
        )?;
        check(
            joined["missing_case_ids"] == json!([])
                && joined["rejected_results"] == json!([])
                && joined["unmatched_result_ids"] == json!([])
                && joined["matching_mode"] == "case_id"
                && joined["join_complete"] == true
                && joined["case_count"] == points.len()
                && joined["joined_summary_count"] == points.len()
                && joined["missing_summary_count"] == 0
                && joined["rejected_result_count"] == 0
                && joined["unmatched_result_count"] == 0
                && joined["joined_summary_field"] == "summary",
            "invalid or incomplete case join",
        )?;
        let inputs = &batch.input_artifacts["input"]["cases"];
        let rows = joined["cases"]
            .as_array()
            .filter(|rows| rows.len() == points.len())
            .ok_or_else(|| invalid("case count mismatch"))?;
        let step = &self.spec.stages[index];
        for (i, (row, point)) in rows.iter().zip(points).enumerate() {
            check(
                row["result_status"] == "joined"
                    && row["id"] == point.id
                    && same_input(&row["model"], &inputs[i]["model"])
                    && row["metadata"] == inputs[i]["metadata"],
                &format!("{}: case {} input or identity mismatch", step.id, point.id),
            )?;
            let fields = row["summary"]
                .as_object()
                .filter(|m| m.len() == step.fields.len())
                .ok_or_else(|| invalid("unexpected metric set"))?;
            for key in &step.fields {
                let value = fields
                    .get(key)
                    .and_then(Value::as_f64)
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| invalid(format!("missing metric {}.{key}", step.id)))?;
                point.values.insert(format!("{}.{key}", step.id), value);
            }
        }
        Ok(Receipt {
            stage: step.id.clone(),
            job_id: id.to_owned(),
            workflow_id: batch.graph.id.clone(),
            batch_sha256: batch.sha256()?,
            case_count: rows.len(),
        })
    }
}
