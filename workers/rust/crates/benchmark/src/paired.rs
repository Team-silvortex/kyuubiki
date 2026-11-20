//! Adjacent AB/BA samples reduce phase bias; no retry or sample selection is performed.
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::compare::write_report;
use crate::config::{BenchmarkConfig, CaseIsolation};
use crate::isolation::run_child;
use crate::models::{BenchmarkReport, BenchmarkResult};
use crate::runner_hotspot::summarize_hotspot;
use crate::runner_metrics::aggregate_memory_stage_runs;
use crate::runner_util::{percentile, unix_timestamp};

const RSS_SCOPE: &str = "isolated_sample_process_high_water_mark";

pub(crate) fn validate_options(config: &BenchmarkConfig) -> Result<(), String> {
    let paired = [
        &config.paired_baseline_executable,
        &config.paired_baseline_out,
        &config.paired_samples_out,
    ];
    if paired.iter().all(|value| value.is_none()) {
        return Ok(());
    }
    if paired.iter().any(|value| value.is_none()) || config.baseline_out.is_none() {
        return Err("paired sampling requires executable, paired-baseline-out, paired-samples-out and baseline-out".into());
    }
    if config.baseline_compare.is_some()
        || config.dry_run_shapes
        || config.case_isolation != CaseIsolation::Process
        || matches!(config.solver_preconditioner.as_str(), "all" | "compare")
    {
        return Err("paired sampling requires process isolation and one preconditioner; no saved baseline or shape-only mode".into());
    }
    Ok(())
}

pub(crate) fn build_reports(
    ids: &[String],
    config: &BenchmarkConfig,
) -> Result<(BenchmarkReport, BenchmarkReport), String> {
    validate_options(config)?;
    let baseline = fs::canonicalize(config.paired_baseline_executable.as_ref().unwrap())
        .map_err(|error| format!("cannot locate paired baseline executable: {error}"))?;
    let current = std::env::current_exe().map_err(|error| error.to_string())?;
    validate_paths(config, &baseline, &current)?;
    let mut journal = File::create(config.paired_samples_out.as_ref().unwrap())
        .map_err(|error| format!("cannot create paired sample journal: {error}"))?;
    let mut single = config.clone();
    single.repeat = 1;
    let (current_report, baseline_report) = measure(ids, config, &mut journal, |side, id| {
        let executable = if side == "baseline" {
            &baseline
        } else {
            &current
        };
        run_child(executable, id, &single.solver_preconditioner, &single)
    })?;
    let payload =
        serde_json::to_string_pretty(&baseline_report).map_err(|error| error.to_string())?;
    write_report(
        config.paired_baseline_out.as_ref().unwrap(),
        "paired baseline",
        &payload,
    )?;
    Ok((current_report, baseline_report))
}

fn output_path(path: &str) -> Result<PathBuf, String> {
    let path = Path::new(path);
    if path.exists() {
        return path.canonicalize().map_err(|error| error.to_string());
    }
    let parent = path
        .parent()
        .filter(|value| !value.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    Ok(parent
        .canonicalize()
        .map_err(|error| error.to_string())?
        .join(
            path.file_name()
                .ok_or("paired output requires a filename")?,
        ))
}

fn validate_paths(config: &BenchmarkConfig, baseline: &Path, current: &Path) -> Result<(), String> {
    let mut paths = vec![
        baseline.to_path_buf(),
        current.canonicalize().map_err(|error| error.to_string())?,
    ];
    for path in [
        &config.paired_baseline_out,
        &config.paired_samples_out,
        &config.baseline_out,
        &config.compare_report_out,
    ]
    .into_iter()
    .flatten()
    {
        let path = output_path(path)?;
        if paths.contains(&path) {
            return Err(
                "paired outputs must be distinct from each other and both executables".into(),
            );
        }
        paths.push(path);
    }
    Ok(())
}

fn measure(
    ids: &[String],
    config: &BenchmarkConfig,
    journal: &mut impl Write,
    mut sample: impl FnMut(&str, &str) -> Result<BenchmarkResult, String>,
) -> Result<(BenchmarkReport, BenchmarkReport), String> {
    let mut baseline_cases = Vec::new();
    let mut current_cases = Vec::new();
    for id in ids {
        let mut baseline = Vec::new();
        let mut current = Vec::new();
        for pair in 0..config.repeat {
            let order = if pair % 2 == 0 {
                ["baseline", "current"]
            } else {
                ["current", "baseline"]
            };
            for side in order {
                let result = sample(side, id).and_then(|result| {
                    validate_sample(&result, id)?;
                    Ok(result)
                });
                let record = serde_json::json!({"schema_version":"kyuubiki.benchmark-paired-sample/v1",
                    "pair":pair, "case_id":id, "side":side, "matrix":config.matrix,
                    "profile":config.profile, "finished_at_unix_s":unix_timestamp(),
                    "result":result.as_ref().ok(), "error":result.as_ref().err()});
                serde_json::to_writer(&mut *journal, &record).map_err(|error| error.to_string())?;
                journal
                    .write_all(b"\n")
                    .and_then(|_| journal.flush())
                    .map_err(|error| error.to_string())?;
                let result =
                    result.map_err(|error| format!("{id} {side} sample {pair}: {error}"))?;
                if side == "baseline" {
                    baseline.push(result);
                } else {
                    current.push(result);
                }
            }
            if !same_workload(baseline.last().unwrap(), current.last().unwrap()) {
                return Err(format!(
                    "{id}: paired workload shapes or solver choices differ"
                ));
            }
        }
        baseline_cases.push(aggregate(&baseline)?);
        current_cases.push(aggregate(&current)?);
    }
    let report = |cases| BenchmarkReport {
        repeat: config.repeat,
        profile: config.profile,
        matrix: config.matrix.clone(),
        generated_at_unix_s: unix_timestamp(),
        rss_scope: RSS_SCOPE.into(),
        cases,
        preconditioner_comparisons: Vec::new(),
    };
    Ok((report(current_cases), report(baseline_cases)))
}

fn validate_sample(result: &BenchmarkResult, id: &str) -> Result<(), String> {
    if result.id != id || !result.ok || result.error.is_some() || result.repeat != 1 {
        return Err("paired child must return one successful sample of the requested case".into());
    }
    if [
        result.min_ms,
        result.median_ms,
        result.mean_ms,
        result.p95_ms,
        result.max_ms,
    ]
    .iter()
    .any(|value| !value.is_finite() || *value < 0.0 || *value != result.median_ms)
    {
        return Err(
            "paired single-sample timings must be finite, nonnegative and identical".into(),
        );
    }
    Ok(())
}

fn same_workload(left: &BenchmarkResult, right: &BenchmarkResult) -> bool {
    left.id == right.id
        && left.family == right.family
        && left.node_count == right.node_count
        && left.element_count == right.element_count
        && left.dof_count == right.dof_count
        && left.history_step_count == right.history_step_count
        && left.solver_preconditioner == right.solver_preconditioner
}

fn aggregate(samples: &[BenchmarkResult]) -> Result<BenchmarkResult, String> {
    let mut result = samples
        .first()
        .ok_or("paired sampling produced no samples")?
        .clone();
    if samples.iter().any(|sample| !same_workload(&result, sample)) {
        return Err("paired workload changed between samples".into());
    }
    let mut elapsed: Vec<_> = samples.iter().map(|sample| sample.median_ms).collect();
    elapsed.sort_by(f64::total_cmp);
    result.repeat = samples.len();
    result.min_ms = elapsed[0];
    result.median_ms = percentile(&elapsed, 0.5);
    result.mean_ms = elapsed
        .iter()
        .map(|value| value / samples.len() as f64)
        .sum();
    result.p95_ms = percentile(&elapsed, 0.95);
    result.max_ms = elapsed[elapsed.len() - 1];
    result.peak_rss_kib = samples
        .iter()
        .map(|sample| sample.peak_rss_kib)
        .max()
        .unwrap();
    result.memory_stages = aggregate_memory_stage_runs(
        &samples
            .iter()
            .map(|sample| sample.memory_stages.clone())
            .collect::<Vec<_>>(),
    );
    if let Some(hotspot) = summarize_hotspot(&result.memory_stages, result.median_ms) {
        result.hotspot_label = Some(hotspot.label);
        result.hotspot_elapsed_ms = Some(hotspot.elapsed_ms);
        result.hotspot_share_pct = Some(hotspot.share_pct);
        result.hotspot_hint = Some(hotspot.hint);
    }
    Ok(result)
}

#[cfg(test)]
mod tests;
