use super::{build_tensor_report, markdown, qualifications, recalibration_tests::current};
use serde_json::{Value, json};

const GUI: &str = "gui_automation";

fn scenario(tensor: &Value, owner: &str, paradigm: &str, id: &str) -> Value {
    qualifications::evaluate(tensor, owner, paradigm)
        .into_iter()
        .find(|requirement| requirement["id"] == id)
        .unwrap_or_else(|| panic!("missing {owner}/{paradigm}/{id}"))
}

#[test]
fn desktop_registration_includes_each_suite_file_and_required_assertion() {
    let (root, tensor, _, _) = current();
    let manifest =
        super::read_json(&root, "config/architecture/desktop-ui-validation.json").unwrap();
    let desktop = tensor["paradigm_contract_evidence"]["validation"]
        .as_array()
        .unwrap()
        .iter()
        .find(|entry| entry["id"] == "desktop-ui-validation-contract")
        .unwrap();
    let files = desktop["files"].as_array().unwrap();
    for file in manifest["test_files"].as_array().unwrap() {
        assert!(files.contains(file), "missing desktop source {file}");
    }
    let anchors = desktop["required_text"].as_array().unwrap();
    for assertion in manifest["required_assertions"].as_array().unwrap() {
        assert!(
            anchors.contains(&assertion["label"]),
            "missing desktop assertion {}",
            assertion["id"]
        );
    }
    let duplicate = json!({"files": [files[0], files[0]]});
    assert!(
        super::maturity::validate_file_evidence(&root, &duplicate, "desktop")
            .unwrap_err()
            .contains("duplicate evidence file")
    );
}

#[test]
fn usability_gate_tracks_both_release_lines_and_the_actual_policy_decision() {
    let (root, tensor, _, _) = current();
    let profile = &tensor["release_profile"];
    let gate = profile["external_gates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|gate| gate["id"] == "usability-release-claim")
        .expect("Daji requires the usability decision, not just any external gate");
    let path = "config/architecture/usability-release-gate.json";
    assert_eq!(gate["path"], path);
    assert_eq!(gate["criticality"], "p0");
    assert_eq!(gate["pointer"], "/policy/release_claim_allowed");
    assert_eq!(gate["expected"], true);
    let source = super::read_json(&root, path).unwrap();
    for pointer in ["/baseline_release", "/target_release"] {
        assert!(
            gate["release_line_pointers"]
                .as_array()
                .unwrap()
                .contains(&json!(pointer))
        );
        assert_eq!(source.pointer(pointer), Some(&profile["target_release"]));
    }
}

#[test]
fn gui_hosts_are_required_and_do_not_inherit_headless_or_product_grades() {
    let (root, tensor, topology, matrix) = current();
    let report = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    for (host, positive) in [
        ("hub-shell", "hub-lese-local-grant"),
        ("desktop-shared-ui", "desktop-lese-scoped-visit"),
        ("installer-shell", "installer-lese-local-readiness"),
        ("workbench-shell", "workbench-lese-stand-readback"),
        ("workbench-shell", "workbench-pwdt-local-recipes"),
        ("workbench-shell", "workbench-lese-pending-model"),
    ] {
        let cell = &report["cells"][host][GUI];
        assert_eq!(cell["required"], true, "{host}");
        assert_eq!(cell["evidence_grade"]["target_grade"], "qualified");
        for dimension in [
            "contract",
            "execution",
            "security",
            "ux_closure",
            "recovery",
        ] {
            assert!(
                cell["maturity_evidence"]["required_dimensions"]
                    .as_array()
                    .unwrap()
                    .contains(&json!(dimension)),
                "{host}/{dimension}"
            );
        }
        assert_eq!(
            scenario(&tensor, host, GUI, positive)["met"],
            true,
            "{positive}"
        );
    }
    assert_eq!(tensor["release_profile"]["paradigm_criticality"][GUI], "p0");
    for non_gui in [
        "sdk-headless",
        "runtime-agent-cli",
        "orchestra-control-plane",
        "verification-evidence",
    ] {
        assert_eq!(report["cells"][non_gui][GUI]["required"], false);
    }
    assert_eq!(
        report["cells"]["verification-evidence"][GUI]["status"],
        "covered"
    );
    let cal = &report["evidence_grade_calibration"];
    // Both projections must conserve the same required cells, even with optional coverage.
    for axis in ["by_module", "by_paradigm"] {
        for key in [
            "required_cell_count",
            "target_met_count",
            "scope_requirement_count",
            "scope_requirement_gap_count",
            "scope_only_gap_count",
            "grade_only_gap_count",
            "combined_gap_count",
            "not_ready_count",
            "required_dimension_count",
            "dimension_gap_count",
        ] {
            let sum: u64 = cal[axis]
                .as_object()
                .unwrap()
                .values()
                .map(|row| row[key].as_u64().unwrap())
                .sum();
            assert_eq!(sum, cal[key].as_u64().unwrap(), "{axis}/{key}");
        }
    }
    for (key, total) in [
        ("required_cell_count", "required_dimension_count"),
        ("below_target_count", "dimension_gap_count"),
        ("scope_requirement_count", "scope_requirement_count"),
        ("scope_requirement_gap_count", "scope_requirement_gap_count"),
    ] {
        let sum: u64 = cal["by_dimension"]
            .as_object()
            .unwrap()
            .values()
            .map(|row| row[key].as_u64().unwrap())
            .sum();
        assert_eq!(cal[total], sum, "by_dimension/{key}");
    }
    let accounted: u64 = [
        "target_met_count",
        "scope_only_gap_count",
        "grade_only_gap_count",
        "combined_gap_count",
        "not_ready_count",
    ]
    .iter()
    .map(|key| cal[*key].as_u64().unwrap())
    .sum();
    assert_eq!(cal["required_cell_count"], accounted);
    let output = markdown::render_markdown(&report);
    let gui = &cal["by_paradigm"][GUI];
    assert!(output.contains(&format!(
        "| `gui_automation` | {}/{} |",
        gui["target_met_count"], gui["required_cell_count"]
    )));
}

#[test]
fn each_installed_journey_has_its_own_scope_and_grade() {
    let (_, tensor, _, _) = current();
    for (owner, id, proof, dimension) in [
        (
            "hub-shell",
            "hub-lese-installed-provider",
            "hub-installed-lese-provider-3106",
            "execution",
        ),
        (
            "workbench-shell",
            "workbench-lese-signed-takeover",
            "workbench-installed-lese-signed-takeover-3106",
            "ux_closure",
        ),
        (
            "installer-shell",
            "installer-lese-remote-readiness",
            "installer-installed-lese-remote-3103",
            "execution",
        ),
        (
            "desktop-shared-ui",
            "desktop-lese-restart-reconcile",
            "desktop-installed-lese-reconcile-3103",
            "recovery",
        ),
        (
            "workbench-shell",
            "workbench-lese-pending-write",
            "workbench-installed-lese-held-write-3103",
            "recovery",
        ),
    ] {
        let row = scenario(&tensor, owner, GUI, id);
        assert_eq!(row["claims"], json!([proof]));
        assert_eq!(row["achieved_grade"], "qualified");
        assert_eq!(row["target_grade"], "qualified");
        assert_eq!(row["met"], true);
        let mut reduced = tensor.clone();
        let claim = reduced["evidence_claims"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|c| c["id"] == proof)
            .unwrap();
        assert_eq!(claim["dimensions"], json!([dimension]));
        assert_eq!(claim["modules"], json!([owner]));
        claim["grade"] = json!("verified");
        assert_eq!(scenario(&reduced, owner, GUI, id)["met"], false, "{proof}");
    }
}

#[test]
fn local_success_never_substitutes_for_a_distinct_missing_acceptance() {
    let (_, mut tensor, _, _) = current();
    for scope in tensor["qualification_requirements"].as_array_mut().unwrap() {
        if scope["id"] == "hub-lese-installed-provider"
            || scope["id"] == "workbench-lese-signed-takeover"
            || scope["id"] == "installer-lese-remote-readiness"
            || scope["id"] == "desktop-lese-restart-reconcile"
            || scope["id"] == "workbench-lese-pending-write"
        {
            scope["claims"] = json!([]);
        }
    }
    // Raise all local grades, even on the same dimension. Only a named binding counts.
    for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
        claim["grade"] = json!("operational");
    }
    for (owner, paradigm, id) in [
        ("hub-shell", GUI, "hub-lese-installed-provider"),
        ("hub-shell", GUI, "hub-lese-cold-model-resume"),
        ("installer-shell", GUI, "installer-lese-inspection-retry"),
        ("workbench-shell", GUI, "workbench-lese-signed-takeover"),
        ("desktop-shared-ui", GUI, "desktop-lese-restart-reconcile"),
        ("installer-shell", GUI, "installer-lese-remote-readiness"),
        ("workbench-shell", GUI, "workbench-lese-pending-write"),
        ("hub-shell", "security", "hub-credential-installed-relaunch"),
        (
            "verification-evidence",
            "benchmark",
            "benchmark-current-one-million-catalog",
        ),
        (
            "runtime-protocol",
            "sdk_operator",
            "protocol-worker-package-end-to-end",
        ),
        (
            "workbench-shell",
            "sdk_headless",
            "workbench-headless-cross-language",
        ),
    ] {
        let requirement = scenario(&tensor, owner, paradigm, id);
        assert_eq!(requirement["target_grade"], "qualified", "{id}");
        assert_eq!(requirement["claims"], json!([]), "{id}");
        assert_eq!(requirement["met"], false, "{id}");
    }
    let sdk = scenario(
        &tensor,
        "sdk-headless",
        "runtime_api",
        "headless-runtime-api-current-suites",
    );
    assert_eq!(sdk["target_grade"], "verified");
    assert_eq!(sdk["claims"], json!(["headless-runtime-api-live-3103"]));
    assert_eq!(sdk["met"], true);
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|c| c["id"] == "headless-runtime-api-live-3103")
        .unwrap()["status"] = json!("partial");
    assert_eq!(
        scenario(
            &tensor,
            "sdk-headless",
            "runtime_api",
            "headless-runtime-api-current-suites"
        )["met"],
        false,
        "neither installed caller proof nor the retained legacy report replaces this run"
    );
}

#[test]
fn revoking_local_proofs_reopens_only_their_scoped_obligations() {
    let (root, mut tensor, topology, matrix) = current();
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|c| c["id"] == "workbench-installed-lese-held-write-3103")
        .unwrap()["status"] = json!("partial");
    let proofs = [
        (
            "workbench-shell",
            GUI,
            "workbench-lese-pending-model",
            "recovery",
        ),
        (
            "workbench-shell",
            "sdk_headless",
            "workbench-headless-portable-rust",
            "execution",
        ),
        (
            "runtime-protocol",
            "sdk_operator",
            "protocol-worker-package-admission",
            "security",
        ),
    ];
    for (owner, paradigm, id, _) in proofs {
        let verified = scenario(&tensor, owner, paradigm, id);
        assert_eq!(verified["met"], true, "{id}");
        for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
            if verified["claims"]
                .as_array()
                .unwrap()
                .contains(&claim["id"])
            {
                claim["status"] = json!("partial");
            }
        }
        assert_eq!(scenario(&tensor, owner, paradigm, id)["met"], false);
    }
    // Other runs still cover the dimension, but cannot satisfy the revoked scope.
    // Isolate the held-write candidate even as more independent runs are registered.
    let independent = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    let candidate = "workbench-lese-held-write-candidate";
    let has = |row: &Value, field: &str, value: &str| {
        row[field].as_array().unwrap().iter().any(|v| v == value)
    };
    for (paradigm, dimension, proof) in [
        (GUI, "recovery", "workbench-harness-optical-continuity"),
        (
            "sdk_headless",
            "execution",
            "workbench-four-client-receipts",
        ),
    ] {
        let evidence = &independent["cells"]["workbench-shell"][paradigm]["maturity_evidence"];
        assert!(
            has(evidence, "present_dimensions", dimension),
            "{dimension}"
        );
        let mut found = false;
        for claim in tensor["evidence_claims"].as_array_mut().unwrap() {
            if claim["status"] == "proven"
                && claim["id"] != candidate
                && has(claim, "modules", "workbench-shell")
                && has(claim, "paradigms", paradigm)
                && has(claim, "dimensions", dimension)
            {
                found |= claim["id"] == proof;
                claim["status"] = json!("partial");
            }
        }
        assert!(found, "missing independent proof {proof}");
    }
    let with_write = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    let missing =
        &with_write["cells"]["workbench-shell"][GUI]["maturity_evidence"]["missing_dimensions"];
    assert!(!missing.as_array().unwrap().contains(&json!("recovery")));
    assert_eq!(
        scenario(
            &tensor,
            "workbench-shell",
            GUI,
            "workbench-lese-pending-write"
        )["met"],
        false,
        "a candidate receipt is not installed recovery"
    );
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|claim| claim["id"] == candidate)
        .unwrap()["status"] = json!("partial");
    let report = build_tensor_report(&root, &tensor, &topology, &matrix).unwrap();
    for (owner, paradigm, _, dimension) in proofs {
        let cell = &report["cells"][owner][paradigm];
        assert!(
            cell["maturity_evidence"]["missing_dimensions"]
                .as_array()
                .unwrap()
                .contains(&json!(dimension)),
            "{owner}/{paradigm}/{dimension}"
        );
    }
    assert_eq!(
        scenario(
            &tensor,
            "workbench-shell",
            GUI,
            "workbench-lese-stand-readback"
        )["met"],
        true
    );
}
