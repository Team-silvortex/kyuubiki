use super::includes::load_tensor_with_includes;
use super::{
    MATRIX_PATH, RunnerResult, SCHEMA_VERSION, TOPOLOGY_PATH, build_tensor_report,
    derive_evidence_aware_gap, derive_gap, validate_runtime_api_client_requirements,
    validate_tensor_config,
};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use std::{fs, path::Path, path::PathBuf};

pub(super) fn run_self_test() -> RunnerResult<()> {
    if derive_gap("covered", true) != "ok"
        || derive_gap("partial", true) != "weak"
        || derive_gap("planned", true) != "required_gap"
    {
        return Err("self-test gap derivation failed".to_string());
    }
    let weak = derive_evidence_aware_gap(
        "covered",
        true,
        &json!({ "test_command_count": 0, "contract_evidence_count": 0 }),
    );
    let ok = derive_evidence_aware_gap(
        "covered",
        true,
        &json!({ "test_command_count": 1, "contract_evidence_count": 0 }),
    );
    if weak != "weak_evidence" || ok != "ok" {
        return Err("self-test evidence-aware gap derivation failed".to_string());
    }

    self_test_runtime_api_client_requirements()?;
    let topology = fixture_topology();
    let matrix = fixture_matrix();
    let tensor = fixture_tensor();
    validate_tensor_config(Path::new("."), &tensor, &topology, &matrix)?;
    let report = build_tensor_report(Path::new("."), &tensor, &topology, &matrix)?;
    if report.get("blocking_gap_count").and_then(Value::as_u64) != Some(0)
        || report
            .pointer("/module_summary/engine/counts/weak")
            .and_then(Value::as_u64)
            != Some(1)
        || report
            .pointer("/cells/engine/solver_execution/evidence_depth/test_command_count")
            .and_then(Value::as_u64)
            != Some(2)
        || report
            .get("evidence_grade_gap_count")
            .and_then(Value::as_u64)
            != Some(1)
        || report
            .pointer("/cells/engine/solver_execution/evidence_grade/achieved_grade")
            .and_then(Value::as_str)
            != Some("declared")
    {
        return Err("self-test report derivation failed".to_string());
    }
    self_test_evidence_include_loader()?;
    Ok(())
}

fn self_test_runtime_api_client_requirements() -> RunnerResult<()> {
    let surface = json!({
        "runtime_api": {
            "contract_families": [{
                "id": "frontend-runtime-api",
                "client_surfaces": ["shell"]
            }]
        }
    });
    let mut matrix = json!({
        "required_by_module": {"shell": []},
        "cells": {"shell": {"runtime_api": "covered"}}
    });
    let module_ids = BTreeSet::from(["shell".to_string()]);
    if validate_runtime_api_client_requirements(&surface, &matrix, &module_ids).is_ok() {
        return Err("runtime API clients must not remain optional".to_string());
    }
    matrix["required_by_module"]["shell"] = json!(["runtime_api"]);
    validate_runtime_api_client_requirements(&surface, &matrix, &module_ids)
}

fn self_test_evidence_include_loader() -> RunnerResult<()> {
    let root = temp_root("kyuubiki_tensor_include_self_test")?;
    fs::write(root.join("evidence.txt"), "included_anchor\n")
        .map_err(|error| format!("failed to write include evidence: {error}"))?;
    fs::write(
        root.join("include.json"),
        serde_json::to_string_pretty(&json!({
            "schema_version": "kyuubiki.module-function-coverage-evidence/v2",
            "paradigm_contract_evidence": {
                "solver_execution": [{
                    "id": "included-contract",
                    "modules": ["engine"],
                    "files": ["evidence.txt"],
                    "required_text": ["included_anchor"]
                }]
            },
            "evidence_claims": [],
            "cell_requirements": []
        }))
        .map_err(|error| format!("failed to render include fixture: {error}"))?,
    )
    .map_err(|error| format!("failed to write include fixture: {error}"))?;
    let mut tensor = fixture_tensor();
    tensor["evidence_includes"] = json!(["include.json"]);
    let loaded = load_tensor_with_includes(&root, tensor)?;
    validate_tensor_config(&root, &loaded, &fixture_topology(), &fixture_matrix())?;
    let evidence = loaded
        .pointer("/paradigm_contract_evidence/solver_execution/0/id")
        .and_then(Value::as_str);
    let result = if evidence == Some("included-contract") {
        Ok(())
    } else {
        Err("self-test evidence include was not merged".to_string())
    };
    let _ = fs::remove_dir_all(root);
    result
}

fn temp_root(prefix: &str) -> RunnerResult<PathBuf> {
    let mut root = std::env::temp_dir();
    root.push(format!(
        "{}_{}_{}",
        prefix,
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|error| format!("clock error: {error}"))?
            .as_nanos()
    ));
    fs::create_dir_all(&root).map_err(|error| format!("failed to create temp root: {error}"))?;
    Ok(root)
}

pub(super) fn fixture_topology() -> Value {
    json!({
        "benchmark_lanes": { "runtime_solver": "r" },
        "security_lanes": { "data_contract": "d" },
        "lane_test_plan": {
            "benchmark": { "runtime_solver": [{ "id": "rt", "command": "make test-rust", "scope": "local" }] },
            "security": { "data_contract": [{ "id": "schema", "command": "make architecture-check", "scope": "release" }] }
        },
        "modules": [{
            "id": "engine",
            "layer": "runtime_data_plane",
            "benchmark_lanes": ["runtime_solver"],
            "security_lanes": ["data_contract"]
        }]
    })
}

pub(super) fn fixture_matrix() -> Value {
    json!({
        "paradigms": { "solver_execution": "s" },
        "required_by_module": { "engine": ["solver_execution"] },
        "cells": { "engine": { "solver_execution": "partial" } }
    })
}

pub(super) fn fixture_tensor() -> Value {
    json!({
        "schema_version": SCHEMA_VERSION,
        "topology": TOPOLOGY_PATH,
        "matrix": MATRIX_PATH,
        "depth_axes": { "required": "r", "status": "s" },
        "release_profile": {
            "id": "test-release",
            "current_checkpoint": "test",
            "target_release": "test",
            "gate_mode": "advisory",
            "enforce_from": "later",
            "required_target_met_percent": 100.0,
            "criticality_order": ["p0", "p1", "p2"],
            "paradigm_criticality": {"solver_execution": "p0"},
            "cell_criticality_overrides": [],
            "external_gates": []
        },
        "evidence_grade_policy": {
            "gate_mode": "advisory",
            "weakest_limit": 10,
            "levels": [
                {"id": "unassessed", "score": 0, "description": "none"},
                {"id": "declared", "score": 20, "description": "declared"},
                {"id": "exercised", "score": 40, "description": "exercised"},
                {"id": "verified", "score": 60, "description": "verified"},
                {"id": "qualified", "score": 80, "description": "qualified"},
                {"id": "operational", "score": 100, "description": "operational"}
            ],
            "targets": {"solver_execution": "qualified"},
            "priority_weights": {"solver_execution": 90},
            "cell_overrides": []
        },
        "maturity_policy": {
            "solver_execution": ["execution", "contract"]
        },
        "cell_requirements": [],
        "evidence_claims": [],
        "paradigm_lanes": {
            "solver_execution": {
                "benchmark": ["runtime_solver"],
                "security": ["data_contract"]
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::super::{contract_evidence_for, derive_evidence_aware_gap, derive_gap};
    use super::*;
    use serde_json::json;

    #[test]
    fn evidence_contracts_and_maturity_claims_accept_checkout_line_endings_only() {
        let root = temp_root("kyuubiki_tensor_line_endings").unwrap();
        let result = (|| -> RunnerResult<()> {
            let entry = json!({
                "id": "line-ending-evidence", "modules": ["engine"],
                "paradigms": ["solver_execution"], "status": "proven", "grade": "verified",
                "dimensions": ["contract"], "files": ["evidence.txt"],
                "required_text": ["adds\nbackend tests, not new backend production behavior"]
            });
            for contract in [true, false] {
                let mut tensor = fixture_tensor();
                if contract {
                    tensor["paradigm_contract_evidence"] =
                        json!({"solver_execution": [entry.clone()]});
                } else {
                    tensor["evidence_claims"] = json!([entry.clone()]);
                }
                // JSON also follows the checkout policy; escaped anchor newlines do not.
                fs::write(
                    root.join("tensor.json"),
                    serde_json::to_string_pretty(&tensor)
                        .unwrap()
                        .replace('\n', "\r\n"),
                )
                .unwrap();
                let tensor = super::super::read_json(&root, "tensor.json")?;
                for text in [
                    "header\nadds\nbackend tests, not new backend production behavior\n",
                    "header\r\nadds\r\nbackend tests, not new backend production behavior\r\n",
                    "header\nadds\r\nbackend tests, not new backend production behavior\n",
                ] {
                    fs::write(root.join("evidence.txt"), text).unwrap();
                    validate_tensor_config(&root, &tensor, &fixture_topology(), &fixture_matrix())?;
                }
                for text in [
                    "adds backend tests, not new backend production behavior",
                    "adds\r\nbackend tests, new backend production behavior",
                    "adds\rbackend tests, not new backend production behavior",
                ] {
                    fs::write(root.join("evidence.txt"), text).unwrap();
                    let error = validate_tensor_config(
                        &root,
                        &tensor,
                        &fixture_topology(),
                        &fixture_matrix(),
                    )
                    .expect_err("line-ending normalization must not weaken evidence checks");
                    assert!(error.contains("evidence bundle missing"), "{error}");
                }
            }
            Ok(())
        })();
        fs::remove_dir_all(root).unwrap();
        result.unwrap();
    }

    #[test]
    fn pinned_receipts_ignore_checkout_newlines_but_not_changed_values_or_scope() {
        use sha2::{Digest, Sha256};
        let mut tensor = fixture_tensor();
        let receipt = serde_json::to_string_pretty(&json!({
            "schema_version": "kyuubiki.scoped-evidence/v1",
            "claim_id": "observed", "qualification_id": "trial",
            "module_id": "engine", "paradigm": "solver_execution",
            "dimension": "execution", "scope": "native/one",
            "grade": "verified", "jobs": 12
        }))
        .unwrap();
        tensor["evidence_claims"] = json!([{
            "id": "observed", "modules": ["engine"], "paradigms": ["solver_execution"],
            "dimensions": ["execution"], "status": "proven", "grade": "verified",
            "files": ["record.json"], "required_text": ["scoped-evidence"],
            "retained_receipt": {"path": "record.json",
                "sha256": format!("{:x}", Sha256::digest(receipt.as_bytes()))}
        }]);
        tensor["qualification_requirements"] = json!([{
            "id": "trial", "module_id": "engine", "paradigm": "solver_execution",
            "dimension": "execution", "scope": "native/one", "target": "verified",
            "basis": ["record.json"], "claims": ["observed"], "acceptance": "Check all jobs."
        }]);
        let root = temp_root("kyuubiki_pinned_text").unwrap();
        let path = root.join("record.json");
        let check = |config: &serde_json::Value| {
            validate_tensor_config(&root, config, &fixture_topology(), &fixture_matrix())
        };
        let result = (|| -> RunnerResult<()> {
            for content in [receipt.clone(), receipt.replace('\n', "\r\n")] {
                fs::write(&path, content).unwrap();
                check(&tensor)?;
            }
            fs::write(&path, receipt.replace("\"jobs\": 12", "\"jobs\": 13")).unwrap();
            assert!(check(&tensor).unwrap_err().contains("digest mismatch"));
            fs::write(&path, receipt).unwrap();
            tensor["qualification_requirements"][0]["scope"] = json!("native/two");
            assert!(
                check(&tensor)
                    .unwrap_err()
                    .contains("exactly one named scope")
            );
            Ok(())
        })();
        fs::remove_dir_all(root).unwrap();
        result.unwrap();
    }

    #[test]
    fn derives_required_and_optional_gaps() {
        assert_eq!(derive_gap("partial", true), "weak");
        assert_eq!(derive_gap("partial", false), "watch");
    }

    #[test]
    fn covered_required_without_evidence_is_weak() {
        assert_eq!(
            derive_evidence_aware_gap(
                "covered",
                true,
                &json!({"test_command_count": 0, "contract_evidence_count": 0})
            ),
            "weak_evidence"
        );
    }

    #[test]
    fn contract_evidence_is_scoped_to_the_exact_module() {
        let tensor = json!({
            "paradigm_contract_evidence": {
                "validation": [{
                    "id": "engine-validation",
                    "modules": ["engine"],
                    "files": ["docs/example.md"]
                }]
            }
        });
        assert_eq!(
            contract_evidence_for(&tensor, "engine", "validation").len(),
            1
        );
        assert!(contract_evidence_for(&tensor, "shell", "validation").is_empty());
    }
}
