use std::fs;

use crate::{
    config::{BenchmarkConfig, BenchmarkProfile},
    models::{BenchmarkComparison, BenchmarkComparisonCase, BenchmarkReport, BenchmarkResult},
};

// Only the saved-report reader can infer the original core format. Child
// processes must always return their actual matrix and workload configuration.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct LegacyCoreReport {
    repeat: usize,
    profile: BenchmarkProfile,
    generated_at_unix_s: u64,
    cases: Vec<BenchmarkResult>,
}

fn legacy_core_report(content: &str) -> Option<BenchmarkReport> {
    let saved: LegacyCoreReport = serde_json::from_str(content).ok()?;
    let ids = crate::catalog::benchmark_case_ids(saved.profile, "core");
    if saved.repeat == 0
        || saved.cases.is_empty()
        || saved.cases.iter().any(|case| {
            !ids.contains(&case.id)
                || case.repeat != saved.repeat
                || !case.quantities.is_empty()
                || case.max_displacement.is_none()
                || case.max_stress.is_none()
        })
    {
        return None;
    }
    Some(BenchmarkReport {
        repeat: saved.repeat,
        profile: saved.profile,
        matrix: "core".to_string(),
        generated_at_unix_s: saved.generated_at_unix_s,
        rss_scope: crate::models::SHARED_PROCESS_RSS_SCOPE.to_string(),
        cases: saved.cases,
        preconditioner_comparisons: Vec::new(),
    })
}

pub(crate) fn load_baseline_report(path: &str) -> Result<BenchmarkReport, String> {
    let content = fs::read_to_string(path)
        .map_err(|error| format!("failed to read baseline report '{path}': {error}"))?;
    serde_json::from_str(&content).or_else(|error| {
        legacy_core_report(&content)
            .ok_or_else(|| format!("failed to parse baseline report '{path}': {error}"))
    })
}

pub(crate) fn write_report(path: &str, kind: &str, payload: &str) -> Result<(), String> {
    fs::write(path, payload).map_err(|error| format!("failed to write {kind} '{path}': {error}"))
}

pub(crate) fn compare_against_baseline(
    current: &BenchmarkReport,
    baseline: &BenchmarkReport,
) -> BenchmarkComparison {
    let peak_rss_comparable = current.rss_scope == baseline.rss_scope;
    let cases = current
        .cases
        .iter()
        .filter_map(|current_case| {
            // A repeated ID is ambiguous even if only one copy claims success.
            let mut matches = baseline
                .cases
                .iter()
                .filter(|row| row.id == current_case.id);
            let baseline_case = matches.next()?;
            if matches.next().is_some()
                || !baseline_case.same_shape(current_case)
                || [current_case, baseline_case]
                    .iter()
                    .any(|row| !row.ok || row.error.is_some() || row.repeat == 0)
            {
                return None;
            }
            Some(BenchmarkComparisonCase {
                id: current_case.id.clone(),
                baseline_median_ms: baseline_case.median_ms,
                median_delta_pct: percent_delta(baseline_case.median_ms, current_case.median_ms),
                peak_rss_delta_pct: percent_delta(
                    baseline_case.peak_rss_kib as f64,
                    current_case.peak_rss_kib as f64,
                )
                .filter(|_| peak_rss_comparable),
            })
        })
        .collect();

    BenchmarkComparison {
        baseline_generated_at_unix_s: baseline.generated_at_unix_s,
        baseline_rss_scope: baseline.rss_scope.clone(),
        current_rss_scope: current.rss_scope.clone(),
        peak_rss_comparable,
        cases,
    }
}

pub(crate) fn evaluate_regressions(
    config: &BenchmarkConfig,
    current: &BenchmarkReport,
    comparison: &BenchmarkComparison,
) -> Vec<String> {
    let mut failures = Vec::new();

    if config.fail_on_rss_regression_pct.is_some() && !comparison.peak_rss_comparable {
        failures.push(format!(
            "peak RSS scopes differ (baseline={}, current={}); regenerate the baseline with the same case isolation mode",
            comparison.baseline_rss_scope, comparison.current_rss_scope
        ));
    }

    if config.fail_on_median_regression_pct.is_some() || config.fail_on_rss_regression_pct.is_some()
    {
        failures.extend(
            current
                .cases
                .iter()
                .filter(|current_case| {
                    !comparison
                        .cases
                        .iter()
                        .any(|baseline_case| baseline_case.id == current_case.id)
                })
                .map(|current_case| {
                    format!(
                        "{} is missing a unique successful baseline of the same workload shape; regression gate cannot evaluate it",
                        current_case.id
                    )
                }),
        );
    }

    for case in &comparison.cases {
        if let Some(threshold) = config.fail_on_median_regression_pct {
            match case.median_delta_pct {
                None => failures.push(format!(
                    "{} median unavailable: need positive baseline and current timings",
                    case.id
                )),
                Some(delta)
                    if case.baseline_median_ms >= config.min_baseline_median_ms
                        && delta > threshold =>
                {
                    failures.push(format!(
                        "{} median regression {delta:+.2}% exceeds threshold +{threshold:.2}%",
                        case.id
                    ))
                }
                _ => {}
            }
        }

        if comparison.peak_rss_comparable
            && let Some(threshold) = config.fail_on_rss_regression_pct
        {
            match case.peak_rss_delta_pct {
                None => failures.push(format!(
                    "{} peak RSS unavailable: need positive baseline and current readings",
                    case.id
                )),
                Some(delta) if delta > threshold => failures.push(format!(
                    "{} peak RSS regression {delta:+.2}% exceeds threshold +{threshold:.2}%",
                    case.id
                )),
                _ => {}
            }
        }
    }

    failures
}

pub(crate) fn render_comparison_report(
    report: &BenchmarkReport,
    comparison: &BenchmarkComparison,
) -> String {
    let mut lines = vec![
        "# Kyuubiki Benchmark Comparison".to_string(),
        String::new(),
        format!("- Profile: `{}`", report.profile.as_str()),
        format!("- Matrix: `{}`", report.matrix),
        format!("- Repeat count: `{}`", report.repeat),
        format!("- Generated at (unix): `{}`", report.generated_at_unix_s),
        format!("- Peak RSS scope: `{}`", report.rss_scope),
        format!(
            "- Baseline generated at (unix): `{}`",
            comparison.baseline_generated_at_unix_s
        ),
        format!(
            "- Baseline peak RSS scope: `{}`",
            comparison.baseline_rss_scope
        ),
        String::new(),
        "| Case | Status | Median ms | Delta | Peak RSS | Delta |".to_string(),
        "| --- | --- | ---: | ---: | ---: | ---: |".to_string(),
    ];

    for result in &report.cases {
        let matched = comparison.cases.iter().find(|case| case.id == result.id);
        let median_delta = format_delta(matched.and_then(|case| case.median_delta_pct));
        let rss_delta = if comparison.peak_rss_comparable {
            format_delta(matched.and_then(|case| case.peak_rss_delta_pct))
        } else {
            "n/a (scope mismatch)".to_string()
        };

        lines.push(format!(
            "| `{}` | {} | {:.4} | {} | {} MiB | {} |",
            result.id,
            if result.ok { "ok" } else { "fail" },
            result.median_ms,
            median_delta,
            kib_to_mib(result.peak_rss_kib),
            rss_delta
        ));

        if let Some(error) = &result.error {
            lines.push(format!("|  | error | `{error}` |  |  |  |"));
        }

        if !result.memory_stages.is_empty() {
            lines.push(format!(
                "|  | stage rss | `{}` |  |  |  |",
                format_memory_stages(result)
            ));
        }
    }

    lines.push(String::new());
    lines.join("\n")
}

pub(crate) fn print_table(
    results: &[BenchmarkResult],
    repeat: usize,
    profile: BenchmarkProfile,
    matrix: &str,
    rss_scope: &str,
    comparison: Option<&BenchmarkComparison>,
) {
    println!(
        "{}",
        render_table(results, repeat, profile, matrix, rss_scope, comparison)
    );
}

pub(crate) fn render_table(
    results: &[BenchmarkResult],
    repeat: usize,
    profile: BenchmarkProfile,
    matrix: &str,
    rss_scope: &str,
    comparison: Option<&BenchmarkComparison>,
) -> String {
    let mut lines = vec![
        "kyuubiki benchmark suite".to_string(),
        format!("profile: {}", profile.as_str()),
        format!("matrix: {matrix}"),
        format!("repeat count: {repeat}"),
        format!("peak rss scope: {rss_scope}"),
    ];
    if let Some(comparison) = comparison {
        lines.push(format!(
            "baseline compare: {}",
            comparison.baseline_generated_at_unix_s
        ));
    }
    lines.push(String::new());

    let case_width = text_column_width("case", results.iter().map(|result| result.id.as_str()));
    let family_width = text_column_width(
        "family",
        results.iter().map(|result| result.family.as_str()),
    );
    lines.push(format!(
        "{:<case_width$} {:<family_width$} {:<6} {:>6} {:>6} {:>7} {:>10} {:>10} {:>10} {:>10} {:>10} {:>10}",
        "case",
        "family",
        "status",
        "nodes",
        "elems",
        "dofs",
        "min ms",
        "median",
        "mean ms",
        "p95 ms",
        "max ms",
        "peak rss"
    ));

    for result in results {
        lines.push(format!(
            "{:<case_width$} {:<family_width$} {:<6} {:>6} {:>6} {:>7} {:>10.4} {:>10.4} {:>10.4} {:>10.4} {:>10.4} {:>8} MiB",
            result.id,
            result.family,
            if result.ok { "ok" } else { "fail" },
            result.node_count,
            result.element_count,
            result.dof_count,
            result.min_ms,
            result.median_ms,
            result.mean_ms,
            result.p95_ms,
            result.max_ms,
            kib_to_mib(result.peak_rss_kib)
        ));
        if let Some(error) = &result.error {
            lines.push(format!("  error: {error}"));
        }
        if !result.memory_stages.is_empty() {
            lines.push(format!("  stage rss: {}", format_memory_stages(result)));
        }
        if let Some(label) = &result.hotspot_label {
            lines.push(format!(
                "  hotspot: {} {:.3} ms ({:.1}%) | {}",
                label,
                result.hotspot_elapsed_ms.unwrap_or(0.0),
                result.hotspot_share_pct.unwrap_or(0.0),
                result.hotspot_hint.as_deref().unwrap_or("inspect stage")
            ));
        }
        if let Some(iterations) = result.solver_iterations {
            lines.push(format!(
                "  solver: preconditioner={} iterations={} residual={:.3e}",
                result.solver_preconditioner.as_deref().unwrap_or("default"),
                iterations,
                result.solver_residual_norm.unwrap_or(0.0)
            ));
        }
        if let Some(delta) = comparison
            .and_then(|comparison| comparison.cases.iter().find(|case| case.id == result.id))
        {
            let rss_delta = comparison.map_or_else(
                || "n/a".to_string(),
                |comparison| {
                    if comparison.peak_rss_comparable {
                        format_delta(delta.peak_rss_delta_pct)
                    } else {
                        "n/a (scope mismatch)".to_string()
                    }
                },
            );
            lines.push(format!(
                "  vs baseline: median {} | peak rss {rss_delta}",
                format_delta(delta.median_delta_pct)
            ));
        }
    }

    lines.join("\n")
}

fn text_column_width<'a>(header: &str, values: impl Iterator<Item = &'a str>) -> usize {
    values.map(str::len).fold(header.len(), usize::max).max(20)
}

pub(crate) fn kib_to_mib(kib: u64) -> u64 {
    kib.div_ceil(1024)
}

fn percent_delta(old: f64, new: f64) -> Option<f64> {
    (old > 0.0 && new > 0.0)
        .then(|| ((new - old) / old) * 100.0)
        .filter(|delta| delta.is_finite())
}

fn format_delta(value: Option<f64>) -> String {
    value.map_or_else(|| "n/a".into(), |delta| format!("{delta:+.2}%"))
}

fn format_memory_stages(result: &BenchmarkResult) -> String {
    result
        .memory_stages
        .iter()
        .map(|stage| {
            if let Some(elapsed_ms) = stage.elapsed_ms {
                format!(
                    "{}={:.3} ms/{} MiB",
                    stage.label,
                    elapsed_ms,
                    kib_to_mib(stage.rss_kib)
                )
            } else {
                format!("{}={} MiB", stage.label, kib_to_mib(stage.rss_kib))
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

#[cfg(test)]
mod tests;
