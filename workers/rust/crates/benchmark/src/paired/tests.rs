use super::*;
use crate::compare::{compare_against_baseline, evaluate_regressions};
use crate::config::BenchmarkCommand;

fn result(id: &str, ms: f64, rss: u64) -> BenchmarkResult {
    serde_json::from_value(serde_json::json!({
        "id":id,"family":"test","ok":true,"error":null,"repeat":1,
        "min_ms":ms,"median_ms":ms,"mean_ms":ms,"p95_ms":ms,"max_ms":ms,
        "dof_count":2,"node_count":2,"element_count":1,"peak_rss_kib":rss,
        "max_displacement":1.0,"max_stress":2.0
    }))
    .unwrap()
}

fn records(journal: &[u8]) -> Vec<serde_json::Value> {
    std::str::from_utf8(journal)
        .unwrap()
        .lines()
        .map(|line| serde_json::from_str(line).unwrap())
        .collect()
}

#[test]
fn samples_alternate_order_and_aggregate_every_attempt_without_retry() {
    let config = BenchmarkConfig {
        repeat: 3,
        ..Default::default()
    };
    let mut journal = Vec::new();
    let mut calls = Vec::new();
    let (current, baseline) = measure(&["case".into()], &config, &mut journal, |side, id| {
        let pair = calls.len() / 2;
        calls.push(side.to_owned());
        Ok(result(
            id,
            [10.0, 50.0, 20.0][pair] * if side == "current" { 2.0 } else { 1.0 },
            100 + pair as u64,
        ))
    })
    .unwrap();
    assert_eq!(
        calls,
        [
            "baseline", "current", "current", "baseline", "baseline", "current"
        ]
    );
    assert_eq!(records(&journal).len(), 6);
    assert_eq!(baseline.cases[0].repeat, 3);
    assert_eq!(baseline.cases[0].median_ms, 20.0);
    assert_eq!(baseline.cases[0].max_ms, 50.0);
    assert_eq!(current.cases[0].median_ms, 40.0);
    assert_eq!(current.cases[0].peak_rss_kib, 102);
    assert_eq!(current.rss_scope, RSS_SCOPE);
}

#[test]
fn failed_attempt_is_retained_and_never_retried() {
    let config = BenchmarkConfig {
        repeat: 3,
        ..Default::default()
    };
    let mut journal = Vec::new();
    let mut calls = 0;
    let error = measure(&["case".into()], &config, &mut journal, |side, id| {
        calls += 1;
        if side == "current" {
            Err("child failed".into())
        } else {
            Ok(result(id, 10.0, 100))
        }
    })
    .unwrap_err();
    assert!(error.contains("child failed"));
    assert_eq!(calls, 2);
    let records = records(&journal);
    assert_eq!(records.len(), 2);
    assert_eq!(records[1]["error"], "child failed");
    assert!(records[1]["result"].is_null());
}

#[test]
fn invalid_samples_and_mismatched_workloads_fail_closed() {
    for invalid in [
        "wrong-id", "failed", "error", "repeat", "nan", "negative", "summary", "shape",
    ] {
        let mut journal = Vec::new();
        let error = measure(
            &["case".into()],
            &BenchmarkConfig::default(),
            &mut journal,
            |side, id| {
                let mut sample = result(id, 10.0, 100);
                if side == "current" {
                    match invalid {
                        "wrong-id" => sample.id = "other".into(),
                        "failed" => sample.ok = false,
                        "error" => sample.error = Some("contradiction".into()),
                        "repeat" => sample.repeat = 2,
                        "nan" => sample.mean_ms = f64::NAN,
                        "negative" => sample.min_ms = -1.0,
                        "summary" => sample.max_ms = 20.0,
                        _ => sample.node_count += 1,
                    }
                }
                Ok(sample)
            },
        );
        assert!(error.is_err(), "{invalid}");
        assert_eq!(records(&journal).len(), 2, "{invalid}");
    }
}

#[test]
fn alternating_samples_still_reject_real_time_and_memory_regressions() {
    let config = BenchmarkConfig {
        repeat: 5,
        fail_on_median_regression_pct: Some(25.0),
        fail_on_rss_regression_pct: Some(20.0),
        min_baseline_median_ms: 1.0,
        ..Default::default()
    };
    let (current, baseline) = measure(&["case".into()], &config, &mut Vec::new(), |side, id| {
        Ok(if side == "current" {
            result(id, 18.0, 140)
        } else {
            result(id, 10.0, 100)
        })
    })
    .unwrap();
    let comparison = compare_against_baseline(&current, &baseline);
    let failures = evaluate_regressions(&config, &current, &comparison);
    assert_eq!(failures.len(), 2);
    assert!(failures[0].contains("+80.00%"));
    assert!(failures[1].contains("+40.00%"));
}

#[test]
fn paired_options_require_explicit_evidence_and_disallow_saved_baselines() {
    let args = [
        "--paired-baseline-executable",
        "old",
        "--paired-baseline-out",
        "old.json",
        "--paired-samples-out",
        "samples.jsonl",
        "--baseline-out",
        "new.json",
    ];
    let parse = |args: Vec<&str>| BenchmarkConfig::from_args(args.into_iter().map(str::to_owned));
    assert!(matches!(
        parse(args.to_vec()).unwrap(),
        BenchmarkCommand::Run(_)
    ));
    for missing in [0, 2, 4, 6] {
        let mut incomplete = args.to_vec();
        incomplete.drain(missing..missing + 2);
        assert!(parse(incomplete).is_err());
    }
    for extra in [
        vec!["--baseline-compare", "saved.json"],
        vec!["--dry-run-shapes"],
        vec!["--case-isolation", "in-process"],
        vec!["--solver-preconditioner", "all"],
    ] {
        let mut invalid = args.to_vec();
        invalid.extend(extra);
        assert!(parse(invalid).is_err());
    }
}

#[test]
fn ci_builds_both_revisions_before_adjacent_sampling_without_relaxing_gates() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(4)
        .unwrap();
    let workflow = fs::read_to_string(root.join(".github/workflows/ci.yml")).unwrap();
    let base = workflow
        .find("Build and retain the benchmark base executable")
        .unwrap();
    let current = workflow
        .find("Build the current benchmark before sampling")
        .unwrap();
    let gate = workflow
        .find("Gate interleaved paired performance")
        .unwrap();
    assert!(base < current && current < gate);
    for argument in [
        "--repeat 31",
        "--paired-baseline-executable tmp/ci-benchmark-base-bin",
        "--paired-samples-out tmp/ci-benchmark-samples.jsonl",
        "--fail-on-median-regression-pct 25 --fail-on-rss-regression-pct 20",
        "--min-baseline-median-ms 1.0",
    ] {
        assert!(workflow[gate..].contains(argument), "{argument}");
    }
    assert!(!workflow[base..gate].contains("cargo run"));
}
