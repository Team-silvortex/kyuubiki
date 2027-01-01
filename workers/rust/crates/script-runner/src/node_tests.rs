use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::process::Command;

use crate::RunnerResult;
use serde_json::json;

const FRONTEND_COVERAGE_SCHEMA: &str = "kyuubiki.frontend-coverage-summary/v1";
const DEFAULT_COVERAGE_LINES: u8 = 50;
const DEFAULT_COVERAGE_BRANCHES: u8 = 60;
const DEFAULT_COVERAGE_FUNCTIONS: u8 = 55;

#[derive(Debug, Eq, PartialEq)]
struct FrontendCoverageOptions {
    out_dir: String,
    filters: Vec<OsString>,
    lines: u8,
    branches: u8,
    functions: u8,
}

#[derive(Debug, PartialEq)]
struct FrontendCoverageMetrics {
    lines: f64,
    branches: f64,
    functions: f64,
}

pub(crate) fn run_node_command(
    paths: &crate::RepoPaths,
    command: &str,
    rest: Vec<OsString>,
) -> Option<RunnerResult<u8>> {
    let result = match command {
        "playground-fem-node-test" => {
            run_node_test(&paths.root, &["apps/web/playground/test/fem.test.mjs"])
        }
        "frontend-typecheck" => run_frontend_typecheck(&paths.frontend, rest),
        "frontend-unit-test" => run_frontend_unit_test(&paths.frontend, &[], rest),
        "frontend-unit-coverage-test" => {
            run_frontend_unit_coverage_test(&paths.root, &paths.frontend, rest)
        }
        "frontend-unit-workflow-test" => {
            run_frontend_unit_test(&paths.frontend, &["workflow"], rest)
        }
        "frontend-ui-layout-check" => {
            run_frontend_check(&paths.frontend, "./scripts/check-ui-layout.mjs")
        }
        "frontend-workflow-search-layout-check" => run_frontend_check(
            &paths.frontend,
            "./scripts/check-workflow-search-layout.mjs",
        ),
        "frontend-workflow-topology-check" => run_frontend_check(
            &paths.frontend,
            "./scripts/check-workflow-topology-regression.mjs",
        ),
        "frontend-workflow-benchmark" => {
            run_frontend_check(&paths.frontend, "./scripts/workflow-benchmark.mjs")
        }
        "hub-gui-compile-ui" => run_hub_gui_compile(&paths.hub_gui),
        "hub-gui-smoke-node-test" => run_hub_gui_smoke(&paths.hub_gui),
        "installer-gui-smoke-node-test" => run_app_smoke(&paths.installer_gui),
        "workbench-gui-smoke-node-test" => run_node_test(
            &paths.workbench_gui,
            &[
                "./test/smoke.test.mjs",
                "./test/project-handoff-focus.test.mjs",
            ],
        ),
        "integration-api-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/orchestrator-agent-api-smoke.test.mjs"],
        ),
        "integration-cluster-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/distributed-control-plane-smoke.test.mjs"],
        ),
        "integration-direct-mesh-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/direct-mesh-gui-smoke.test.mjs"],
        ),
        "integration-leselang-gui-node-test" => run_leselang_tests(&paths.root),
        "integration-desktop-gui-node-test" => run_node_test_serial(
            &paths.root,
            &[
                "apps/desktop-shared/test/tauri-bridge.test.mjs",
                "apps/desktop-shared/test/runtime-status-selection.test.mjs",
                "apps/desktop-shared/test/leselang-gui-observation.test.mjs",
                "apps/desktop-shared/test/workbench-panel-layout-bridge.test.mjs",
                "apps/desktop-shared/test/store-account-bridge.test.mjs",
                "apps/desktop-shared/test/store-identity-bridge.test.mjs",
                "apps/desktop-shared/test/store-download-bridge.test.mjs",
                "apps/desktop-shared/test/direct-execution-journal-bridge.test.mjs",
                "apps/desktop-shared/test/checkpoint-recovery-bridge.test.mjs",
                "apps/desktop-shared/test/journal-host-lifecycle.test.mjs",
                "apps/desktop-shared/test/journal-session-client.test.mjs",
                "tests/integration/desktop-journal-host-lifecycle.test.mjs",
                "tests/integration/desktop-gui-action-sweep.test.mjs",
                "tests/integration/desktop-gui-capability-closure.test.mjs",
                "tests/integration/desktop-gui-call-chain-contract.test.mjs",
                "tests/integration/desktop-gui-compact-navigation.test.mjs",
                "tests/integration/desktop-gui-layout-priority.test.mjs",
                "tests/integration/desktop-gui-content-density.test.mjs",
                "tests/integration/desktop-first-research.test.mjs",
                "tests/integration/desktop-first-study-handoff.test.mjs",
                "tests/integration/desktop-study-bounds.test.mjs",
                "tests/integration/desktop-gui-navigation-closure.test.mjs",
                "tests/integration/hub-leselang-navigation.test.mjs",
                "tests/integration/installer-leselang-navigation.test.mjs",
                "tests/integration/desktop-hub-assistant-context.test.mjs",
                "tests/integration/desktop-hub-research.test.mjs",
                "tests/integration/hub-model-credentials.mjs",
                "tests/integration/hub-harness-readback.test.mjs",
                "tests/integration/hub-harness-cold-audit.test.mjs",
                "tests/integration/hub-harness-decision-export.test.mjs",
                "tests/integration/hub-study-layout.test.mjs",
                "tests/integration/hub-study-intent.test.mjs",
                "tests/integration/workbench-truss-authoring.test.mjs",
                "tests/integration/desktop-installer-action-recovery.test.mjs",
                "tests/integration/desktop-offline-selection.test.mjs",
                "tests/integration/desktop-shell-regression.test.mjs",
                "tests/integration/http-preview-lifecycle.test.mjs",
                "tests/integration/workbench-shell-regression.test.mjs",
            ],
        ),
        "integration-benchmark-profile-index-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/benchmark-profile-index.test.mjs"],
        ),
        "integration-ui-mechanical-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/workbench-ui-mechanical-smoke.test.mjs"],
        ),
        "integration-ui-thermal-node-test" => run_node_test(
            &paths.root,
            &["tests/integration/workbench-ui-thermal-smoke.test.mjs"],
        ),
        "integration-ui-workflow-node-test" => run_node_workflow_test(
            &paths.root,
            &[
                "tests/integration/workbench-ui-browser-launch.test.mjs",
                "tests/integration/workbench-ui-workflow-invocation.test.mjs",
                "tests/integration/workbench-ui-layout-flow.test.mjs",
                "tests/integration/workbench-ui-viewport-priority.test.mjs",
                "tests/integration/workbench-ui-panel-resize.test.mjs",
                "tests/integration/workbench-ui-modeling-performance.test.mjs",
                "tests/integration/workbench-ui-large-model-lod.test.mjs",
                "tests/integration/workbench-ui-model-batch.test.mjs",
                "tests/integration/workbench-ui-load-cases.test.mjs",
                "tests/integration/workbench-ui-beam-pilot.test.mjs",
                "tests/integration/workbench-ui-panel-convergence.test.mjs",
                "tests/integration/workbench-ui-panel-edge.test.mjs",
                "tests/integration/workbench-ui-immersive-modeling.test.mjs",
                "tests/integration/workbench-ui-workflow-readiness.test.mjs",
                "tests/integration/workbench-ui-data-library-actions.test.mjs",
                "tests/integration/workbench-ui-functional-closure.test.mjs",
                "tests/integration/workbench-ui-store-workspace.test.mjs",
                "tests/integration/workbench-ui-agent-api-security.test.mjs",
                "tests/integration/workbench-ui-model-connection.test.mjs",
                "tests/integration/workbench-ui-functional-recovery.test.mjs",
                "tests/integration/workbench-ui-project-boundaries.test.mjs",
                "tests/integration/workbench-ui-archive-reopen.test.mjs",
                "tests/integration/workbench-ui-project-handoff.test.mjs",
                "tests/integration/workbench-ui-checkpoint-recovery.test.mjs",
                "tests/integration/workbench-ui-durable-direct-recovery.test.mjs",
                "tests/integration/workbench-ui-checkpoint-reopen.test.mjs",
                "tests/integration/workbench-ui-pwdt-completion.test.mjs",
                "tests/integration/workbench-ui-pwdt-runtime.test.mjs",
                "tests/integration/workbench-ui-pwdt-workspace.test.mjs",
                "tests/integration/workbench-ui-compact-panels.test.mjs",
                "tests/integration/workbench-ui-research-actions.test.mjs",
                "tests/integration/workbench-ui-greek-localization.test.mjs",
                "tests/integration/workbench-ui-language-fragment-localization.test.mjs",
                "tests/integration/workbench-ui-pwdt-projection.test.mjs",
                "tests/integration/workbench-ui-history-observation.test.mjs",
                "tests/integration/workbench-ui-security-history-recovery.test.mjs",
                "tests/integration/workbench-ui-result-history-recovery.test.mjs",
                "tests/integration/workbench-ui-job-draft-recovery.test.mjs",
                "tests/integration/workbench-ui-job-record-recovery.test.mjs",
                "tests/integration/workbench-ui-result-record-recovery.test.mjs",
                "tests/integration/workbench-ui-library-record-recovery.test.mjs",
                "tests/integration/workbench-ui-admin-record-flight.test.mjs",
                "tests/integration/workbench-ui-admin-feedback-recovery.test.mjs",
                "tests/integration/workbench-ui-admin-record-source.test.mjs",
                "tests/integration/workbench-ui-admin-job-cancellation.test.mjs",
                "tests/integration/workbench-ui-linked-context-recovery.test.mjs",
                "tests/integration/workbench-ui-saved-navigation-recovery.test.mjs",
                "tests/integration/workbench-ui-library-write-source.test.mjs",
                "tests/integration/workbench-ui-library-mutation-flight.test.mjs",
                "tests/integration/workbench-ui-import-source-recovery.test.mjs",
                "tests/integration/workbench-ui-import-mutation-flight.test.mjs",
                "tests/integration/workbench-ui-solid-model.test.mjs",
                "tests/integration/workbench-ui-subgraph-parameters.test.mjs",
                "tests/integration/workbench-ui-workflow-run-panel.test.mjs",
                "tests/integration/workbench-ui-checkpoint-documents.test.mjs",
                "tests/integration/workbench-ui-handoff-documents.test.mjs",
                "tests/integration/workbench-ui-project-files.test.mjs",
                "tests/integration/workbench-ui-group-labels.test.mjs",
            ],
        ),
        _ => return None,
    };
    Some(result)
}

pub(crate) fn run_node_script(
    cwd: &Path,
    script_path: &str,
    fixed_args: &[&str],
    rest: Vec<OsString>,
) -> RunnerResult<u8> {
    crate::run_command(
        cwd,
        "node",
        std::iter::once(OsString::from(script_path))
            .chain(fixed_args.iter().map(OsString::from))
            .chain(rest),
    )
}

pub(crate) fn run_node_test(cwd: &Path, test_paths: &[&str]) -> RunnerResult<u8> {
    crate::run_command(
        cwd,
        "node",
        std::iter::once(OsString::from("--test")).chain(test_paths.iter().map(OsString::from)),
    )
}

fn run_node_test_serial(cwd: &Path, test_paths: &[&str]) -> RunnerResult<u8> {
    crate::run_command(
        cwd,
        "node",
        [
            OsString::from("--test"),
            OsString::from("--test-concurrency=1"),
        ]
        .into_iter()
        .chain(test_paths.iter().map(OsString::from)),
    )
}

// Ordinary desktop tests allow an absent host. A dedicated Lese run must
// exercise the real bridge, worker and solver, not a skipped or fixture path.
fn run_leselang_tests(root: &Path) -> RunnerResult<u8> {
    let input = |key: &str, check: fn(&Path) -> bool| -> RunnerResult<()> {
        let value = std::env::var(key).unwrap_or_default();
        if value.trim().is_empty() || !check(&root.join(value)) {
            return Err(format!(
                "Set {key} (see docs/tutorial-pwdt-automation.html)"
            ));
        }
        Ok(())
    };
    input("KYUUBIKI_LESELANG_ROOT", Path::is_dir)?;
    input("KYUUBIKI_LOAD_CASE_SOLVER", Path::is_file)?;
    run_node_test_serial(
        root,
        &[
            "apps/desktop-shared/test/leselang-gui-observation.test.mjs",
            "tests/integration/hub-leselang-navigation.test.mjs",
            "tests/integration/installer-leselang-navigation.test.mjs",
            "tests/integration/hub-harness-author-vm.test.mjs",
            "tests/integration/workbench-ui-leselang-gate.test.mjs",
            "tests/integration/workbench-ui-leselang-parameters.test.mjs",
            "tests/integration/workbench-ui-leselang-projection.test.mjs",
            "tests/integration/workbench-ui-load-cases.test.mjs",
            "tests/integration/workbench-ui-model-batch.test.mjs",
            "tests/integration/workbench-ui-panel-convergence.test.mjs",
            "tests/integration/workbench-ui-panel-edge.test.mjs",
            "tests/integration/workbench-ui-project-handoff.test.mjs",
            "tests/integration/workbench-ui-solid-model.test.mjs",
            "tests/integration/workbench-ui-model-connection.test.mjs",
            "tests/integration/workbench-ui-beam-pilot.test.mjs",
        ],
    )
}

fn run_node_workflow_test(cwd: &Path, test_paths: &[&str]) -> RunnerResult<u8> {
    let shard = std::env::var("KYUUBIKI_UI_TEST_SHARD").unwrap_or_default();
    let selected = workflow_test_shard(test_paths, &shard)?;
    eprintln!(
        "workflow tests: {} of {} files (shard {:?})",
        selected.len(),
        test_paths.len(),
        shard
    );
    run_node_test_serial(cwd, &selected)
}

fn workflow_test_shard<'a>(test_paths: &[&'a str], shard: &str) -> RunnerResult<Vec<&'a str>> {
    if shard.is_empty() {
        return Ok(test_paths.to_vec());
    }
    let invalid = || {
        "KYUUBIKI_UI_TEST_SHARD must be index/total with 1 <= index <= total <= file count"
            .to_string()
    };
    let (index, total) = shard.split_once('/').ok_or_else(invalid)?;
    let index = index.parse::<usize>().map_err(|_| invalid())?;
    let total = total.parse::<usize>().map_err(|_| invalid())?;
    if index == 0 || index > total || total > test_paths.len() {
        return Err(invalid());
    }
    Ok(test_paths
        .iter()
        .enumerate()
        .filter_map(|(i, &path)| (i % total == index - 1).then_some(path))
        .collect())
}

pub(crate) fn run_hub_gui_compile(hub_gui: &Path) -> RunnerResult<u8> {
    crate::run_command(
        hub_gui,
        "node",
        [OsString::from("./scripts/compile-ui.mjs")],
    )
}

pub(crate) fn run_hub_gui_smoke(hub_gui: &Path) -> RunnerResult<u8> {
    let compile = run_hub_gui_compile(hub_gui)?;
    if compile != 0 {
        return Ok(compile);
    }
    run_node_test(hub_gui, &["./test/smoke.test.mjs"])
}

pub(crate) fn run_app_smoke(app_dir: &Path) -> RunnerResult<u8> {
    run_node_test(app_dir, &["./test/smoke.test.mjs"])
}

pub(crate) fn run_frontend_typecheck(frontend: &Path, rest: Vec<OsString>) -> RunnerResult<u8> {
    run_node_script(frontend, "./scripts/typecheck.mjs", &[], rest)
}

pub(crate) fn run_frontend_unit_test(
    frontend: &Path,
    fixed_args: &[&str],
    rest: Vec<OsString>,
) -> RunnerResult<u8> {
    run_node_script(frontend, "./scripts/test-unit.mjs", fixed_args, rest)
}

pub(crate) fn run_frontend_unit_coverage_test(
    root: &Path,
    frontend: &Path,
    rest: Vec<OsString>,
) -> RunnerResult<u8> {
    let options = parse_frontend_coverage_args(rest)?;
    validate_coverage_out_dir(&options.out_dir)?;
    let absolute_out = root.join(&options.out_dir);
    if absolute_out.exists() {
        fs::remove_dir_all(&absolute_out)
            .map_err(|error| format!("failed to clear {}: {error}", absolute_out.display()))?;
    }
    fs::create_dir_all(&absolute_out)
        .map_err(|error| format!("failed to create {}: {error}", absolute_out.display()))?;
    let output = Command::new("node")
        .arg("./scripts/test-unit.mjs")
        .args(&options.filters)
        .current_dir(frontend)
        .env("NO_COLOR", "1")
        .env("KYUUBIKI_FRONTEND_COVERAGE", "1")
        .env(
            "KYUUBIKI_FRONTEND_COVERAGE_LINES",
            options.lines.to_string(),
        )
        .env(
            "KYUUBIKI_FRONTEND_COVERAGE_BRANCHES",
            options.branches.to_string(),
        )
        .env(
            "KYUUBIKI_FRONTEND_COVERAGE_FUNCTIONS",
            options.functions.to_string(),
        )
        .output()
        .map_err(|error| format!("failed to run frontend coverage tests: {error}"))?;
    io::stdout()
        .write_all(&output.stdout)
        .map_err(|error| format!("failed to relay frontend coverage stdout: {error}"))?;
    io::stderr()
        .write_all(&output.stderr)
        .map_err(|error| format!("failed to relay frontend coverage stderr: {error}"))?;

    let process_code = output.status.code().unwrap_or(1) as u8;
    let combined_output = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let parsed_metrics = parse_frontend_coverage_summary(&combined_output);
    let summary_error = parsed_metrics.as_ref().err().cloned();
    let code = if process_code == 0 && parsed_metrics.is_err() {
        1
    } else {
        process_code
    };
    let coverage = parsed_metrics.as_ref().ok().map(|metrics| {
        json!({
            "lines": metrics.lines,
            "branches": metrics.branches,
            "functions": metrics.functions,
        })
    });
    let report = json!({
        "schema_version": FRONTEND_COVERAGE_SCHEMA,
        "status": if code == 0 { "passed" } else { "failed" },
        "process_exit_code": process_code,
        "test_filters": options.filters.iter().map(|value| value.to_string_lossy()).collect::<Vec<_>>(),
        "thresholds": {
            "lines": options.lines,
            "branches": options.branches,
            "functions": options.functions,
        },
        "coverage": coverage,
        "summary_error": summary_error,
        "raw_v8_coverage_retained": false,
    });
    let summary_path = absolute_out.join("summary.json");
    fs::write(
        &summary_path,
        format!(
            "{}\n",
            serde_json::to_string_pretty(&report)
                .map_err(|error| format!("failed to encode frontend coverage summary: {error}"))?
        ),
    )
    .map_err(|error| format!("failed to write {}: {error}", summary_path.display()))?;
    println!(
        "frontend coverage summary: {}/summary.json",
        options.out_dir
    );
    if let Some(error) = parsed_metrics.err() {
        eprintln!("frontend coverage summary unavailable: {error}");
    }
    Ok(code)
}

pub(crate) fn run_frontend_check(frontend: &Path, script_path: &str) -> RunnerResult<u8> {
    run_node_script(frontend, script_path, &[], Vec::new())
}

fn parse_frontend_coverage_args(rest: Vec<OsString>) -> RunnerResult<FrontendCoverageOptions> {
    let mut options = FrontendCoverageOptions {
        out_dir: "tmp/coverage/frontend/v8".to_string(),
        filters: Vec::new(),
        lines: DEFAULT_COVERAGE_LINES,
        branches: DEFAULT_COVERAGE_BRANCHES,
        functions: DEFAULT_COVERAGE_FUNCTIONS,
    };
    let mut iter = rest.into_iter();
    while let Some(arg) = iter.next() {
        match arg.to_str() {
            Some("--out-dir") => options.out_dir = next_coverage_arg(&mut iter, "--out-dir")?,
            Some("--lines") => options.lines = next_coverage_threshold(&mut iter, "--lines")?,
            Some("--branches") => {
                options.branches = next_coverage_threshold(&mut iter, "--branches")?
            }
            Some("--functions") => {
                options.functions = next_coverage_threshold(&mut iter, "--functions")?
            }
            Some(value) if value.starts_with("--") => {
                return Err(format!("unknown frontend coverage argument: {value}"));
            }
            _ => options.filters.push(arg),
        }
    }
    Ok(options)
}

fn next_coverage_arg(
    iter: &mut impl Iterator<Item = OsString>,
    flag: &str,
) -> RunnerResult<String> {
    iter.next()
        .ok_or_else(|| format!("{flag} requires a value"))?
        .into_string()
        .map_err(|_| format!("{flag} value is not valid utf-8"))
}

fn next_coverage_threshold(
    iter: &mut impl Iterator<Item = OsString>,
    flag: &str,
) -> RunnerResult<u8> {
    let value = next_coverage_arg(iter, flag)?;
    value
        .parse::<u8>()
        .ok()
        .filter(|value| *value <= 100)
        .ok_or_else(|| format!("{flag} must be an integer from 0 through 100"))
}

fn parse_frontend_coverage_summary(stdout: &str) -> RunnerResult<FrontendCoverageMetrics> {
    let line = stdout
        .lines()
        .rev()
        .find(|line| line.contains("all files") && line.contains('|'))
        .ok_or_else(|| "frontend coverage output misses the all-files summary".to_string())?;
    let columns = line.split('|').map(str::trim).collect::<Vec<_>>();
    if columns.len() < 4 {
        return Err("frontend coverage all-files summary is malformed".to_string());
    }
    let parse = |index: usize, name: &str| {
        columns[index]
            .parse::<f64>()
            .ok()
            .filter(|value| value.is_finite() && (0.0..=100.0).contains(value))
            .ok_or_else(|| format!("frontend coverage {name} percentage is invalid"))
    };
    Ok(FrontendCoverageMetrics {
        lines: parse(1, "lines")?,
        branches: parse(2, "branches")?,
        functions: parse(3, "functions")?,
    })
}

fn validate_coverage_out_dir(out_dir: &str) -> RunnerResult<()> {
    if Path::new(out_dir).is_absolute()
        || out_dir.split('/').any(|part| part == "..")
        || !out_dir.starts_with("tmp/coverage/")
    {
        return Err("frontend coverage out dir must be under tmp/coverage/".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CI: &str = include_str!("../../../../../.github/workflows/ci.yml");
    const UBUNTU_DEPS: &str =
        include_str!("../../../../../.github/actions/install-ubuntu-deps/action.yml");

    fn ci_job(name: &str) -> String {
        CI.replace("\r\n", "\n")
            .split_once(&format!("\n  {name}:\n"))
            .expect("CI job must exist")
            .1
            .split("\n\n  ")
            .next()
            .unwrap()
            .to_owned()
    }

    fn ci_minutes(block: &str, key: &str) -> u32 {
        block
            .lines()
            .find_map(|line| line.trim().strip_prefix(&format!("{key}: ")))
            .expect("explicit CI budget must exist")
            .parse()
            .expect("CI budget must be a positive integer")
    }

    fn ci_browser_preparation(job: &str) -> u32 {
        assert!(job.contains("runs-on: ubuntu-24.04"));
        let deps = job
            .split_once("- name: Install browser system dependencies\n")
            .expect("system dependency installation must have its own step")
            .1
            .split("\n      - ")
            .next()
            .unwrap();
        let browser = job
            .split_once("- name: Install Chromium\n")
            .expect("browser download must have its own step")
            .1
            .split("\n      - ")
            .next()
            .unwrap();
        assert!(deps.contains("uses: ./.github/actions/install-ubuntu-deps"));
        assert!(deps.contains("target: chromium"));
        assert!(UBUNTU_DEPS.contains("npx playwright install-deps chromium"));
        assert!(browser.contains("run: npx playwright install chromium"));
        assert!(!job.contains("--with-deps"));
        let deps_budget = ci_minutes(deps, "timeout-minutes");
        let browser_budget = ci_minutes(browser, "timeout-minutes");
        assert!((1..=15).contains(&deps_budget));
        assert!((1..=3).contains(&browser_budget));
        deps_budget + browser_budget
    }

    #[test]
    fn ci_limits_apt_to_the_runner_archive_during_dependency_installation() {
        let smoke = ci_job("integration-smoke");
        assert!(smoke.contains("uses: ./.github/actions/install-ubuntu-deps"));
        assert!(smoke.contains("target: screen"));
        assert!(UBUNTU_DEPS.contains("sudo apt-get install -y screen"));
        assert!(UBUNTU_DEPS.contains("/etc/apt/sources.list.d/ubuntu.sources"));
        assert!(UBUNTU_DEPS.contains(r#"Dir::Etc::sourceparts "-";"#));
        assert!(UBUNTU_DEPS.contains(r#"trap 'sudo unlink "$config"' EXIT"#));
        assert!(!UBUNTU_DEPS.contains("continue-on-error:"));
        assert!(!CI.contains("apt-get update"));
    }

    #[test]
    fn ci_desktop_preserves_suites_and_separates_preparation_from_test_budgets() {
        let job = ci_job("desktop-gui-regression-suite");
        let preparation = ci_browser_preparation(&job);
        let matrix = job.split_once("      matrix:\n").unwrap().1;
        let matrix = matrix.split_once("    steps:\n").unwrap().0;
        let entries: Vec<_> = matrix.split("          - suite: ").skip(1).collect();
        assert_eq!(entries.len(), 6);
        for (entry, (name, target, test_budget, shard)) in entries.iter().zip([
            ("desktop", "test-integration-desktop-gui", 20, None),
            (
                "workflow-1",
                "test-integration-ui-workflow",
                30,
                Some("1/3"),
            ),
            (
                "workflow-2",
                "test-integration-ui-workflow",
                30,
                Some("2/3"),
            ),
            (
                "workflow-3",
                "test-integration-ui-workflow",
                30,
                Some("3/3"),
            ),
            ("mechanical", "test-integration-ui-mechanical", 20, None),
            ("thermal", "test-integration-ui-thermal", 20, None),
        ]) {
            assert_eq!(entry.lines().next(), Some(name));
            assert!(entry.contains(&format!("target: {target}\n")));
            assert_eq!(ci_minutes(entry, "test_timeout"), test_budget);
            assert!(ci_minutes(entry, "timeout") >= test_budget + preparation + 2);
            if let Some(shard) = shard {
                assert!(entry.contains(&format!("shard: {shard}\n")));
            }
        }
        assert!(job.contains("timeout-minutes: ${{ matrix.timeout }}"));
        assert!(job.contains(concat!(
            "- name: Run the complete regression suite\n",
            "        timeout-minutes: ${{ matrix.test_timeout }}\n"
        )));
        assert!(job.contains("KYUUBIKI_UI_TEST_SHARD: ${{ matrix.shard }}"));
        assert!(job.contains("run: make \"$REGRESSION_TARGET\""));
        assert!(job.contains("fail-fast: false"));
        assert!(!job.contains("continue-on-error:"));
        let gate = ci_job("desktop-gui-regression");
        assert!(gate.contains("if: ${{ always() }}"));
        assert!(gate.contains("needs: [desktop-gui-regression-suite]"));
        assert!(gate.contains("run: test \"$SUITE_RESULT\" = success"));
    }

    #[test]
    fn ci_preflight_separates_browser_preparation_and_test_deadlines() {
        let job = ci_job("workflow-preflight");
        let preparation = ci_browser_preparation(&job);
        let test_step = job
            .split_once("- name: Run workflow preflight\n")
            .unwrap()
            .1;
        let test_budget = ci_minutes(test_step, "timeout-minutes");
        assert_eq!(test_budget, 15);
        assert!(ci_minutes(&job, "timeout-minutes") >= preparation + test_budget + 2);
        assert!(test_step.contains("run: npm run check:workflow-preflight"));
        assert!(!job.contains("continue-on-error:"));
    }

    #[test]
    fn workflow_shards_cover_every_file_exactly_once() {
        let paths = ["a", "b", "c", "d", "e", "f", "g"];
        assert_eq!(workflow_test_shard(&paths, "").unwrap(), paths);
        for total in 1..=paths.len() {
            let mut combined = Vec::new();
            for index in 1..=total {
                let shard = workflow_test_shard(&paths, &format!("{index}/{total}")).unwrap();
                assert!(!shard.is_empty());
                combined.extend(shard);
            }
            combined.sort_unstable();
            assert_eq!(combined, paths);
        }
        for invalid in ["0/3", "1/0", "4/3", "1/8", "1", "one/3", "1/3/4", "-1/3"] {
            assert!(workflow_test_shard(&paths, invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn frontend_coverage_args_reject_unsafe_out_dir() {
        assert!(parse_frontend_coverage_args(vec![OsString::from("workflow")]).is_ok());
        let parsed = parse_frontend_coverage_args(vec![
            OsString::from("--out-dir"),
            OsString::from("tmp/coverage/frontend/v8"),
            OsString::from("--lines"),
            OsString::from("51"),
            OsString::from("workflow"),
        ])
        .unwrap();
        assert_eq!(parsed.out_dir, "tmp/coverage/frontend/v8");
        assert_eq!(parsed.filters, vec![OsString::from("workflow")]);
        assert_eq!(parsed.lines, 51);
        assert_eq!(parsed.branches, DEFAULT_COVERAGE_BRANCHES);
        assert!(
            parse_frontend_coverage_args(vec![OsString::from("--lines"), OsString::from("101")])
                .is_err()
        );
        assert!(parse_frontend_coverage_args(vec![OsString::from("--unknown")]).is_err());
        assert!(validate_coverage_out_dir("/tmp/coverage").is_err());
        assert!(validate_coverage_out_dir("tmp/../coverage").is_err());
        assert!(validate_coverage_out_dir("dist/coverage").is_err());
    }

    #[test]
    fn frontend_coverage_summary_parses_all_files_row() {
        let metrics = parse_frontend_coverage_summary(
            "ℹ file | % line | % branch | % funcs\nℹ all files | 53.67 | 63.48 | 57.83 |\n",
        )
        .unwrap();
        assert_eq!(
            metrics,
            FrontendCoverageMetrics {
                lines: 53.67,
                branches: 63.48,
                functions: 57.83,
            }
        );
        assert!(parse_frontend_coverage_summary("no summary").is_err());
    }
}
