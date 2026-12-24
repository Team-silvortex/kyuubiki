use super::{read_json, recalibration_tests};
use serde_json::{Value, json};
use std::collections::BTreeSet;

fn proof(name: &str) -> Value {
    let (root, _, _, _) = recalibration_tests::current();
    let path = format!("releases/usability-evidence/current/{name}-3.10.3.json");
    let evidence = read_json(&root, &path).unwrap();
    assert_eq!(evidence["version"], "3.10.3");
    evidence
}

fn sha(value: &Value) -> &str {
    let text = value.as_str().unwrap();
    assert!(text.len() == 64 && text.bytes().all(|b| b.is_ascii_hexdigit()));
    text
}

fn checked_receipt(result: &Value, healthy: bool) {
    assert_eq!(result["admitted"], true);
    assert_eq!(sha(&result["sdk_digest"]), sha(&result["receipt_digest"]));
    if healthy {
        assert!(result["code"].is_null());
        assert_eq!(result["sum"], 14);
    } else {
        assert!(result["sum"].is_null());
        assert_eq!(result["retryable"], false);
        assert_eq!(result["stage"], "dispatch_entrypoint");
    }
}

#[test]
fn installed_operator_fault_matrix_fences_each_receipt_and_recovery() {
    let trial = proof("installed-operator-recovery");
    assert_eq!(trial["schema"], "kyuubiki.unix-installed-operator-proof/v1");
    assert_eq!(trial["hosts"].as_array().unwrap().len(), 2);
    assert_eq!(trial["tests"].as_array().unwrap().len(), 11);
    for (index, (os, arch)) in [("macos", "aarch64"), ("linux", "x86_64")]
        .iter()
        .enumerate()
    {
        let host = &trial["hosts"][index];
        assert_eq!(host["system"], *os);
        assert_eq!(host["arch"], *arch);
        assert_eq!(host["version"], trial["version"]);
        assert_eq!(host["tests_passed"], 11);
        assert_eq!(host["tests_ignored"], 0);
        assert_eq!(host["additional_installer_activations"], 9);
        assert_eq!(host["authority"], "self_directed");
        assert_eq!(host["isolated"], true);
        assert_eq!(host["disabled_prepare_denied"], true);
        assert_eq!(host["owner_changed"], true);
        assert_ne!(host["pid"], host["restarted_pid"]);
        sha(&host["agent_sha256"]);
        sha(&host["library_sha256"]);
        sha(&host["manifest_sha256"]);
        let pairs = host["pairs"].as_array().unwrap();
        let faults = [
            ("abort", "operator_process_crashed"),
            ("hang", "operator_process_timeout"),
            ("free_hang", "operator_process_timeout"),
            ("wrong_result_id", "operator_package_dispatch_failed"),
            ("empty_result_id", "operator_package_dispatch_failed"),
            ("ambiguous_success", "operator_package_dispatch_failed"),
        ];
        assert_eq!(pairs.len(), faults.len());
        let mut digests = BTreeSet::new();
        for (pair, (fault, code)) in pairs.iter().zip(faults) {
            let (failed, next) = (&pair["failed"], &pair["next"]);
            assert_eq!(failed["id"], fault);
            assert_eq!(failed["code"], code);
            assert_eq!(next["id"], format!("after-{fault}"));
            assert_ne!(failed["pid"], next["pid"]);
            checked_receipt(failed, false);
            checked_receipt(next, true);
            assert!(digests.insert(sha(&failed["sdk_digest"])));
            assert!(digests.insert(sha(&next["sdk_digest"])));
        }
        let reopened = &host["reopened"];
        checked_receipt(reopened, true);
        assert_eq!(reopened["id"], "reopened");
        assert!(digests.insert(sha(&reopened["sdk_digest"])));
    }
}

fn check_linux_activation(run: &Value) {
    let agent = &run["baseline"][1];
    assert_eq!(run["transport"], "ssh-loopback");
    assert_eq!(run["visible_result_summary"], true);
    assert_eq!(agent["os"], "linux");
    assert_eq!(agent["arch"], "x86_64");
    assert_eq!(run["baseline"], run["uploaded"]);
    assert_eq!(run["activated"][0], run["baseline"][0]);
    let new = &run["activated"][1];
    assert_ne!(
        agent["instance"].as_str().unwrap(),
        new["instance"].as_str().unwrap()
    );
    for field in [
        "id",
        "os",
        "arch",
        "executable_sha256",
        "port",
        "verifiedSolver",
    ] {
        assert_eq!(agent[field], new[field]);
    }
    assert_eq!(new["starts"], 0);
    let receipt = &run["independent_installer"];
    assert_eq!(
        receipt["schema_version"],
        "kyuubiki.managed-operator-package-receipt/v1"
    );
    assert_eq!(receipt["entrypoint_relative_path"], "operator.so");
    assert_eq!(receipt["operator_ids"], json!([run["first"]["operator"]]));
    assert_eq!(
        receipt["entrypoint_size_bytes"],
        run["variant"]["size_bytes"]
    );
    assert!(receipt["entrypoint_size_bytes"].as_u64().unwrap() > 0);
    assert_eq!(run["variant"]["platform"], "linux-x86_64");
    assert_eq!(run["variant"]["package"], run["plugin"]);
    assert_eq!(receipt["package_id"], "operator.template.summary");
    assert_eq!(receipt["package_version"], "0.1.0");
    for field in [
        "package_id",
        "package_version",
        "manifest_sha256",
        "entrypoint_sha256",
    ] {
        assert_eq!(receipt[field], run["pin"][field]);
    }
}

#[test]
fn installed_operator_restart_recovers_the_original_store_without_resubmitting() {
    let agents = proof("installed-operator-recovery");
    let gui = proof("installed-operator-gui");
    assert_eq!(agents["base"], gui["base"]);
    let trials = gui["trials"].as_array().unwrap();
    assert_eq!(trials.len(), 3);
    let mut seen = BTreeSet::new();
    let mut ids = BTreeSet::new();
    for run in trials {
        assert_eq!(run["passed"], true);
        assert_eq!(run["desktop"]["version"], gui["version"]);
        assert_eq!(run["desktop"]["generation"], 1);
        let desktop = run["candidates"]
            .as_array()
            .unwrap()
            .iter()
            .find(|candidate| candidate["product"] == "Workbench")
            .unwrap();
        let restart = &run["restart"];
        assert_eq!(restart["old"], desktop["pid"]);
        assert_eq!(sha(&restart["sha256"]), sha(&desktop["sha256"]));
        assert_ne!(restart["pid"], restart["old"]);
        let first = &run["first"];
        assert_eq!(first["operator"], "extract.template_summary");
        assert_eq!(first["mode"], "per_call_process");
        assert_eq!(first["sum"], 14);
        assert_eq!(
            sha(&first["library"]),
            sha(&run["pin"]["entrypoint_sha256"])
        );
        assert_eq!(
            run["pin"]["manifest_sha256"],
            run["plugin"]["manifest_sha256"]
        );
        assert_eq!(
            run["pin"]["entrypoint_sha256"],
            run["plugin"]["entrypoint_sha256"]
        );
        assert_eq!(run["handle"]["execution_id"], first["id"]);
        assert_eq!(run["handle"]["store_id"], first["store"]);
        assert_eq!(run["handle"]["study_kind"], "operator_task");
        assert!(ids.insert(first["id"].as_str().unwrap()));
        sha(&first["digest"]);
        sha(&first["responseSha256"]);
        assert_eq!(run["recovered"], *first);
        let target = usize::from(run["variant"].is_object());
        assert_eq!(run["baseline"][0]["os"], "macos");
        assert_eq!(run["baseline"][0]["arch"], "aarch64");
        seen.insert((target, run["visible_result_summary"].as_bool().unwrap()));
        let agent = &run["baseline"][target];
        assert_eq!(agent["verifiedSolver"], "run_operator_task_ir");
        assert_eq!(
            sha(&agent["executable_sha256"]),
            sha(&agents["hosts"][target]["agent_sha256"])
        );
        assert_eq!(
            run["handle"]["endpoint"],
            format!("127.0.0.1:{}", agent["port"])
        );
        let starts = if target == 0 {
            json!([1, 0])
        } else {
            json!([0, 1])
        };
        let mut steps = vec!["prepared"];
        if target == 1 {
            steps.extend(["uploaded", "activated"]);
            check_linux_activation(run);
        }
        steps.extend(["restart", "recovered"]);
        if run["visible_result_summary"] == true {
            steps.extend(["offline", "online", "rechecked"]);
            assert_ne!(run["disconnected"], run["restored"]);
            assert_eq!(run["rechecked"], *first);
        }
        steps.push("done");
        let mut actual = vec![];
        let mut submitted = false;
        let mut acknowledged = false;
        for point in run["points"].as_array().unwrap() {
            let op = point["op"].as_str().unwrap();
            if point["starts"] != json!([0, 0]) {
                submitted = true;
            }
            if submitted {
                assert_eq!(point["starts"], starts);
            }
            if op == "check" {
                if submitted && point["pending"] == 0 && !acknowledged {
                    assert_eq!(point["enabled"], 1);
                    assert_eq!(actual.last(), Some(&steps[steps.len() - 2]));
                    acknowledged = true;
                }
                if acknowledged {
                    assert_eq!(point["pending"], 0);
                }
                continue;
            }
            actual.push(op);
            assert_eq!(point["enabled"], u8::from(op != "done"));
            assert_eq!(point["pending"], u8::from(submitted && op != "done"));
            assert_eq!(
                submitted,
                !matches!(op, "prepared" | "uploaded" | "activated")
            );
            let pid = if !submitted || op == "restart" {
                "old"
            } else {
                "pid"
            };
            assert_eq!(point["pid"], json!([restart[pid]]));
        }
        assert_eq!(actual, steps);
        assert!(acknowledged);
    }
    assert_eq!(seen, BTreeSet::from([(0, false), (0, true), (1, true)]));
}

fn rate(calls: u64, elapsed: &Value, observed: &Value) {
    let seconds = elapsed.as_f64().unwrap();
    assert!(seconds > 0.);
    let expected = calls as f64 / seconds;
    assert!((observed.as_f64().unwrap() - expected).abs() < 1e-8);
}

fn settled(check: &Value, completed: u64, failed: u64, warm: &Value) {
    let stats = &check["watchdog"];
    assert_eq!(stats["total_started_execution_count"], completed + failed);
    assert_eq!(stats["total_completed_execution_count"], completed);
    assert_eq!(stats["total_failed_execution_count"], failed);
    assert_eq!(stats["recent_failure_count"], failed.min(16));
    assert_eq!(stats["active_execution_count"], 0);
    assert_eq!(check["active_slots"], 0);
    let resources = &check["resources"];
    assert_eq!(resources["processes"], 1);
    assert_eq!(
        resources["agent_file_descriptors"],
        warm["agent_file_descriptors"]
    );
    assert!(
        resources["rss_kib"].as_u64().unwrap() <= warm["rss_kib"].as_u64().unwrap() + 32 * 1024
    );
}

#[test]
fn installed_timings_recompute_each_percentile_and_reconcile_fault_counters() {
    let data = proof("linux-isolation-timing");
    let bench = &data["benchmark"];
    let soak = &data["continuous"];
    let mixed = &data["mixed_faults"];
    assert_eq!(data["complete"], json!([true, true]));
    assert_eq!(bench["package_metadata_version"], data["version"]);
    assert_eq!(bench["profile"], "optimized");
    assert_eq!(bench["platform"], "linux-x86_64");
    assert_eq!(bench["operator_pin"], soak["operator_pin"]);
    assert_ne!(
        bench["operator_pin"]["entrypoint_sha256"],
        mixed["operator_pin"]["entrypoint_sha256"]
    );
    for phase in [soak, mixed] {
        assert_eq!(sha(&bench["agent_sha256"]), sha(&phase["agent_sha256"]));
    }
    let rows = data["rows"].as_array().unwrap();
    let mut seen = BTreeSet::new();
    for row in rows {
        let workload = row["input_values"].as_u64().unwrap();
        let width = row["concurrency"].as_u64().unwrap();
        let round = row["round"].as_u64().unwrap();
        assert!(matches!(workload, 3 | 8192) && matches!(width, 1 | 4) && round < 3);
        assert!(seen.insert((workload, width, round)));
        let mut samples: Vec<_> = row["sample_ms"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s.as_f64().unwrap())
            .collect();
        assert_eq!(samples.len(), 24);
        assert_eq!(row["count"], 24);
        samples.sort_by(f64::total_cmp);
        assert!(samples[0] > 0.);
        // Nearest rank on 24 samples uses ranks 12 and 23, not interpolation.
        for (stat, i) in [("p50_ms", 11), ("p95_ms", 22), ("max_ms", 23)] {
            assert_eq!(row[stat].as_f64(), Some(samples[i]));
        }
        rate(24, &row["wall_seconds"], &row["throughput_per_second"]);
        assert_eq!(row["resources_after"]["processes"], 1);
        assert_eq!(
            row["resources_after"]["agent_file_descriptors"],
            row["resources_before"]["agent_file_descriptors"]
        );
    }
    assert_eq!(seen.len(), 12);
    let saturation = data["saturation_recovery"]["rounds"].as_array().unwrap();
    assert_eq!(saturation.len(), 3);
    for row in saturation {
        for k in ["held_slots", "rejected_requests", "cancelled_requests"] {
            assert_eq!(row[k], 4);
        }
        assert_eq!(row["healthy_after"], true);
        assert!(row["cancel_to_healthy_ms"].as_f64().unwrap() > 0.);
    }
    let windows = soak["windows"].as_array().unwrap();
    assert_eq!(windows.len(), 6);
    assert_eq!(soak["concurrency"], 4);
    let mut measured = 0;
    for (i, w) in windows.iter().enumerate() {
        let latency = &w["latency"];
        let calls = latency["count"].as_u64().unwrap();
        assert!(calls > 0 && calls % 32 == 0);
        assert_eq!(w["window"], i);
        assert_eq!(w["input_values"], [3, 8192][i % 2]);
        assert!(w["window_wall_seconds"].as_f64().unwrap() >= 10.);
        rate(
            calls,
            &w["window_wall_seconds"],
            &w["window_throughput_per_second"],
        );
        rate(
            calls,
            &w["rpc_batches_seconds"],
            &latency["throughput_per_second"],
        );
        measured += calls;
        settled(&w["after"], measured + 8, 0, &soak["warm_baseline"]);
    }
    assert_eq!(soak["timed_calls"], measured);
    assert_eq!(soak["warmup_calls"], 8);
    assert_eq!(mixed["warmup_calls"], 4);
    let faults = mixed["rounds"].as_array().unwrap();
    assert_eq!(faults.len(), 8);
    for (i, f) in faults.iter().enumerate() {
        assert_eq!(f["round"], i);
        assert_eq!(f["healthy_calls"], 5);
        assert_eq!(f["expected_failures"], 11);
        assert_eq!(f["not_admitted"], 4);
        let n = i as u64 + 1;
        settled(&f["after"], 4 + 5 * n, 11 * n, &mixed["warm_baseline"]);
    }
    let mut incomplete = 0;
    for row in rows.iter().chain(saturation).chain(windows).chain(faults) {
        let peak = &row["resources_sampled_peak"];
        assert!(row["resource_samples"].as_u64().unwrap() > 0);
        assert!(peak["rss_kib"].as_u64().unwrap() > 0);
        assert!(peak["agent_file_descriptors"].as_u64().unwrap() > 0);
        if peak["unreadable_fd_processes"].as_u64().unwrap() > 0 {
            incomplete += 1;
        }
    }
    assert_eq!(incomplete, 27);
    assert_eq!(data["all_child_fd_samples_complete"], false);
}
