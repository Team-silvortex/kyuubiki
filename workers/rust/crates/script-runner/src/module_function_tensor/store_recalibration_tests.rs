use super::{build_tensor_report, qualifications, read_json, recalibration_tests};
use serde_json::{Value, json};
use std::path::PathBuf;

const SHARD: &str = "config/architecture/module-function-coverage-evidence/current-store-native-qualification-scopes.json";
const REQUIREMENTS: &str = "config/architecture/module-function-coverage-evidence/current-store-native-qualification-requirements.json";

fn current() -> (PathBuf, Value, Value, Value, Value) {
    let (root, tensor, topology, matrix) = recalibration_tests::current();
    let mut shard =
        read_json(&root, SHARD).expect("current Store/native scopes must be registered");
    let requirements =
        read_json(&root, REQUIREMENTS).expect("Store/native requirements must exist");
    for path in [SHARD, REQUIREMENTS] {
        assert!(
            tensor["evidence_includes"]
                .as_array()
                .unwrap()
                .contains(&json!(path))
        );
    }
    assert!(shard.get("qualification_requirements").is_none());
    shard["qualification_requirements"] = requirements["qualification_requirements"].clone();
    (root, tensor, topology, matrix, shard)
}

const RETAINED: &[&str] = &[
    "sdk-native-result-local-contract",
    "agent-native-result-local-recovery",
    "agent-unix-owned-process-local-recovery",
    "agent-bounded-pending-cancellation-local-recovery",
    "agent-package-cleanup-contention-local-recovery",
    "agent-supervised-package-fetch-local-recovery",
    "agent-large-download-restart-local-recovery",
    "agent-orphan-download-coordination-local-recovery",
    "agent-session-initialization-local-recovery",
    "agent-initialization-staging-local-recovery",
    "agent-initialization-io-failure-local-recovery",
    "agent-session-retirement-local-recovery",
    "agent-session-lifecycle-admission-local-recovery",
    "agent-generation-partial-cleanup-local-recovery",
    "agent-abandoned-generation-retry-local-recovery",
    "agent-cleanup-retry-interruption-local-recovery",
    "mac-linux-ssh-variant-deployment",
];

const INSTALLED: &str = "agent-unix-installed-isolation";
const NATIVE_TLS: &str = "agent-linux-variant-native-tls";
const QUALIFIED: &[&str] = &[INSTALLED, NATIVE_TLS];

const OPEN: &[&str] = &[
    "workbench-real-store-account-session",
    "workbench-real-store-authorized-download",
    "installer-public-signed-store-install",
    "workbench-pwdt-store-agent-journey",
    "agent-linux-arm64-variant-execution",
    "agent-windows-owned-process-isolation",
    "agent-isolation-whole-call-performance",
    "installer-project-operator-controlled-replacement",
    "headless-package-deployment-published-parity",
    "orchestra-store-project-package-supply",
    "installer-multiplatform-store-publication",
    "sdk-current-isolated-abi-qualification",
];

#[test]
fn cleanup_retry_interruption_proof_stays_independent_of_normal_retry() {
    let (_, mut tensor, _, _, shard) = current();
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        if claim["id"] == "agent-cleanup-retry-interruption-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &tensor,
            &shard,
            "agent-cleanup-retry-interruption-local-recovery"
        )["met"],
        false
    );
    for independent in [
        "agent-abandoned-generation-retry-local-recovery",
        "agent-generation-partial-cleanup-local-recovery",
        "agent-session-retirement-local-recovery",
    ] {
        assert_eq!(
            scope(&tensor, &shard, independent)["met"],
            true,
            "{independent}"
        );
    }
}

#[test]
fn both_native_tls_runs_reconcile_before_activating_the_exact_installed_library() {
    use kyuubiki_protocol::OPERATOR_DEPLOYMENT_CHUNK_BYTES;
    use std::collections::HashSet;

    let (root, tensor, _, _, shard) = current();
    let proof = read_json(
        &root,
        "releases/usability-evidence/current/native-tls-deployment-3.10.3.json",
    )
    .unwrap();
    let gui = read_json(
        &root,
        "releases/usability-evidence/current/installed-operator-gui-3.10.3.json",
    )
    .unwrap();
    let reference = gui["trials"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["trial"] == "operator-installed-HSQYco")
        .unwrap();
    assert_eq!(reference["transport"], "ssh-loopback");
    assert_eq!(proof["scope"], scope(&tensor, &shard, NATIVE_TLS)["scope"]);
    assert_eq!(proof["store_session"], false);
    assert_eq!(proof["input"], json!([2, 4, 8]));
    let bytes = proof["library_bytes"].as_u64().unwrap();
    assert_eq!(
        bytes,
        reference["independent_installer"]["entrypoint_size_bytes"]
    );
    let chunks = bytes.div_ceil(OPERATOR_DEPLOYMENT_CHUNK_BYTES as u64);
    let trials = proof["trials"].as_array().unwrap();
    assert_eq!(trials.len(), 2);
    let mut roots = HashSet::new();
    let mut instances = HashSet::new();
    for (index, trial) in trials.iter().enumerate() {
        assert_eq!(trial["trial"], index + 1);
        assert_eq!(trial["host_sources"], ["initial", "matched"][index]);
        assert_eq!(trial["host_test"]["status"], 0);
        let ca = trial["public_ca_pem_sha256"].as_str().unwrap();
        assert!(ca.len() == 64 && roots.insert(ca));
        let deploy = &trial["deploy"];
        let verify = &trial["verify"];
        let pin = &deploy["package"];
        assert_eq!(pin, &trials[0]["deploy"]["package"]);
        assert_eq!(pin, &verify["package"]);
        // The GUI staged a differently serialized manifest. Only the binary is shared.
        assert_ne!(pin["manifest_sha256"], reference["pin"]["manifest_sha256"]);
        assert_eq!(pin["manifest_sha256"].as_str().unwrap().len(), 64);
        assert_eq!(pin["package_id"], "operator.template.summary");
        assert_eq!(pin["package_version"], "0.1.0");
        let library = &pin["entrypoint_sha256"];
        assert_eq!(
            library,
            &reference["independent_installer"]["entrypoint_sha256"]
        );
        assert_eq!(library, &trial["installed_entrypoint_sha256"]);
        for (i, phase) in [deploy, verify].into_iter().enumerate() {
            assert_eq!(phase["phase"], ["deploy", "verify"][i]);
            assert_eq!(phase["controller"], json!(["macos", "aarch64"]));
            assert_eq!(phase["platform"], "linux-x86_64");
            assert_eq!(phase["scope"], "non_loopback");
            assert_eq!(phase["mode"], "tls_api_token");
            assert_eq!(phase["authenticated"], true);
            assert_eq!(phase["encrypted"], true);
            assert_eq!(
                phase["agent_sha256"],
                reference["baseline"][1]["executable_sha256"]
            );
            let pid = trial["host_pids"][i].as_u64().unwrap();
            let instance = phase["process"].as_str().unwrap();
            assert!(instance.starts_with(&format!("agent-instance-{pid}-")));
            assert!(instances.insert(instance));
            assert_eq!(
                phase["observations"]["plaintext_refusal"],
                "tls_fatal_decode_error"
            );
        }
        assert_eq!(deploy["initial"], "missing");
        assert_eq!(deploy["started"], 0);
        assert_eq!(deploy["commits"], 1);
        let lost = &deploy["observations"];
        assert_eq!(lost["source_reads"], chunks);
        assert_eq!(lost["fault"], "test_commit_response_lost");
        assert_eq!(lost["reconciled"], "installed_restart_required");
        assert_eq!(verify["initial"], "ready");
        assert_eq!(verify["started"], 1);
        assert_eq!(verify["commits"], 0);
        let result = &verify["observations"];
        assert_eq!(result["retired_token"], "cross_host_authentication_failed");
        assert_eq!(result["stale_process"], "deployment_agent_changed");
        assert_eq!(result["other_version"], "version_conflict");
        assert_eq!(&result["executed_sha256"], library);
        let expected: i64 = proof["input"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_i64().unwrap())
            .sum();
        assert_eq!(result["sum"], expected);
    }
}

#[test]
fn abandoned_retry_proof_does_not_promote_or_replace_partial_cleanup_proof() {
    let (_, mut tensor, _, _, shard) = current();
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        if claim["id"] == "agent-abandoned-generation-retry-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &tensor,
            &shard,
            "agent-abandoned-generation-retry-local-recovery"
        )["met"],
        false
    );
    for independent in [
        "agent-generation-partial-cleanup-local-recovery",
        "agent-session-retirement-local-recovery",
        "agent-session-lifecycle-admission-local-recovery",
    ] {
        assert_eq!(
            scope(&tensor, &shard, independent)["met"],
            true,
            "{independent}"
        );
    }
}

#[test]
fn generation_cleanup_proof_is_independent_of_session_retirement_and_admission() {
    let (_, mut tensor, _, _, shard) = current();
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        if claim["id"] == "agent-generation-partial-cleanup-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &tensor,
            &shard,
            "agent-generation-partial-cleanup-local-recovery"
        )["met"],
        false
    );
    for independent in [
        "agent-session-retirement-local-recovery",
        "agent-session-lifecycle-admission-local-recovery",
    ] {
        assert_eq!(
            scope(&tensor, &shard, independent)["met"],
            true,
            "{independent}"
        );
    }
}

fn scope(tensor: &Value, shard: &Value, id: &str) -> Value {
    let requirement = shard["qualification_requirements"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == id)
        .unwrap_or_else(|| panic!("missing current obligation {id}"));
    qualifications::evaluate(
        tensor,
        requirement["module_id"].as_str().unwrap(),
        requirement["paradigm"].as_str().unwrap(),
    )
    .into_iter()
    .find(|s| s["id"] == id)
    .unwrap()
}

#[test]
fn store_recalibration_records_bounded_proof_without_promoting_whole_journeys() {
    let (_, tensor, _, _, shard) = current();
    assert_eq!(
        shard["qualification_requirements"]
            .as_array()
            .unwrap()
            .len(),
        RETAINED.len() + OPEN.len() + QUALIFIED.len()
    );
    for id in RETAINED {
        let evidence = scope(&tensor, &shard, id);
        assert_eq!(evidence["achieved_grade"], "verified", "{id}");
        assert_eq!(evidence["target_grade"], "verified", "{id}");
        assert_eq!(evidence["met"], true, "{id}");
    }
    for id in QUALIFIED {
        let installed = scope(&tensor, &shard, id);
        assert_eq!(installed["target_grade"], "qualified", "{id}");
        assert_eq!(installed["achieved_grade"], "qualified", "{id}");
        assert_eq!(installed["met"], true, "{id}");
    }
    for id in OPEN {
        let evidence = scope(&tensor, &shard, id);
        assert_eq!(evidence["met"], false, "{id}");
        let grade = if matches!(
            *id,
            "agent-isolation-whole-call-performance"
                | "workbench-pwdt-store-agent-journey"
                | "sdk-current-isolated-abi-qualification"
        ) {
            "verified"
        } else {
            "unassessed"
        };
        assert_eq!(evidence["achieved_grade"], grade, "{id}");
    }
    for id in [
        "native-operator-result-identity-admission",
        "agent-native-operator-process-isolation",
    ] {
        let broad = tensor["evidence_claims"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["id"] == id)
            .unwrap();
        assert_eq!(broad["status"], "partial");
        assert_eq!(broad["grade"], "exercised");
    }
}

#[test]
fn current_installed_proof_is_required_and_scoped_to_its_own_journey() {
    let (_, tensor, _, _, shard) = current();
    for (claim_id, target, fallback) in [
        ("unix-installer-native-recovery-3103", INSTALLED, "verified"),
        (
            "mac-linux-installed-native-tls-3103",
            NATIVE_TLS,
            "verified",
        ),
        (
            "workbench-installed-template-recovery-3103",
            "workbench-pwdt-store-agent-journey",
            "unassessed",
        ),
        (
            "sdk-isolated-trusted-host-pair-3103",
            "sdk-current-isolated-abi-qualification",
            "unassessed",
        ),
    ] {
        let mut reduced = tensor.clone();
        let claim = reduced["evidence_claims"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|item| item["id"] == claim_id)
            .unwrap();
        claim["status"] = json!("partial");
        let remaining = scope(&reduced, &shard, target);
        assert_eq!(remaining["achieved_grade"], fallback, "{target}");
        assert_eq!(remaining["met"], false, "{target}");
        for other in OPEN.iter().chain(QUALIFIED).filter(|id| **id != target) {
            assert_eq!(
                scope(&reduced, &shard, other),
                scope(&tensor, &shard, other),
                "{other}"
            );
        }
    }
}

#[test]
fn store_recalibration_cannot_borrow_historical_or_other_transport_success() {
    let (_, mut tensor, _, _, shard) = current();
    let scoped_claims: Vec<_> = shard["evidence_claims"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["id"].clone())
        .collect();
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        if claim["status"] == "proven" && !scoped_claims.contains(&claim["id"]) {
            claim["grade"] = json!("operational");
        }
    }
    for id in OPEN {
        assert_eq!(scope(&tensor, &shard, id)["met"], false, "{id}");
    }
    let mut without_cleanup_contention = tensor.clone();
    for claim in without_cleanup_contention["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-package-cleanup-contention-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_cleanup_contention,
            &shard,
            "agent-package-cleanup-contention-local-recovery"
        )["met"],
        false,
        "TLS and pending cancellation evidence cannot replace stalled package cleanup proof"
    );
    assert_eq!(
        scope(
            &without_cleanup_contention,
            &shard,
            "agent-bounded-pending-cancellation-local-recovery"
        )["met"],
        true
    );
    let mut without_isolated_calls = tensor.clone();
    let mut without_orphan_coordination = tensor.clone();
    let mut without_initialization = tensor.clone();
    let mut without_staging = tensor.clone();
    let mut without_io_failure = tensor.clone();
    let mut without_retirement = tensor.clone();
    let mut without_admission = tensor.clone();
    for claim in without_admission["evidence_claims"].as_array_mut().unwrap() {
        if claim["id"] == "agent-session-lifecycle-admission-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_admission,
            &shard,
            "agent-session-lifecycle-admission-local-recovery"
        )["met"],
        false,
        "startup retirement proof cannot replace normal-close and admission protection"
    );
    assert_eq!(
        scope(
            &without_admission,
            &shard,
            "agent-session-retirement-local-recovery"
        )["met"],
        true
    );
    for claim in without_retirement["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-session-retirement-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_retirement,
            &shard,
            "agent-session-retirement-local-recovery"
        )["met"],
        false,
        "incomplete initialization and download recovery cannot prove partial completed-session removal"
    );
    assert_eq!(
        scope(
            &without_retirement,
            &shard,
            "agent-initialization-io-failure-local-recovery"
        )["met"],
        true
    );
    for claim in without_io_failure["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-initialization-io-failure-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_io_failure,
            &shard,
            "agent-initialization-io-failure-local-recovery"
        )["met"],
        false,
        "process termination proof cannot replace short-write and permission failure qualification"
    );
    assert_eq!(
        scope(
            &without_io_failure,
            &shard,
            "agent-initialization-staging-local-recovery"
        )["met"],
        true
    );
    for claim in without_staging["evidence_claims"].as_array_mut().unwrap() {
        if claim["id"] == "agent-initialization-staging-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_staging,
            &shard,
            "agent-initialization-staging-local-recovery"
        )["met"],
        false,
        "a committed initialization record cannot prove torn staging cleanup or no-replace publication"
    );
    assert_eq!(
        scope(
            &without_staging,
            &shard,
            "agent-session-initialization-local-recovery"
        )["met"],
        true
    );
    for claim in without_initialization["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-session-initialization-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_initialization,
            &shard,
            "agent-session-initialization-local-recovery"
        )["met"],
        false,
        "completed-session orphan recovery cannot prove partial initialization cleanup"
    );
    assert_eq!(
        scope(
            &without_initialization,
            &shard,
            "agent-orphan-download-coordination-local-recovery"
        )["met"],
        true
    );
    for claim in without_orphan_coordination["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-orphan-download-coordination-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_orphan_coordination,
            &shard,
            "agent-orphan-download-coordination-local-recovery"
        )["met"],
        false,
        "waiting for child exit before restart cannot prove suspended-orphan protection"
    );
    assert_eq!(
        scope(
            &without_orphan_coordination,
            &shard,
            "agent-large-download-restart-local-recovery"
        )["met"],
        true
    );
    let mut without_large_download = tensor.clone();
    for claim in without_large_download["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-large-download-restart-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_large_download,
            &shard,
            "agent-large-download-restart-local-recovery"
        )["met"],
        false,
        "partial metadata and injected files cannot prove real artifact restart recovery"
    );
    assert_eq!(
        scope(
            &without_large_download,
            &shard,
            "agent-supervised-package-fetch-local-recovery"
        )["met"],
        true
    );
    let mut without_supervised_fetch = tensor.clone();
    for claim in without_supervised_fetch["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "agent-supervised-package-fetch-source-regression" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_supervised_fetch,
            &shard,
            "agent-supervised-package-fetch-local-recovery"
        )["met"],
        false,
        "prompt cancellation acknowledgment alone cannot prove that download stopped"
    );
    assert_eq!(
        scope(
            &without_supervised_fetch,
            &shard,
            "agent-package-cleanup-contention-local-recovery"
        )["met"],
        true
    );
    for claim in without_isolated_calls["evidence_claims"]
        .as_array_mut()
        .unwrap()
    {
        if claim["id"] == "linux-native-isolation-whole-call-benchmark" {
            claim["status"] = json!("partial");
        }
    }
    assert_eq!(
        scope(
            &without_isolated_calls,
            &shard,
            "agent-isolation-whole-call-performance"
        )["achieved_grade"],
        "unassessed",
        "cold TLS frames cannot substitute for whole native isolated-call performance"
    );
    // Revoking the retained source test must reopen its own named obligation.
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        if scoped_claims.contains(&claim["id"]) {
            claim["status"] = json!("partial");
        }
    }
    for id in RETAINED {
        assert_eq!(scope(&tensor, &shard, id)["met"], false, "{id}");
    }
    assert_eq!(
        scope(&tensor, &shard, NATIVE_TLS)["achieved_grade"],
        "unassessed",
        "TLS deployment cannot borrow verified SSH or local gateway evidence"
    );
    assert_eq!(
        scope(&tensor, &shard, "agent-isolation-whole-call-performance")["achieved_grade"],
        "unassessed",
        "whole-call isolation cannot borrow old resident-host or solver-node timing"
    );
    assert_eq!(
        scope(&tensor, &shard, "agent-unix-installed-isolation")["achieved_grade"],
        "unassessed",
        "installed recovery cannot borrow source tests or successful deployment"
    );
}

#[test]
fn store_recalibration_exposes_scopes_without_changing_release_policy_or_old_claims() {
    let (root, tensor, topology, matrix, shard) = current();
    let mut baseline = tensor.clone();
    for key in [
        "evidence_claims",
        "qualification_requirements",
        "cell_requirements",
    ] {
        baseline[key]
            .as_array_mut()
            .unwrap()
            .retain(|entry| !shard[key].as_array().unwrap().contains(entry));
    }
    let before = build_tensor_report(&root, &baseline, &topology, &matrix).unwrap();
    let after = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    assert_eq!(before["axes"], after["axes"]);
    assert_eq!(before["release_profile"], after["release_profile"]);
    assert_eq!(
        before["evidence_grade_policy"],
        after["evidence_grade_policy"]
    );
    assert_eq!(
        after["evidence_claims"].as_array().unwrap().len(),
        before["evidence_claims"].as_array().unwrap().len()
            + shard["evidence_claims"].as_array().unwrap().len()
    );
    for old in before["evidence_claims"].as_array().unwrap() {
        assert!(after["evidence_claims"].as_array().unwrap().contains(old));
    }
    for requirement in shard["qualification_requirements"].as_array().unwrap() {
        if OPEN.contains(&requirement["id"].as_str().unwrap()) {
            assert_eq!(
                after["cells"][requirement["module_id"].as_str().unwrap()]
                    [requirement["paradigm"].as_str().unwrap()]["evidence_grade"]["state"],
                "below_target"
            );
        }
    }
    assert_eq!(after["structural_ok"], true);
    assert_eq!(
        after["ok"], true,
        "advisory is not an enforced release gate"
    );
    assert_eq!(after["release_readiness"]["release_claim_allowed"], false);
    let rendered = super::markdown::render_markdown(&after);
    for id in RETAINED.iter().chain(OPEN).chain(QUALIFIED) {
        assert!(
            rendered.contains(scope(&tensor, &shard, id)["scope"].as_str().unwrap()),
            "{id}"
        );
    }
}
