use super::agent_support::{LiveAgent, wait_for_lifecycle};
use super::domain_workflow_cancellation::place_task;
use super::orchestra_cancel_routing::{HoldMarkers, active, task_result};
use super::orchestra_completion::{assert_bar, bar_task, http_json};
use super::start_live_server_with_agents;
use super::write_ack_loss::count;
use kyuubiki_headless_sdk::{HeadlessExecutor, ServiceHeadlessExecutor};
use serde_json::{Value, json};
use std::{error::Error, fs, thread};

// Only the dedicated CI integration step has both the frontend test dependencies
// and the independently compiled public SDK. No Node dependency in the Agent.
#[test]
#[ignore = "requires Workbench test tooling and the public workflow_gate example"]
fn workbench_rust_gate_parity() -> Result<(), Box<dyn Error>> {
    let owner = LiveAgent::start()?;
    let peer = LiveAgent::start()?;
    let server = start_live_server_with_agents(Some(owner.port()), Some(peer.port()))?;
    let frontend =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../apps/frontend");
    let status = std::process::Command::new("node")
        .current_dir(frontend)
        .args([
            "--import",
            "./test/support/register-alias-loader.mjs",
            "--test",
            "--test-name-pattern=portable regression live",
            "./test/workflow/workbench-workflow-subgraph-trial.test.ts",
        ])
        .env("KYUUBIKI_GATE_PARITY", "1")
        .env("KYUUBIKI_TRIAL_LIVE_PORT", server.port.to_string())
        .status()?;
    assert!(
        status.success(),
        "Workbench/SDK comparison failed: {status}"
    );
    // Also catch an accidentally renamed or skipped frontend test.
    assert!(count(&owner)? > 0 && count(&peer)? > 0);
    Ok(())
}

#[test]
#[ignore = "requires the pinned Lese host, Chromium and Workbench test dependencies"]
fn workbench_lese_gate_readback() -> Result<(), Box<dyn Error>> {
    let (owner, peer) = run_lese_workbench(
        "KYUUBIKI_TRIAL_LIVE_PORT",
        &["tests/integration/workbench-ui-leselang-gate.test.mjs"],
    )?;
    assert!(owner > 0 && peer > 0);
    Ok(())
}

#[test]
#[ignore = "requires the pinned Lese host, Chromium and Workbench test dependencies"]
fn workbench_lese_solid_mesh_readback() -> Result<(), Box<dyn Error>> {
    let (owner, peer) = run_lese_workbench(
        "KYUUBIKI_SOLID_WORKFLOW_HTTP_PORT",
        &[
            "--test-name-pattern=^cantilever direction comparison",
            "tests/integration/workbench-ui-solid-model.test.mjs",
        ],
    )?;
    assert!(owner + peer >= 5, "expected all five directional solves");
    Ok(())
}

#[test]
#[ignore = "requires the pinned Lese host, Chromium and Workbench test dependencies"]
fn workbench_lese_run_panel_readback() -> Result<(), Box<dyn Error>> {
    let (owner, peer) = run_lese_workbench(
        "KYUUBIKI_TRIAL_LIVE_PORT",
        &["tests/integration/workbench-ui-workflow-run-panel.test.mjs"],
    )?;
    // Compare the Agent watchdogs with the independently read node traces.
    // Unlike the axial graph transforms, the face bridge is also Agent-native.
    // Compare a pinned SDK pair and the same graph in a portable package.
    let axial_solves = 2 * (1 + 2 + 1 + 1 + 1);
    let solid_solves = 2;
    let face_transforms = 2;
    eprintln!("run panel: owner={owner} peer={peer}");
    assert!(owner > 0 && peer > 0, "expected both Agents to participate");
    let steady_heat_solves = 1;
    assert_eq!(
        owner + peer,
        axial_solves + solid_solves + face_transforms + steady_heat_solves
    );
    Ok(())
}

fn run_lese_workbench(port_var: &str, args: &[&str]) -> Result<(u64, u64), Box<dyn Error>> {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../..");
    let host = std::env::var("KYUUBIKI_LESELANG_ROOT")?;
    assert!(!host.trim().is_empty() && root.join(host).is_dir());
    let owner = LiveAgent::start()?;
    let peer = LiveAgent::start()?;
    let server = start_live_server_with_agents(Some(owner.port()), Some(peer.port()))?;
    let status = std::process::Command::new("node")
        .current_dir(root)
        .arg("--test")
        .args(args)
        .env(port_var, server.port.to_string())
        .status()?;
    assert!(status.success(), "Lese readback failed: {status}");
    Ok((count(&owner)?, count(&peer)?))
}

#[test]
fn real_feedback_routes_only_executed_rounds_to_the_agents() -> Result<(), Box<dyn Error>> {
    let owner = LiveAgent::start()?;
    let peer = LiveAgent::start()?;
    let server = start_live_server_with_agents(Some(owner.port()), Some(peer.port()))?;
    let port = server.port;
    let mut client = ServiceHeadlessExecutor::try_new(&format!("http://127.0.0.1:{port}"))
        .map_err(|e| e.message)?;
    let mut request: Value = serde_json::from_str(include_str!(
        "../../../../../../sdks/rust/fixtures/load-ramp.workflow.json"
    ))?;
    for node in request["graph"]["nodes"].as_array_mut().unwrap() {
        match node["id"].as_str().unwrap().split("__").next().unwrap() {
            "thin" => node["placement_tags"] = json!(["owned-live-owner"]),
            "thick" => node["placement_tags"] = json!(["owned-live-peer"]),
            _ => {}
        }
    }
    for (force, rounds, hit) in [
        (200.0, 1u64, true),
        (100.0, 2, true),
        (50.0, 3, true),
        (25.0, 3, false),
    ] {
        request["input_artifacts"]["start"]["tip_force"] = json!(force);
        let before = [count(&owner)?, count(&peer)?];
        let admitted = client
            .execute_step("workflow_submit_graph", 1, &request)
            .map_err(|e| e.message)?;
        let job = admitted.result["job_id"].as_str().ok_or("missing job")?;
        client
            .execute_step("job_wait", 2, &json!({"job_id":job,"timeout_ms":10000}))
            .map_err(|e| e.message)?;
        let (_, stored) = http_json(port, &format!("/api/v1/jobs/{job}"), None)?;
        assert_eq!(stored["job"]["status"], "completed", "{stored}");
        let counts = [count(&owner)? - before[0], count(&peer)? - before[1]];
        assert_eq!(counts, [rounds, rounds]);
        let result = &stored["result"];
        assert_eq!(
            result["branch_decisions"].as_array().unwrap().len(),
            rounds as usize
        );
        let artifacts = &result["artifacts"];
        assert_eq!(artifacts.get("reached.pair").is_some(), hit);
        assert_eq!(artifacts.get("exhausted.pair").is_some(), !hit);
        let exit = if hit {
            "reached.pair"
        } else {
            "exhausted.pair"
        };
        for round in 1..=rounds {
            let key = if round == 1 {
                "compare.pair".into()
            } else {
                format!("compare__r{round}.pair")
            };
            let pair = &artifacts[&key];
            for (kind, area) in [("thin", 0.005), ("thick", 0.01)] {
                let tip = pair[format!("{kind}_tip_displacement")]
                    .as_f64()
                    .ok_or("missing displacement")?;
                let expected = force * 2f64.powi(round as i32) / (210e9 * area);
                assert!((tip / expected - 1.0).abs() < 1e-10);
            }
            if round == rounds {
                assert_eq!(&artifacts[exit], pair);
            }
        }
        println!("feedback: seed={force} N, per-Agent={counts:?}, exit={exit}");
    }
    Ok(())
}

#[test]
fn real_adaptive_bar_workflow_only_runs_the_required_cases() -> Result<(), Box<dyn Error>> {
    let owner = LiveAgent::start()?;
    let peer = LiveAgent::start()?;
    let server = start_live_server_with_agents(Some(owner.port()), Some(peer.port()))?;
    let port = server.port;
    let mut client = ServiceHeadlessExecutor::try_new(&format!("http://127.0.0.1:{port}"))
        .map_err(|e| e.message)?;
    let mut request: Value = serde_json::from_str(include_str!(
        "../../../../../../sdks/rust/fixtures/adaptive-bars.workflow.json"
    ))?;

    for (first, retry, calls, winner) in [
        (
            json!([0.005, 0.01]),
            json!([0.012, 0.016, 0.02]),
            5,
            Some(("retry_1", 0.016)),
        ),
        (
            json!([0.005, 0.01, 0.02]),
            json!([0.016]),
            3,
            Some(("first_2", 0.02)),
        ),
        (json!([0.005]), json!([0.01, 0.012]), 3, None),
    ] {
        request["input_artifacts"]["first"]["axes"][0]["values"] = first;
        request["input_artifacts"]["retry"]["axes"][0]["values"] = retry;
        let before = [count(&owner)?, count(&peer)?];
        let admitted = client
            .execute_step("workflow_submit_graph", 1, &request)
            .map_err(|e| e.message)?;
        let job = admitted.result["job_id"].as_str().ok_or("missing job")?;
        client
            .execute_step("job_wait", 2, &json!({"job_id":job,"timeout_ms":10000}))
            .map_err(|e| e.message)?;
        let (_, stored) = http_json(port, &format!("/api/v1/jobs/{job}"), None)?;
        assert_eq!(stored["job"]["status"], "completed", "{stored}");
        let result = &stored["result"];
        let decision = &result["artifacts"]["decision.score"];
        let counts = [count(&owner)? - before[0], count(&peer)? - before[1]];
        println!(
            "adaptive bars: per-Agent executions={counts:?}, selected={}",
            decision["best"]["case_id"]
        );
        assert_eq!(counts.iter().sum::<u64>(), calls, "{result}");
        let maps = result["performance"]["parallel_solves"]["case_maps"]
            .as_object()
            .ok_or("missing case execution metrics")?;
        assert_eq!(
            maps.values()
                .map(|map| map["case_count"].as_u64().unwrap())
                .sum::<u64>(),
            calls
        );
        assert_eq!(
            maps.contains_key("solve_retry"),
            !winner.is_some_and(|(id, _)| id.starts_with("first"))
        );
        assert_eq!(decision["selection_ready"], winner.is_some());
        let skipped = result["skipped_nodes"]
            .as_array()
            .ok_or("missing skipped nodes")?;
        if let Some((id, area)) = winner {
            assert_eq!(decision["best"]["case_id"], id);
            assert_eq!(decision["best"]["parameters"]["area"], area);
            let tip = decision["best"]["tip_displacement"]
                .as_f64()
                .ok_or("missing tip")?;
            assert!((tip / (1000.0 / (210e9 * area)) - 1.0).abs() < 1e-10);
            assert_eq!(
                skipped.contains(&json!("solve_retry")),
                id.starts_with("first")
            );
        } else {
            assert!(decision["best"].is_null());
            assert_eq!(decision["feasible_count"], 0);
            assert!(skipped.is_empty());
        }
    }
    Ok(())
}

#[test]
fn real_parallel_bar_workflow_joins_and_cancels_both_agents() -> Result<(), Box<dyn Error>> {
    let owner = LiveAgent::start()?;
    let peer = LiveAgent::start()?;
    let server = start_live_server_with_agents(Some(owner.port()), Some(peer.port()))?;
    let port = server.port;
    let mut client = ServiceHeadlessExecutor::try_new(&format!("http://127.0.0.1:{port}"))
        .map_err(|e| e.message)?;
    let request: Value = serde_json::from_str(include_str!(
        "../../../../../../sdks/rust/fixtures/parallel-bars.workflow.json"
    ))?;

    for cancel in [false, true] {
        thread::scope(|scope| -> Result<(), Box<dyn Error>> {
            // Reserve both slots before submission so the generated job ID can
            // replace both hold markers without racing either numerical solve.
            let markers = HoldMarkers(&owner.hold_path, &peer.hold_path);
            let a = format!("hold-thin-{cancel}");
            let b = format!("hold-thick-{cancel}");
            fs::write(&owner.hold_path, &a)?;
            fs::write(&peer.hold_path, &b)?;
            let first = place_task(bar_task(&a, 0.01), "owned-live-owner");
            let second = place_task(bar_task(&b, 0.01), "owned-live-peer");
            let left = scope.spawn(|| task_result(port, first));
            let right = scope.spawn(|| task_result(port, second));
            active(&owner, &a)?;
            active(&peer, &b)?;

            let admitted = client
                .execute_step("workflow_submit_graph", 1, &request)
                .map_err(|e| e.message)?;
            let job = admitted.result["job_id"]
                .as_str()
                .ok_or("missing workflow job")?;
            fs::write(&owner.hold_path, job)?;
            fs::write(&peer.hold_path, job)?;
            assert_bar(&left.join().map_err(|_| "left blocker panicked")??);
            assert_bar(&right.join().map_err(|_| "right blocker panicked")??);
            let thin = active(&owner, job)?;
            let thick = active(&peer, job)?;
            assert_ne!(thin["request_id"], thick["request_id"]);
            assert_eq!(active(&owner, job)?["request_id"], thin["request_id"]);
            let path = format!("/api/v1/jobs/{job}");

            if cancel {
                let (status, response) =
                    http_json(port, &format!("{path}/cancel"), Some(json!({})))?;
                assert_eq!(status, 200, "{response}");
                assert_eq!(response["job"]["status"], "cancelled");
                assert_eq!(response["cancellation"]["target_count"], 2, "{response}");
                wait_for_lifecycle(&owner, "accepting", 0)?;
                wait_for_lifecycle(&peer, "accepting", 0)?;
                let (_, stored) = http_json(port, &path, None)?;
                assert_eq!(stored["job"]["status"], "cancelled");
                // Cancellation retains node progress, never a completed graph.
                let result = &stored["result"];
                let events = result["progress_events"]
                    .as_array()
                    .ok_or("missing progress")?;
                assert_eq!(events.len(), 2);
                for (event, id) in events.iter().zip(["thin", "thick"]) {
                    assert_eq!(event["node_id"], id);
                    assert_eq!(event["status"], "completed");
                }
                assert_eq!(result["completed_nodes"], json!([]));
                assert!(result["artifacts"].get("pair.thin").is_none());
                assert!(result["artifacts"].get("pair.thick").is_none());
            } else {
                fs::remove_file(&peer.hold_path)?;
                wait_for_lifecycle(&peer, "accepting", 0)?;
                assert_eq!(active(&owner, job)?["request_id"], thin["request_id"]);
                fs::remove_file(&owner.hold_path)?;
                client
                    .execute_step("job_wait", 2, &json!({"job_id":job,"timeout_ms":10000}))
                    .map_err(|e| e.message)?;
                let (_, stored) = http_json(port, &path, None)?;
                assert_eq!(stored["job"]["status"], "completed", "{stored}");
                let result = &stored["result"];
                assert_eq!(
                    result["completed_nodes"],
                    json!(["thin", "thick", "solve_thin", "solve_thick", "pair"])
                );
                for (key, area) in [("pair.thin", 0.01), ("pair.thick", 0.02)] {
                    let tip = result["artifacts"][key]["tip_displacement"]
                        .as_f64()
                        .ok_or_else(|| format!("missing {key} displacement: {result}"))?;
                    let expected = 1000.0 / (210e9 * area);
                    println!("{key} tip displacement: {tip:.12e} m, expected {expected:.12e} m");
                    assert!(
                        (tip / expected - 1.0).abs() < 1e-10,
                        "{key}: {tip} vs {expected}"
                    );
                }
            }
            drop(markers);
            Ok(())
        })?;
    }
    Ok(())
}
