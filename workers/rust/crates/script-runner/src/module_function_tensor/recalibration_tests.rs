use super::self_test::{fixture_matrix, fixture_tensor, fixture_topology};
use super::{CellEvaluationInput, build_tensor_report, evidence_grade, maturity, qualifications};
use super::{includes, read_json, validate_tensor_config};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

pub(super) fn current() -> (PathBuf, Value, Value, Value) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(4)
        .unwrap()
        .to_path_buf();
    let tensor =
        includes::load_tensor_with_includes(&root, read_json(&root, super::TENSOR_PATH).unwrap())
            .unwrap();
    let topology = read_json(&root, super::TOPOLOGY_PATH).unwrap();
    let matrix = read_json(&root, super::MATRIX_PATH).unwrap();
    validate_tensor_config(&root, &tensor, &topology, &matrix).unwrap();
    (root, tensor, topology, matrix)
}

fn claim(id: &str, grade: &str, dimensions: &[&str]) -> Value {
    json!({"id": id, "grade": grade, "status": "proven", "modules": ["engine"],
        "paradigms": ["solver_execution"], "dimensions": dimensions})
}

fn requirement() -> Value {
    json!({"id": "windows-recovery", "module_id": "engine", "paradigm": "solver_execution",
        "dimension": "execution", "scope": "windows/installed/recovery", "target": "qualified",
        "claims": [], "basis": ["Cargo.toml"], "acceptance": "Retain the actual installed Windows journey"})
}

#[test]
fn pilot_cross_host_evidence_is_revocable_and_cannot_certify_the_lab_journey() {
    let (_, mut tensor, _, _) = current();
    let proof = "rust-headless-cantilever-cross-host-replay";
    let scenario = |tensor: &Value, module: &str, paradigm: &str, id: &str| {
        qualifications::evaluate(tensor, module, paradigm)
            .into_iter()
            .find(|r| r["id"] == id)
            .unwrap_or_else(|| panic!("missing pilot scenario {id}"))
    };
    let nominal = |t: &Value| {
        scenario(
            t,
            "sdk-headless",
            "sdk_headless",
            "pilot-cantilever-cross-host-nominal",
        )
    };
    assert_eq!(nominal(&tensor)["met"], true);
    let mut browser_only = tensor.clone();
    browser_only["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|claim| claim["id"] == "workbench-cantilever-browser-export-reopen");
    let reopen = scenario(
        &browser_only,
        "workbench-shell",
        "validation",
        "pilot-cantilever-project-reopen",
    );
    assert_eq!(reopen["achieved_grade"], "verified");
    assert_eq!(reopen["target_grade"], "qualified");
    assert_eq!(reopen["met"], false, "browser replay is not installed use");
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|c| c["id"] != proof);
    assert_eq!(
        nominal(&tensor)["met"],
        false,
        "unrelated SDK runs cannot replace the pilot"
    );
    tensor["evidence_claims"] = json!([{
        "id": proof, "status": "proven", "grade": "verified", "modules": ["sdk-headless"],
        "paradigms": ["sdk_headless"], "dimensions": ["execution"]
    }]);
    assert_eq!(nominal(&tensor)["achieved_grade"], "verified");
    for (module, paradigm, id) in [
        (
            "runtime-agent-cli",
            "validation",
            "pilot-cantilever-interruption-recovery",
        ),
        (
            "runtime-installer",
            "deployment_update",
            "pilot-cantilever-release-install-identity",
        ),
        (
            "workbench-shell",
            "validation",
            "pilot-cantilever-project-reopen",
        ),
        (
            "runtime-engine-solver",
            "validation",
            "pilot-cantilever-blind-specimen-comparison",
        ),
        (
            "sdk-headless",
            "sdk_headless",
            "modal-current-headless-production-journey",
        ),
    ] {
        assert_eq!(
            scenario(&tensor, module, paradigm, id)["achieved_grade"],
            "unassessed",
            "{id}"
        );
    }
}

fn grade(tensor: &Value, status: &str) -> Value {
    evidence_grade::evaluate(&CellEvaluationInput {
        tensor,
        module_id: "engine",
        paradigm: "solver_execution",
        status,
        required: true,
        benchmark_tests: &[],
        security_tests: &[],
        contract_evidence: &[],
    })
}

fn report(tensor: &Value, status: &str) -> Value {
    let mut matrix = fixture_matrix();
    matrix["cells"]["engine"]["solver_execution"] = json!(status);
    build_tensor_report(Path::new("."), tensor, &fixture_topology(), &matrix).unwrap()
}

#[test]
fn registered_lanes_cannot_prove_execution_security_or_benchmarks() {
    let mut tensor = fixture_tensor();
    tensor["maturity_policy"]["solver_execution"] = json!(["execution", "security", "benchmark"]);
    let commands = [json!({"id": "only-registered"})];
    let input = CellEvaluationInput {
        tensor: &tensor,
        module_id: "engine",
        paradigm: "solver_execution",
        status: "covered",
        required: true,
        benchmark_tests: &commands,
        security_tests: &commands,
        contract_evidence: &[],
    };
    assert_eq!(maturity::evaluate(&input)["present_dimensions"], json!([]));
    assert_eq!(
        evidence_grade::evaluate(&input)["achieved_grade"],
        "declared"
    );
    assert_eq!(
        evidence_grade::evaluate(&input)["registered_test_command_count"],
        2
    );
}

#[test]
fn minimum_required_dimension_wins_over_one_operational_claim() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([
        claim("installed-run", "operational", &["execution"]),
        claim("verified-contract", "verified", &["contract"]),
    ]);
    let evaluated = grade(&tensor, "covered");
    assert_eq!(evaluated["best_available_grade"], "operational");
    assert_eq!(evaluated["achieved_grade"], "verified");
    assert_eq!(evaluated["gap_steps"], 1);
}

#[test]
fn report_shows_all_shortfalls_even_when_the_weakest_dimension_is_unchanged() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([
        claim("checked", "verified", &["contract"]),
        claim("run", "exercised", &["execution"]),
    ]);
    let first = report(&tensor, "covered");
    let cal = &first["evidence_grade_calibration"];
    assert_eq!(cal["grade_only_gap_count"], 1);
    assert_eq!(cal["dimension_gap_count"], 2);
    assert_eq!(cal["required_dimension_count"], 2);
    assert_eq!(
        cal["gaps"][0]["below_target_dimensions"],
        json!(["contract", "execution"])
    );
    tensor["evidence_claims"][0]["grade"] = json!("qualified");
    tensor["qualification_requirements"] = json!([requirement()]);
    let next = report(&tensor, "covered");
    let cal = &next["evidence_grade_calibration"];
    assert_eq!(cal["required_dimension_count"], 2);
    assert_eq!(cal["dimension_gap_count"], 1);
    assert_eq!(cal["combined_gap_count"], 1);
    assert_eq!(cal["grade_only_gap_count"], 0);
    assert_eq!(cal["scope_only_gap_count"], 0);
    assert_eq!(cal["by_dimension"]["contract"]["below_target_count"], 0);
    assert_eq!(
        cal["by_dimension"]["execution"]["scope_requirement_gap_count"],
        1
    );
    let blocker = &next["release_readiness"]["planning_queue"][0];
    assert_eq!(blocker["below_target_dimensions"], json!(["execution"]));
    assert_eq!(blocker["achieved_grade"], "exercised");
    assert_eq!(
        blocker["achieved_grade"],
        first["release_readiness"]["planning_queue"][0]["achieved_grade"]
    );
    assert_eq!(blocker["missing_dimensions"], json!([]));
}

#[test]
fn unrelated_dimensions_and_modules_cannot_promote_a_required_dimension() {
    let mut tensor = fixture_tensor();
    let mut other = claim("other-module", "operational", &["execution", "contract"]);
    other["modules"] = json!(["different-engine"]);
    tensor["evidence_claims"] =
        json!([other, claim("only-recovery", "operational", &["recovery"])]);
    assert_eq!(grade(&tensor, "covered")["achieved_grade"], "declared");
}

#[test]
fn open_scope_blocks_even_when_all_dimensions_exceed_target() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([claim(
        "linux-installed",
        "operational",
        &["execution", "contract"]
    )]);
    tensor["qualification_requirements"] = json!([requirement()]);
    let evaluated = grade(&tensor, "covered");
    assert_eq!(evaluated["achieved_grade"], "operational");
    assert_eq!(evaluated["gap_steps"], 0);
    assert_eq!(evaluated["state"], "below_target");
    let report = report(&tensor, "covered");
    assert_eq!(report["evidence_grade_calibration"]["target_met_count"], 0);
    assert_eq!(
        report["evidence_grade_calibration"]["scope_requirement_gap_count"],
        1
    );
    assert_eq!(report["release_readiness"]["p0_coordinate_gap_count"], 1);
    assert_eq!(
        report["release_readiness"]["planning_queue"][0]["qualification_gaps"][0]["scope"],
        "windows/installed/recovery"
    );
    assert_eq!(report["release_readiness"]["release_claim_allowed"], false);
    assert_eq!(
        report["ok"], true,
        "advisory structure checks remain usable while evidence is missing"
    );
    tensor["release_profile"]["gate_mode"] = json!("enforced");
    assert_eq!(self::report(&tensor, "covered")["ok"], false);
}

#[test]
fn partial_capability_cannot_be_counted_as_target_met_with_perfect_evidence() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([claim(
        "deep-proof",
        "operational",
        &["execution", "contract"]
    )]);
    let report = report(&tensor, "partial");
    let cal = &report["evidence_grade_calibration"];
    assert_eq!(cal["not_ready_count"], 1);
    assert_eq!(cal["grade_only_gap_count"], 0);
    assert_eq!(cal["dimension_gap_count"], 0);
    assert_eq!(
        report["cells"]["engine"]["solver_execution"]["evidence_grade"]["gap_steps"],
        0
    );
    assert_eq!(report["evidence_grade_calibration"]["target_met_count"], 0);
    assert_eq!(
        report["release_readiness"]["criticality_summary"]["p0"]["target_met_count"],
        0
    );
    assert_eq!(report["release_readiness"]["coordinate_gap_count"], 1);
}

#[test]
fn rounded_percent_cannot_hide_an_open_noncritical_coordinate() {
    let mut tensor = fixture_tensor();
    tensor["release_profile"]["paradigm_criticality"]["solver_execution"] = json!("p1");
    let cells = serde_json::Map::from_iter((0..2500).map(|index| {
        (
            format!("module-{index}"),
            json!({"solver_execution": {"required": true, "evidence_grade": {
            "state": if index == 0 { "below_target" } else { "target_met" }, "gap_steps": 0}}}),
        )
    }));
    let readiness = super::release_readiness::evaluate(
        Path::new("."),
        &tensor,
        &cells,
        true,
        true,
        &json!({"target_met_percent": 100.0, "gaps": []}),
    )
    .unwrap();
    assert_eq!(readiness["p0_coordinate_gap_count"], 0);
    assert_eq!(readiness["criticality_summary"]["p1"]["gap_count"], 1);
    assert_eq!(readiness["release_claim_allowed"], false);
}

#[test]
fn readable_report_keeps_open_scope_and_assessment_limits_visible() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([claim(
        "deep-proof",
        "operational",
        &["execution", "contract"]
    )]);
    tensor["qualification_requirements"] = json!([requirement()]);
    let report = report(&tensor, "covered");
    let cal = &report["evidence_grade_calibration"];
    assert_eq!(cal["scope_only_gap_count"], 1);
    assert_eq!(cal["by_module"]["engine"]["target_met_count"], 0);
    assert_eq!(
        cal["by_paradigm"]["solver_execution"]["scope_only_gap_count"],
        1
    );
    let rendered = super::markdown::render_markdown(&report);
    for text in [
        "Modules with open targets: 1/1",
        "| `engine` | 1/1 | 1 | `solver_execution` |",
        "Registry checks (not acceptance)",
        "not a test or product coverage percentage",
        "not fresh test execution",
        "Targets met: 0/1, named scenarios met: 0/1, coordinate gaps: 1 (1 scope only)",
        "windows/installed/recovery",
        "| `solver_execution` | 0/1 | 0/1 | 1 |",
        "unassessed",
        "Retain the actual installed Windows journey",
    ] {
        assert!(rendered.contains(text), "missing {text}");
    }
    assert!(!rendered.contains("Maturity gaps:"));
    assert!(
        rendered.find("Open targets by module").unwrap()
            < rendered.find("Registry checks").unwrap()
    );
}

#[test]
fn open_module_count_is_not_a_gap_count_or_a_shortlist_count() {
    let mut tensor = fixture_tensor();
    tensor["evidence_grade_policy"]["weakest_limit"] = json!(1);
    let gap =
        json!({"required":true, "status":"covered", "evidence_grade":{"state":"below_target"}});
    let met = json!({"required":true, "status":"covered", "evidence_grade":{"state":"target_met"}});
    let cells = json!({
        "engine": {"solver_execution":gap, "validation":gap},
        "sdk": {"solver_execution":met},
        "shell": {"validation":gap},
        "optional": {"validation":{"required":false}}
    });
    let cal = super::evidence_grade::summarize(&tensor, cells.as_object().unwrap());
    assert_eq!(cal["required_module_count"], 3);
    assert_eq!(cal["open_module_count"], 2);
    assert_eq!(cal["gap_count"], 3);
    assert_eq!(cal["weakest_points"].as_array().unwrap().len(), 1);
    let md = super::markdown::render_markdown(&json!({"evidence_grade_calibration":cal}));
    assert!(md.contains("Modules with open targets: 2/3"));
    assert!(md.contains("| `engine` | 2/2 |"));
    assert!(md.contains("| `shell` | 1/1 |"));
}

#[test]
fn named_proven_scope_can_close_without_broadcasting_to_another_scope() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([claim(
        "actual-windows",
        "qualified",
        &["execution", "contract"]
    )]);
    let mut named = requirement();
    named["claims"] = json!(["actual-windows"]);
    let mut another = requirement();
    another["id"] = json!("different-backend");
    another["scope"] = json!("windows/postgresql/revision-2");
    tensor["qualification_requirements"] = json!([named, another]);
    let requirements = qualifications::evaluate(&tensor, "engine", "solver_execution");
    assert_eq!(requirements[0]["met"], true);
    assert_eq!(requirements[1]["met"], false);
    tensor["qualification_requirements"]
        .as_array_mut()
        .unwrap()
        .pop();
    assert_eq!(grade(&tensor, "covered")["state"], "target_met");
    tensor["evidence_claims"][0]["status"] = json!("partial");
    assert_eq!(
        grade(&tensor, "covered")["qualification_requirements"][0]["met"],
        false
    );
}

#[test]
fn malformed_or_cross_coordinate_scope_bindings_fail_closed() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([claim(
        "retained-run",
        "qualified",
        &["execution", "contract"]
    )]);
    tensor["qualification_requirements"] = json!([requirement()]);
    qualifications::validate_config(root, &tensor, &fixture_matrix()).unwrap();
    for (key, value) in [
        ("module_id", json!("unknown")),
        ("paradigm", json!("unknown")),
        ("dimension", json!("recovery")),
        ("target", json!("unassessed")),
        ("claims", json!(["missing-proof"])),
        ("claims", json!("not-an-array")),
        ("claims", json!(["retained-run", "retained-run"])),
        ("basis", json!([])),
        ("basis", json!(["../Cargo.toml"])),
        ("acceptance", json!(" ")),
    ] {
        let mut invalid = tensor.clone();
        invalid["qualification_requirements"][0][key] = value;
        assert!(
            qualifications::validate_config(root, &invalid, &fixture_matrix()).is_err(),
            "{key}"
        );
    }
    tensor["qualification_requirements"][0]["claims"] = json!(["retained-run"]);
    tensor["evidence_claims"][0]["dimensions"] = json!(["contract"]);
    assert!(qualifications::validate_config(root, &tensor, &fixture_matrix()).is_err());
    tensor["qualification_requirements"] = json!([requirement(), requirement()]);
    assert!(qualifications::validate_config(root, &tensor, &fixture_matrix()).is_err());
}

#[test]
fn verified_candidate_scope_cannot_close_qualified_production_or_installed_scopes() {
    let mut tensor = fixture_tensor();
    tensor["evidence_claims"] = json!([
        claim(
            "historical-installed",
            "operational",
            &["execution", "contract"]
        ),
        claim("test-only-candidate", "verified", &["execution"]),
    ]);
    let mut candidate = requirement();
    candidate["id"] = json!("candidate-diagnosis");
    candidate["scope"] = json!("test-only/modal/bounded-candidate");
    candidate["target"] = json!("verified");
    candidate["claims"] = json!(["test-only-candidate"]);
    let mut production = requirement();
    production["id"] = json!("production-recovery");
    production["scope"] = json!("native/public-modal/heterogeneous-recovery");
    production["claims"] = json!(["test-only-candidate"]);
    tensor["qualification_requirements"] = json!([candidate, production, requirement()]);
    let evaluated = grade(&tensor, "covered");
    assert_eq!(evaluated["achieved_grade"], "operational");
    assert_eq!(evaluated["gap_steps"], 0);
    assert_eq!(evaluated["state"], "below_target");
    assert_eq!(evaluated["qualification_requirements"][0]["met"], true);
    assert_eq!(
        evaluated["qualification_requirements"][1]["achieved_grade"],
        "verified"
    );
    assert_eq!(evaluated["qualification_requirements"][1]["met"], false);
    assert_eq!(
        evaluated["qualification_requirements"][2]["achieved_grade"],
        "unassessed"
    );
    let rendered = super::markdown::render_markdown(&report(&tensor, "covered"));
    assert!(rendered.contains("test-only/modal/bounded-candidate"));
    assert!(rendered.contains("native/public-modal/heterogeneous-recovery"));
    assert!(rendered.contains("windows/installed/recovery"));
    assert_eq!(
        report(&tensor, "covered")["release_readiness"]["release_claim_allowed"],
        false
    );
}

#[test]
fn current_solver_scope_inventory_preserves_candidate_results_and_open_production_obligations() {
    let (root, tensor, topology, matrix) = current();
    let report = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    let candidates = qualifications::evaluate(&tensor, "runtime-engine-solver", "validation");
    for id in [
        "modal-normalized-candidate-research",
        "modal-wide-beam-candidate-research",
    ] {
        let scoped = candidates.iter().find(|s| s["id"] == id).unwrap();
        assert_eq!(scoped["achieved_grade"], "verified");
        assert_eq!(scoped["met"], true);
    }
    let baseline = qualifications::evaluate(&tensor, "runtime-engine-solver", "solver_execution");
    let research = tensor["evidence_claims"]
        .as_array()
        .unwrap()
        .iter()
        .find(|claim| claim["id"] == "modal-banded-inverse-grid-six-fixture-readback")
        .unwrap();
    assert_eq!(research["grade"], "verified");
    assert_eq!(research["paradigms"], json!(["validation"]));
    let production = baseline
        .iter()
        .find(|scope| scope["id"] == "modal-heterogeneous-production-recovery")
        .unwrap();
    assert_eq!(production["achieved_grade"], "unassessed");
    assert_eq!(production["claims"], json!([]));
    assert_eq!(
        baseline
            .iter()
            .find(|s| s["id"] == "modal-public-bounded-single-mode-baseline")
            .unwrap()["met"],
        true
    );
    let costs = qualifications::evaluate(&tensor, "runtime-engine-solver", "benchmark");
    let retained_cost = costs
        .iter()
        .find(|s| s["id"] == "modal-candidate-pipeline-local-cost")
        .unwrap();
    assert_eq!(retained_cost["achieved_grade"], "verified");
    assert_eq!(retained_cost["met"], true);
    let cost_claim = tensor["evidence_claims"]
        .as_array()
        .unwrap()
        .iter()
        .find(|claim| claim["id"] == "modal-normalized-grid-fresh-two-stage-pipeline-cost")
        .unwrap();
    assert_eq!(cost_claim["paradigms"], json!(["benchmark"]));
    assert!(cost_claim["files"].as_array().unwrap().contains(&json!(
        "reports/modal-banded-inverse-pipeline-cost-20261004.md"
    )));
    assert!(cost_claim["files"].as_array().unwrap().contains(&json!(
        "reports/modal-banded-ranked-policy-cost-20261004.md"
    )));
    assert!(cost_claim["files"].as_array().unwrap().contains(&json!(
        "reports/modal-banded-checked-order-handoff-20261004.md"
    )));
    assert!(research["files"].as_array().unwrap().contains(&json!(
        "workers/rust/crates/solver/src/modal_roundoff_banded_handoff_control_tests.rs"
    )));
    for file in [
        "workers/rust/crates/solver/src/modal_roundoff_banded_handoff_reassembly_tests.rs",
        "reports/modal-banded-handoff-request-reassembly-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_material_anchor_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_inward_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_inward_chart_control_tests.rs",
        "reports/modal-material-inward-chart-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_material_holdout_tests.rs",
        "reports/modal-material-holdout-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_material_construction_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_precision_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_internal_chart_control_tests.rs",
        "reports/modal-internal-chart-construction-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_material_givens_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_wide_qr.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_wide_givens.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_wide_givens_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_givens_control_tests.rs",
        "reports/modal-wide-givens-range-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_banded_grid.rs",
        "workers/rust/crates/solver/src/modal_roundoff_banded_grid_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_banded_grid_tests.rs",
        "reports/modal-banded-grid-construction-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_material_amplitude_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_qr_beam.rs",
        "workers/rust/crates/solver/src/modal_roundoff_qr_beam_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_rounded_beam_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_rounded_beam_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_rounded_beam_readback_tests.rs",
        "reports/modal-amplitude-rounded-beam-reliability-20261004.md",
        "workers/rust/crates/solver/src/modal_roundoff_grid_joint.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_joint_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_joint_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_joint_readback_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_joint_control_tests.rs",
        "reports/modal-physical-first-joint-reliability-20261005.md",
        "workers/rust/crates/solver/src/modal_roundoff_grid_coupled.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_coupled_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_coupled_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_coupled_control_tests.rs",
        "reports/modal-coupled-shape-selection-reliability-20261005.md",
        "workers/rust/crates/solver/src/modal_roundoff_grid_hybrid.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_hybrid_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_coupled_ablation_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_hybrid_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_hybrid_control_tests.rs",
        "reports/modal-legacy-first-hybrid-reliability-20261005.md",
        "workers/rust/crates/solver/src/modal_roundoff_grid_iterated_beam.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_iterated_beam_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_iterated_beam_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_iterated_beam_readback_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_iterated_beam_control_tests.rs",
        "reports/modal-breadth-iteration-reliability-20261005.md",
        "workers/rust/crates/solver/src/modal_roundoff_grid_pair_lattice.rs",
        "workers/rust/crates/solver/src/modal_roundoff_grid_pair_lattice_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_qr_lattice.rs",
        "workers/rust/crates/solver/src/modal_roundoff_qr_lattice_control_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_pair_lattice_tests.rs",
        "workers/rust/crates/solver/src/modal_roundoff_material_lattice_control_tests.rs",
        "reports/modal-bounded-lattice-reliability-20261005.md",
    ] {
        assert!(research["files"].as_array().unwrap().contains(&json!(file)));
    }
    let rebuilt = candidates
        .iter()
        .find(|scope| scope["id"] == "modal-independent-renumbered-assembly")
        .unwrap();
    assert_eq!(rebuilt["achieved_grade"], "verified");
    assert_eq!(rebuilt["met"], false);
    assert_eq!(
        rebuilt["claims"],
        json!(["modal-planar-request-reassembly-and-restoration"])
    );
    for (module, paradigm, ids) in [
        (
            "runtime-engine-solver",
            "solver_execution",
            vec![
                "modal-heterogeneous-production-recovery",
                "modal-public-cancellation-budget-replay",
            ],
        ),
        (
            "runtime-engine-solver",
            "validation",
            vec![
                "modal-production-physical-publication",
                "modal-production-multimode-recovery",
                "modal-independent-renumbered-assembly",
            ],
        ),
        (
            "runtime-engine-solver",
            "benchmark",
            vec!["modal-production-whole-pipeline-budget"],
        ),
        (
            "runtime-agent-cli",
            "solver_execution",
            vec!["modal-current-agent-production-journey"],
        ),
        (
            "sdk-headless",
            "sdk_headless",
            vec!["modal-current-headless-production-journey"],
        ),
    ] {
        let scoped = qualifications::evaluate(&tensor, module, paradigm);
        for id in ids {
            let obligation = scoped.iter().find(|s| s["id"] == id).unwrap();
            assert_eq!(obligation["met"], false, "{id}");
            assert_eq!(obligation["target_grade"], "qualified");
            if id == "modal-independent-renumbered-assembly" {
                assert_eq!(obligation["achieved_grade"], "verified");
            }
        }
        assert_eq!(
            report["cells"][module][paradigm]["evidence_grade"]["state"],
            "below_target"
        );
    }
    assert_eq!(report["release_readiness"]["release_claim_allowed"], false);
    assert_eq!(report["structural_ok"], true);
    assert_eq!(
        report["ok"], true,
        "recalibration must not silently enforce the release gate"
    );
}
