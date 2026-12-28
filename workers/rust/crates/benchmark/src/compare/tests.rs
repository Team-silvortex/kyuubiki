use super::{
    BenchmarkProfile, compare_against_baseline, evaluate_regressions, load_baseline_report,
    render_table, write_report,
};
use crate::{
    config::BenchmarkConfig,
    models::{BenchmarkReport, BenchmarkResult},
};
use std::{fs, path::PathBuf};

#[test]
fn table_renderer_keeps_status_column_aligned_for_long_case_names() {
    let rendered = render_table(
        &[
            result("short", "frame_2d"),
            result("thermal-plane-triangle-medium", "thermal_plane_triangle_2d"),
        ],
        1,
        BenchmarkProfile::Medium,
        "thermal-structural",
        "shared_process_high_water_mark",
        None,
    );
    let lines = rendered.lines().collect::<Vec<_>>();
    let header = lines
        .iter()
        .find(|line| line.starts_with("case "))
        .expect("table header should render");
    let long_row = lines
        .iter()
        .find(|line| line.starts_with("thermal-plane-triangle-medium"))
        .expect("long case row should render");

    assert_eq!(
        header.find("status"),
        long_row.find("ok"),
        "status column should stay aligned for long case ids"
    );
}

#[test]
fn missing_and_malformed_baselines_fail_with_path_context() {
    let missing = unique_temp_path("missing");
    let malformed = unique_temp_path("malformed");
    fs::write(&malformed, "not-json").expect("malformed fixture should write");

    let missing_error = load_baseline_report(path(&missing)).unwrap_err();
    let malformed_error = load_baseline_report(path(&malformed)).unwrap_err();

    assert!(missing_error.contains(path(&missing)));
    assert!(malformed_error.contains(path(&malformed)));
    let _ = fs::remove_file(malformed);
}

#[test]
fn only_stored_core_reports_can_omit_the_matrix() {
    let original = serde_json::json!({
        "profile": "medium",
        "repeat": 1,
        "generated_at_unix_s": 1,
        "cases": [result("axial-bar-medium", "axial_bar_1d")],
    });
    let source = original.to_string();
    let fixture = unique_temp_path("legacy-core");
    fs::write(&fixture, &source).unwrap();
    let stored = load_baseline_report(path(&fixture));
    fs::remove_file(fixture).unwrap();
    let saved = stored.unwrap();
    assert_eq!(saved.matrix, "core");
    assert_eq!(saved.rss_scope, crate::models::SHARED_PROCESS_RSS_SCOPE);
    assert_eq!(saved.cases.len(), 1);
    assert!(serde_json::from_str::<BenchmarkReport>(&source).is_err());
    for mismatch in ["matrix", "scope", "unknown", "profile", "repeat", "typed"] {
        let mut changed = original.clone();
        match mismatch {
            "matrix" => changed["matrix"] = serde_json::json!(null),
            "scope" => {
                changed["rss_scope"] = serde_json::json!("isolated_case_process_high_water_mark")
            }
            "unknown" => changed["cases"][0]["id"] = serde_json::json!("not-a-core-case"),
            "profile" => changed["profile"] = serde_json::json!("large"),
            "repeat" => changed["repeat"] = serde_json::json!(0),
            "typed" => {
                changed["cases"][0]["quantities"] = serde_json::json!({"max_displacement_m":1.0})
            }
            _ => unreachable!(),
        }
        assert!(
            super::legacy_core_report(&changed.to_string()).is_none(),
            "{mismatch}"
        );
    }
}

#[test]
fn report_write_failures_return_errors_instead_of_panicking() {
    let directory = unique_temp_path("directory");
    fs::create_dir(&directory).expect("fixture directory should create");

    let error = write_report(path(&directory), "benchmark report", "{}").unwrap_err();

    assert!(error.contains(path(&directory)));
    let _ = fs::remove_dir(directory);
}

#[test]
fn regression_gate_rejects_cases_missing_from_the_baseline() {
    let current = report(vec![result("new-case", "frame_2d")]);
    let baseline = report(Vec::new());
    let comparison = compare_against_baseline(&current, &baseline);
    let config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(5.0),
        ..BenchmarkConfig::default()
    };

    let failures = evaluate_regressions(&config, &current, &comparison);

    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("new-case is missing"));
}

#[test]
fn rss_gate_rejects_incompatible_measurement_scopes() {
    let mut current = report(vec![result("frame", "frame_2d")]);
    current.rss_scope = "isolated_case_process_high_water_mark".to_string();
    let baseline = report(vec![result("frame", "frame_2d")]);
    let comparison = compare_against_baseline(&current, &baseline);
    let config = BenchmarkConfig {
        fail_on_rss_regression_pct: Some(5.0),
        ..BenchmarkConfig::default()
    };

    let failures = evaluate_regressions(&config, &current, &comparison);

    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("RSS scopes differ"));
}

#[test]
fn timing_floor_does_not_disable_rss_regression_gate() {
    let baseline = report(vec![result("short-case", "frame_2d")]);
    let mut current = baseline.clone();
    current.cases[0].median_ms = 2.0;
    current.cases[0].peak_rss_kib = 2048;
    let config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(25.0),
        fail_on_rss_regression_pct: Some(20.0),
        min_baseline_median_ms: 5.0,
        ..BenchmarkConfig::default()
    };

    let comparison = compare_against_baseline(&current, &baseline);
    let failures = evaluate_regressions(&config, &current, &comparison);
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("short-case peak RSS regression +100.00%"));
}

#[test]
fn timing_floor_keeps_timing_and_memory_thresholds_independent() {
    let baseline = report(vec![result("case", "frame_2d")]);
    let mut current = baseline.clone();
    current.cases[0].median_ms = 2.0;
    let mut config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(25.0),
        fail_on_rss_regression_pct: Some(20.0),
        min_baseline_median_ms: 5.0,
        ..BenchmarkConfig::default()
    };
    let comparison = compare_against_baseline(&current, &baseline);
    assert!(evaluate_regressions(&config, &current, &comparison).is_empty());

    config.min_baseline_median_ms = 1.0;
    let failures = evaluate_regressions(&config, &current, &comparison);
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("case median regression +100.00%"));

    current.cases[0].peak_rss_kib = 2048;
    let comparison = compare_against_baseline(&current, &baseline);
    assert_eq!(
        evaluate_regressions(&config, &current, &comparison).len(),
        2
    );
}

#[test]
fn missing_measurements_are_not_zero_regression_even_below_timing_floor() {
    let mut baseline = report(vec![result("case", "frame_2d")]);
    let current = baseline.clone();
    baseline.cases[0].median_ms = 0.0;
    baseline.cases[0].peak_rss_kib = 0;
    let config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(25.0),
        fail_on_rss_regression_pct: Some(20.0),
        min_baseline_median_ms: 1.0,
        ..Default::default()
    };
    for (a, b) in [(&current, &baseline), (&baseline, &current)] {
        let comparison = compare_against_baseline(a, b);
        let failures = evaluate_regressions(&config, a, &comparison);
        assert_eq!(failures.len(), 2);
        assert!(failures[0].contains("case median unavailable"));
        assert!(failures[1].contains("case peak RSS unavailable"));
        let table = render_table(
            &a.cases,
            1,
            a.profile,
            &a.matrix,
            &a.rss_scope,
            Some(&comparison),
        );
        assert!(table.contains("median n/a | peak rss n/a"));
        let markdown = super::render_comparison_report(a, &comparison);
        assert_eq!(markdown.matches("n/a").count(), 2);
        assert!(!markdown.contains("+0.00%"));
    }
}

#[test]
fn unrequested_metric_can_be_absent_without_hiding_another_regression() {
    let mut baseline = report(vec![result("case", "frame_2d")]);
    let mut current = baseline.clone();
    let mut config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(25.0),
        min_baseline_median_ms: 1.0,
        ..Default::default()
    };
    baseline.cases[0].peak_rss_kib = 0;
    current.cases[0].median_ms = 2.0;
    let comparison = compare_against_baseline(&current, &baseline);
    let failures = evaluate_regressions(&config, &current, &comparison);
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("median regression +100.00%"));

    config.fail_on_median_regression_pct = None;
    config.fail_on_rss_regression_pct = Some(20.0);
    baseline.cases[0].peak_rss_kib = 512;
    baseline.cases[0].median_ms = 0.0;
    let comparison = compare_against_baseline(&current, &baseline);
    let failures = evaluate_regressions(&config, &current, &comparison);
    assert_eq!(failures.len(), 1);
    assert!(failures[0].contains("peak RSS regression +100.00%"));
}

#[test]
fn saved_baseline_requires_one_unambiguous_success_for_the_same_workload() {
    let current = report(vec![result("case", "frame_2d")]);
    let config = BenchmarkConfig {
        fail_on_median_regression_pct: Some(25.0),
        ..Default::default()
    };
    for mismatch in [
        "family",
        "nodes",
        "elements",
        "dofs",
        "repeat",
        "duplicate",
        "error",
    ] {
        let mut baseline = current.clone();
        match mismatch {
            "family" => baseline.cases[0].family = "frame_3d".into(),
            "nodes" => baseline.cases[0].node_count += 1,
            "elements" => baseline.cases[0].element_count += 1,
            "dofs" => baseline.cases[0].dof_count += 1,
            "repeat" => baseline.cases[0].repeat = 0,
            "duplicate" => baseline.cases.push(current.cases[0].clone()),
            "error" => baseline.cases[0].error = Some("incomplete".into()),
            _ => unreachable!(),
        }
        let comparison = compare_against_baseline(&current, &baseline);
        let failures = evaluate_regressions(&config, &current, &comparison);
        assert_eq!(failures.len(), 1, "{mismatch}");
        assert!(failures[0].contains("case"), "{mismatch}");
        assert!(comparison.cases.is_empty(), "{mismatch}");
    }
}

fn unique_temp_path(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "kyuubiki-benchmark-{label}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock should follow unix epoch")
            .as_nanos()
    ))
}

fn path(path: &std::path::Path) -> &str {
    path.to_str().expect("temporary path should be utf-8")
}

fn report(cases: Vec<BenchmarkResult>) -> BenchmarkReport {
    BenchmarkReport {
        repeat: 1,
        profile: BenchmarkProfile::Medium,
        matrix: "core".to_string(),
        generated_at_unix_s: 1,
        rss_scope: "shared_process_high_water_mark".to_string(),
        cases,
        preconditioner_comparisons: Vec::new(),
    }
}

fn result(id: &str, family: &str) -> BenchmarkResult {
    BenchmarkResult {
        id: id.to_string(),
        family: family.to_string(),
        ok: true,
        error: None,
        repeat: 1,
        min_ms: 1.0,
        median_ms: 1.0,
        mean_ms: 1.0,
        p95_ms: 1.0,
        max_ms: 1.0,
        dof_count: 1,
        node_count: 1,
        element_count: 1,
        history_step_count: None,
        peak_rss_kib: 1024,
        memory_stages: Vec::new(),
        solver_iterations: None,
        solver_matrix_non_zero_count: None,
        solver_residual_norm: None,
        solver_preconditioner: None,
        solver_preconditioner_reason: None,
        hotspot_label: None,
        hotspot_elapsed_ms: None,
        hotspot_share_pct: None,
        hotspot_hint: None,
        max_displacement: Some(0.0),
        max_stress: Some(0.0),
        quantities: Default::default(),
    }
}
