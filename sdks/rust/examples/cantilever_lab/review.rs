use super::{ResultOf, journal};
use serde_json::{Value, json};
use std::path::Path;
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

fn bundle(root: &Path) -> ResultOf<Value> {
    let audit = journal::audit(root)?;
    if audit.report["status"] != "complete" || audit.records.len() != 6 {
        return Err(
            "review requires six verified cases and a complete manifest; use --inspect".into(),
        );
    }
    let run = audit.header["run_id"].as_str().ok_or("missing run ID")?;
    let project = format!("pilot-{run}");
    let nanos = run.strip_prefix("beam-").ok_or("invalid run ID")?.parse()?;
    let started = OffsetDateTime::from_unix_timestamp_nanos(nanos)?.format(&Rfc3339)?;
    let mut jobs = Vec::new();
    let mut results = Vec::new();
    for record in audit.records {
        let row = record.receipt;
        jobs.push(json!({
            "project_id": project, "job_id": row["job_id"], "worker_id": row["agent_id"],
            "simulation_case_id": row["case"], "run_id": run,
            "study": "kyuubiki.cantilever-pilot/v1", "method": audit.header["method"],
            "sdk_version": audit.header["sdk_version"],
            "definition_sha256": audit.header["definition_sha256"],
            "input_sha256": row["input_sha256"], "result_sha256": row["result_sha256"],
            "thickness_mm": row["thickness_mm"], "downward_force_n": row["downward_force_n"],
            "units": {"x":"m", "uy":"m", "load_y":"N", "youngs_modulus":"Pa", "moment_of_inertia":"m^4",
                "max_stress":"Pa", "max_moment":"N m", "total_strain_energy":"J"},
            "status": "completed", "has_result": true, "input": record.input,
        }));
        results.push(json!({
            "job_id": row["job_id"], "worker_id": row["agent_id"],
            "status":"completed", "result": record.result,
        }));
    }
    // Results only: no synthetic editable models, active version or queued jobs.
    Ok(json!({
        "project_schema_version": "kyuubiki.project/v2",
        "project": {
            "project_id": project, "name": format!("Cantilever | {run}"),
            "inserted_at": started, "updated_at": started,
        },
        "models": [], "model_versions": [], "jobs": jobs, "results": results,
    }))
}

pub(super) fn export(root: &Path, output: &Path) -> ResultOf<()> {
    let name = output
        .file_name()
        .and_then(|v| v.to_str())
        .filter(|s| s.ends_with(".kyuubiki.json"))
        .ok_or("choose a new .kyuubiki.json file for the review")?;
    let dir = output
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let digest = journal::retain(dir, name, &bundle(root)?)?;
    println!(
        "Workbench read-only review: {} (sha256: {digest})",
        output.display()
    );
    Ok(())
}
