use super::{qualifications, read_json, recalibration_tests::current};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeSet, fs};

const REPORT: &str = "releases/usability-evidence/current/installed-sdk-study-3.10.3.json";

fn scope(tensor: &Value, language: &str) -> Value {
    let id = format!("{language}-headless-installed-research");
    qualifications::evaluate(tensor, "sdk-headless", "sdk_headless")
        .into_iter()
        .find(|row| row["id"] == id)
        .unwrap()
}

#[test]
fn installed_journeys_require_their_own_linux_proof() {
    let (_, tensor, _, _) = current();
    for (owner, other) in [("python", "elixir"), ("elixir", "python")] {
        let expected = format!("{owner}-installed-research-linux-3103");
        let journey = scope(&tensor, owner);
        assert_eq!(journey["target_grade"], "operational");
        assert_eq!(journey["claims"], json!([expected]));
        assert_eq!(journey["met"], true);
        let mut without = tensor.clone();
        without["evidence_claims"]
            .as_array_mut()
            .unwrap()
            .retain(|c| c["id"] != expected);
        assert_eq!(scope(&without, owner)["met"], false);
        assert_eq!(scope(&without, other)["met"], true);
    }
}

#[test]
fn interrupted_pilot_requires_distinct_installed_hosts_and_unresolved_second_jobs() {
    let (root, mut tensor, _, _) = current();
    let summary = read_json(
        &root,
        "releases/usability-evidence/current/cold-cantilever-3.10.3.json",
    )
    .unwrap();
    let pins = read_json(&root, "config/lab-cantilever-runtime-candidates.json").unwrap();
    let raw = "evidence/lab-cantilever/cold-pair-3.10.3-20261223.tar.gz";
    assert_eq!(summary["raw"]["file"], raw);
    let hash = Sha256::digest(fs::read(root.join(raw)).unwrap());
    assert_eq!(digest(&summary["raw"], "sha256"), format!("{hash:x}"));
    let mut runs = BTreeSet::new();
    for (host, platform, method) in [
        ("mac", "macos-arm64", "proc_pidpath"),
        ("linux", "linux-x86_64", "proc_pid_exe"),
    ] {
        let proof = &summary[host];
        let pin = &pins["candidates"][platform];
        assert_eq!(proof["platform"], platform);
        assert_eq!(proof["activation"]["generation"], 1);
        assert_eq!(proof["activation"]["version"], pin["version"]);
        assert_eq!(proof["activation"]["previous_version"], Value::Null);
        assert_eq!(proof["image"]["source"], method);
        assert_eq!(proof["restart"]["source"], method);
        assert_ne!(proof["image"]["pid"], proof["restart"]["pid"]);
        assert_eq!(
            digest(&proof["image"], "sha256"),
            digest(&proof["restart"], "sha256")
        );
        for key in ["manifest_sha256", "sdk_example_sha256"] {
            assert_eq!(digest(proof, key), digest(pin, key));
        }
        assert_eq!(
            digest(pin, "sdk_definition_sha256"),
            digest(&summary, "sdk_definition_sha256")
        );
        assert!(runs.insert(proof["run_id"].as_str().unwrap()));
        let drills = proof["drills"].as_array().unwrap();
        assert_eq!(drills.len(), 3);
        for (trial, mode) in drills
            .iter()
            .zip(["lost_reply", "client_disconnect", "agent_stop"])
        {
            assert_eq!(trial["scenario"], mode);
            let id = trial["run_id"].as_str().unwrap();
            assert!(runs.insert(id));
            assert_eq!(
                trial["at"],
                if mode == "lost_reply" {
                    "terminal_result"
                } else {
                    "heartbeat"
                }
            );
            assert_eq!(
                trial["forwarded_jobs"],
                json!([format!("{id}-T3-F1"), format!("{id}-T3-F2")])
            );
            assert_eq!(
                trial["observed"],
                json!([
                    "verified",
                    "outcome_unknown",
                    "not_started",
                    "not_started",
                    "not_started",
                    "not_started"
                ])
            );
        }
    }
    assert_ne!(summary["mac"]["agent_id"], summary["linux"]["agent_id"]);
    assert_eq!(summary["comparison"]["passed"], true);
    assert_eq!(summary["comparison"]["positions"], 18);
    assert_eq!(summary["comparison"]["mechanical_values"], 18);
    let scenario = |tensor: &Value, module: &str, paradigm: &str, id: &str| {
        qualifications::evaluate(tensor, module, paradigm)
            .into_iter()
            .find(|s| s["id"] == id)
            .unwrap()
    };
    let interruptions = |tensor: &Value| {
        scenario(
            tensor,
            "runtime-agent-cli",
            "validation",
            "pilot-cantilever-interruption-recovery",
        )
    };
    assert_eq!(interruptions(&tensor)["met"], true);
    for (module, paradigm, id) in [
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
    ] {
        assert_eq!(
            scenario(&tensor, module, paradigm, id)["met"],
            false,
            "{id}"
        );
    }
    tensor["evidence_claims"]
        .as_array_mut()
        .unwrap()
        .retain(|entry| entry["id"] != "pilot-installed-pair-interruptions-3103");
    assert_eq!(interruptions(&tensor)["met"], false);
    assert_eq!(interruptions(&tensor)["achieved_grade"], "verified");
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| panic!("missing {key}"))
}

fn digest<'a>(v: &'a Value, key: &str) -> &'a str {
    let hash = text(v, key);
    assert_eq!(hash.len(), 64);
    assert!(hash.bytes().all(|b| b.is_ascii_hexdigit()));
    hash
}

#[test]
fn retained_sdk_receipts_cover_two_restarts_and_exact_bar_inputs() {
    let (root, _, _, _) = current();
    let report = read_json(&root, REPORT).unwrap();
    assert_eq!(report["version"], "3.10.3");
    assert_eq!(
        report["stages"],
        json!([
            "prepare",
            "restart",
            "reconcile_and_run",
            "restart",
            "verify_both_readers"
        ])
    );
    for ext in ["py", "exs"] {
        let caller = format!("installed-sdk-study.{ext}");
        let bytes = fs::read(root.join("tests/integration").join(&caller)).unwrap();
        assert_eq!(
            report["caller_sha256"][&caller],
            format!("{:x}", Sha256::digest(bytes))
        );
    }
    for name in [
        "kyuubiki_headless_sdk-3.10.3-py3-none-any.whl",
        "kyuubiki_sdk-3.10.3.tar",
    ] {
        digest(&report["package_sha256"], name);
    }
    let mut ids = BTreeSet::new();
    let mut exports = BTreeSet::new();
    for (os, platform) in [("macos", "macos-arm64"), ("linux", "linux-x86_64")] {
        let host = &report["hosts"][os];
        assert_eq!(host["platform"], platform);
        assert_eq!(host["runtime"], "installer-managed");
        assert_eq!(host["source_detached"], true);
        for artifact in ["agent_cli", "runtime", "manifest"] {
            digest(&host["artifacts_sha256"], artifact);
        }
        let stages = host["processes"].as_array().unwrap();
        assert_eq!(stages.len(), 3);
        let mut pids = BTreeSet::new();
        for stage in stages {
            assert_eq!(stage.as_object().unwrap().len(), 3);
            for (name, pid) in stage.as_object().unwrap() {
                assert!(name == "orchestrator" || name.starts_with("agent["));
                assert!(pids.insert(pid.as_u64().filter(|p| *p > 0).unwrap()));
            }
        }
        for (owner, length, area, elements, modulus, initial, force) in [
            ("python", 1.0, 0.01, 8, 200e9, 1000, 2000.0),
            ("elixir", 2.0, 0.002, 6, 70e9, 40, 140.0),
        ] {
            let s = &host["studies"][owner];
            for key in ["project", "model", "base", "revision", "job"] {
                assert!(ids.insert(text(s, key)), "reused {key}");
            }
            assert_eq!(s["job_count"], 1);
            assert_eq!(s["version_count"], 2);
            assert_eq!(s["status"], "completed");
            assert_eq!(s["save_recovery"], "committed");
            assert_eq!(
                s["stale_append"],
                json!({"status":409, "code":"checkpoint_superseded"})
            );
            let port = text(s, "worker")
                .strip_prefix("rust-agent-rpc@127.0.0.1:")
                .unwrap();
            assert!(stages[1].get(format!("agent[{port}]")).is_some());
            for lang in ["elixir", "python"] {
                assert!(exports.insert(digest(&s["readers"][lang], "sha256")));
            }
            digest(s, "bundle_except_export_time_sha256");
            // This pair matched bit for bit. New runs should compare with tolerance.
            assert_eq!(
                digest(s, "solver_result_sha256"),
                digest(
                    &report["hosts"]["macos"]["studies"][owner],
                    "solver_result_sha256"
                )
            );
            let input = &s["input_si"];
            assert_eq!(s["initial_force_N"], initial);
            assert_eq!(input["elements"], elements);
            let stress = force / area;
            let displacement = stress * length / modulus;
            for (record, key, expected) in [
                (input, "tip_force", force),
                (input, "area", area),
                (input, "youngs_modulus", modulus),
                (input, "length", length),
                (s, "max_displacement_m", displacement),
                (s, "max_stress_Pa", stress),
                (s, "energy_J", force * displacement / 2.0),
                (s, "reaction_N", -force),
            ] {
                let value = record[key].as_f64().unwrap();
                assert!(
                    (value - expected).abs() <= expected.abs() * 1e-9,
                    "{platform}/{owner}/{key}"
                );
            }
        }
    }
}
