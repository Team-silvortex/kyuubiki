use super::{read_json, recalibration_tests::current};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;

fn receipt() -> Value {
    let (root, _, _, _) = current();
    let proof = read_json(
        &root,
        "releases/usability-evidence/current/installed-lese-recovery-3.10.3.json",
    )
    .unwrap();
    assert_eq!(proof["kind"], "installed-lese-recovery");
    assert_eq!(proof["version"], "3.10.3");
    proof
}

#[test]
fn native_cut_preserves_the_original_but_can_commit_a_different_save() {
    let (root, _, _, _) = current();
    let r = read_json(
        &root,
        "releases/usability-evidence/current/installed-checkpoint-cut-3.10.3.json",
    )
    .unwrap();
    assert_eq!(r["passed"], true);
    assert_eq!(r["kind"], "installed-workbench-checkpoint-cut");
    assert_eq!(r["installation"]["version"], "3.10.3");
    assert_eq!(r["independentOutage"], "ECONNREFUSED");
    let s = &r["service"];
    let [first, second] = r["restarts"].as_array().unwrap().as_slice() else {
        panic!("two process kills required")
    };
    assert_ne!(s["readerPid"], s["writerPid"]);
    assert_eq!(s["writerCounts"], json!([1, 1, 1, 1]));
    for key in ["externalBefore", "externalAfter", "externalRestored"] {
        assert_eq!(s[key], json!([1, 0, 0, 0]));
    }
    let installed = r["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["product"] == "Workbench")
        .unwrap();
    digest(&installed["sha256"]);
    for killed in [first, second] {
        assert_ne!(killed["pid"], killed["old"]);
        assert_eq!(killed["sha256"], installed["sha256"]);
    }
    assert_eq!(first["pid"], second["old"]);
    assert!(at(&s["restored"]) >= at(&s["stopped"]) + 60_000);
    let trace = r["trace"].as_array().unwrap();
    let writes: Vec<_> = trace.iter().filter(|e| e["method"] != "GET").collect();
    let [project, original, fresh] = writes.as_slice() else {
        panic!("unexpected replay or writes")
    };
    assert_eq!(project["path"], "/api/v1/projects");
    assert_eq!(project["status"], 201);
    let parent = text(&r["original"]["parentId"]);
    for entry in [original, fresh] {
        assert_eq!(entry["path"], format!("/api/v1/projects/{parent}/models"));
        assert_eq!(entry["method"], "POST");
    }
    assert_eq!(original["status"], Value::Null);
    assert_eq!(fresh["status"], 201);
    assert_eq!(
        original["requestIdSha256"],
        r["original"]["requestIdSha256"]
    );
    for key in ["requestIdSha256", "payloadSha256", "requestSha256"] {
        digest(&original[key]);
        digest(&fresh[key]);
        assert_ne!(original[key], fresh[key]);
    }
    let lookup: Vec<_> = trace
        .iter()
        .filter(|e| e["method"] == "GET" && e["path"] != "/api/health")
        .collect();
    assert_eq!(lookup.len(), 2);
    for check in &lookup {
        assert_eq!(
            check["path"],
            format!("/api/v1/checkpoints/model/{parent}/[request]")
        );
        assert_eq!(check["requestIdSha256"], original["requestIdSha256"]);
        assert_eq!(check["status"], 200);
        assert_eq!(check["checkpoint"], "unknown");
    }
    let order = [
        &original["at"],
        &s["inserted"],
        &first["killed"],
        &s["stopped"],
        &first["reopened"],
        &s["restored"],
        &lookup[0]["at"],
        &second["killed"],
        &second["reopened"],
        &lookup[1]["at"],
        &r["confirmedBoundaryAt"],
        &fresh["at"],
    ]
    .map(at);
    assert!(order.windows(2).all(|p| p[0] <= p[1]));
    assert_eq!(
        r["readback"],
        json!({"checkpoint":"unknown","models":0,"versions":0,"jobs":0,"replays":0})
    );
    assert_eq!(r["followup"]["counts"], json!([1, 1, 1, 1]));
    assert_eq!(r["followup"]["original"], "unknown");
    assert_eq!(r["followup"]["pending"], 1);
    let reopened = &r["followup"]["reopened"];
    assert_eq!(reopened["project"], parent);
    assert_eq!(reopened["versionCount"], 1);
    assert_eq!(reopened["writes"], 0);
    digest(&reopened["sha256"]);
    assert_eq!(
        reopened["bar"],
        json!({"kind":"axial_bar_1d","model_schema_version":"kyuubiki.model/v1",
        "length":1.2,"area":0.01,"elements":6,"material":"210","tip_force":1800,"youngs_modulus_gpa":210})
    );
    verify_cut_observations(&r, [first, second], [lookup[0], lookup[1]]);
    let windows = r["windows"].as_array().unwrap();
    assert_eq!(windows.len(), 3);
    for (image, id) in windows
        .iter()
        .zip(["guarded-offline", "reopened-unknown", "fresh-v1"])
    {
        let path = format!("docs/assets/screenshots/lese-checkpoint-{id}-3103.png");
        assert_eq!(image["file"], path);
        let bytes = std::fs::read(root.join(path)).unwrap();
        assert_eq!(image["sha256"], format!("{:x}", Sha256::digest(bytes)));
    }
}

fn verify_cut_observations(r: &Value, restarts: [&Value; 2], lookup: [&Value; 2]) {
    let checks = r["observations"].as_array().unwrap();
    let trace = r["trace"].as_array().unwrap();
    let restored = at(&r["service"]["restored"]);
    for ui in checks {
        assert_eq!(ui["counts"], json!([1, 0, 0, 0]));
        assert_eq!(ui["pending"], 1);
        let display = &ui["display"];
        assert_eq!(display["one"], true);
        assert_eq!(display["clear"], false);
        assert_eq!(display["open"], false);
        if at(&ui["at"]) < restored {
            assert_eq!(ui["outage"], true);
            assert_eq!(display["offline"], true);
            assert_eq!(display["refresh"], true);
            assert_ne!(display["check"], true);
            assert_eq!(ui["replies"], 0);
        }
    }
    let first_seen = at(&checks[0]["at"]);
    let failures = trace.iter().filter(|e| {
        e["path"] == "/api/health"
            && e["transport"] == "ECONNREFUSED"
            && at(&e["at"]) > first_seen
            && at(&e["at"]) < restored
    });
    assert!(failures.count() >= 3);
    assert!(checks.iter().any(|ui| at(&ui["at"]) >= restored
        && at(&ui["at"]) < at(&lookup[0]["at"])
        && ui["replies"] == 0
        && ui["display"]["check"] == true));
    for (restart, reply) in restarts.into_iter().zip(lookup) {
        assert!(checks.iter().any(|ui| ui["wbPid"] == restart["pid"]
            && ui["replies"] == 1
            && ui["display"]["unknown"] == true
            && at(&ui["at"]) >= at(&reply["at"])));
    }
}

// Recompute the ordered native pool, including the forwarded port and each
// build. A second pair of identical counts alone is not an identity check.
fn inspection_digest(first: &Value, second: &Value) -> String {
    let members = [first, second].map(|a| {
        json!({
            "id": a["id"],
            "address": format!("127.0.0.1:{}", at(&a["port"])),
            "build": a["executable_sha256"]
        })
    });
    let bytes = serde_json::to_vec(&json!({"kind":"truss","members":members})).unwrap();
    format!("{:x}", Sha256::digest(bytes))
}

fn check_native_inspection(run: &Value, changed: bool) {
    let installation = &run["installation"];
    assert_eq!(installation["version"], "3.10.3");
    digest(&installation["payloadSha256"]);
    digest(&installation["installerSha256"]);
    assert_eq!(installation["generation"], 1);
    assert_eq!(run["changed"], changed);
    let windows = &run["windows"];
    let mut pids = BTreeSet::new();
    let mut products = BTreeSet::new();
    for binary in run["candidates"].as_array().unwrap() {
        digest(&binary["sha256"]);
        let product = text(&binary["product"]);
        assert!(products.insert(product));
        let pid = &windows[product];
        assert_eq!(pid.as_array().unwrap().len(), 1);
        assert!(pids.insert(at(&pid[0])));
        if product == "Hub" {
            assert_eq!(binary["pid"], pid[0]);
        }
    }
    assert_eq!(products, BTreeSet::from(["Hub", "Installer", "Workbench"]));
    let before = run["before"].as_array().unwrap();
    let after = run["after"].as_array().unwrap();
    assert_eq!(before.len(), if changed { 3 } else { 2 });
    assert_eq!(after.len(), before.len());
    let mut ids = BTreeSet::new();
    let mut endpoints = BTreeSet::new();
    for (i, member) in before.iter().enumerate() {
        assert!(ids.insert(text(&member["id"])));
        assert!(endpoints.insert(at(&member["port"])));
        assert_eq!(member["os"], if i == 1 { "linux" } else { "macos" });
        assert_eq!(member["verifiedSolver"], "solve_truss_2d");
        digest(&member["executable_sha256"]);
        assert_ne!(text(&member["instance"]), "unavailable");
        let mut expected = member.clone();
        let starts = member["starts"].as_u64().unwrap() + run["delta"][i].as_u64().unwrap();
        expected["starts"] = json!(starts);
        assert_eq!(
            expected, after[i],
            "process continuity, not just an Agent ID"
        );
    }
    let display = &run["display"];
    assert_eq!(display["pid"], windows["Installer"][0]);
    assert_eq!(
        display["label"],
        "Model control · 2/3 · Lese · 2 × solve_truss_2d"
    );
    assert!(at(&display["visible"]) < at(&display["selected"]));
    assert!(at(&display["selected"]) < at(&display["expires"]));
    assert_eq!(run["authorized"], inspection_digest(&before[0], &before[1]));
    assert_eq!(
        run["inspected"],
        inspection_digest(&before[0], &before[if changed { 2 } else { 1 }])
    );
    assert_eq!(display["digest"], run["inspected"]);
    assert_eq!(run["authorized"] != run["inspected"], changed);
    if changed {
        assert_eq!(installation["preopenedInstallerPid"], display["pid"]);
        assert!(at(&display["refused"]) >= at(&display["selected"]));
        assert!(at(&display["refused"]) < at(&display["expires"]));
        assert_eq!(
            display["status"],
            "Installer could not match the approved Agents. Check their identities and builds in Services."
        );
        assert_eq!(run["projects"], json!([]));
        assert_eq!(run["jobs"], json!([]));
        assert_eq!(run["delta"], json!([0, 0, 0]));
    } else {
        assert!(display.get("refused").is_none());
        assert!(installation.get("preopenedInstallerPid").is_none());
        assert_eq!(run["delta"], json!([12, 12]));
    }
}

#[test]
fn installed_inspection_is_bound_to_the_exact_pair_and_every_reopened_version() {
    let (root, _, _, _) = current();
    let pair = read_json(
        &root,
        "releases/usability-evidence/current/installed-lese-inspection-3.10.3.json",
    )
    .unwrap();
    assert_eq!(pair["kind"], "installed-lese-inspection");
    assert_eq!(pair["version"], "3.10.3");
    assert_eq!(pair["model"]["cloud"], false);
    digest(&pair["model"]["digest"]);
    let changed = &pair["changed"];
    let run = &pair["matched"];
    assert_eq!(changed["mode"], "--installed-peer-changed");
    assert_eq!(run["mode"], "--installed-peer");
    assert_ne!(changed["run"], run["run"]);
    check_native_inspection(changed, true);
    check_native_inspection(run, false);
    let shot =
        std::fs::read(root.join("docs/assets/screenshots/lese-agent-mismatch-3103.png")).unwrap();
    assert_eq!(
        changed["windowSha256"],
        format!("{:x}", Sha256::digest(shot))
    );
    let report = &run["report"];
    assert_eq!(report["mode"], run["mode"]);
    assert_eq!(report["model"], pair["model"]["name"]);
    assert_eq!(report["protocol"], pair["model"]["protocol"]);
    assert_eq!(report["version"], "0.5.1");
    assert_eq!(report["jobs"], 24);
    assert_eq!(report["accepted"], 9);
    assert_eq!(report["calls"], 9);
    digest(&report["sha256"]);
    assert_eq!(run["maxError"], report["errors"]);
    for metric in ["displacementMm", "stressMPa", "energyJ"] {
        assert!((0.0..1e-9).contains(&report["errors"][metric].as_f64().unwrap()));
    }
    let jobs = run["jobs"].as_array().unwrap();
    assert_eq!(jobs.len(), 24);
    let mut task_ids = BTreeSet::new();
    let mut version_ids = BTreeSet::new();
    for (index, row) in jobs.iter().enumerate() {
        assert_eq!(row["version"], index + 1);
        assert!(task_ids.insert(text(&row["jobId"])));
        assert!(version_ids.insert(text(&row["versionId"])));
        assert!(row["energyJ"].as_f64().unwrap() > 0.0);
    }
    for (i, member) in run["before"].as_array().unwrap().iter().enumerate() {
        let worker = format!("rust-agent-rpc@{}", text(&member["id"]));
        let count = jobs.iter().filter(|j| j["workerId"] == worker).count();
        assert_eq!(report["workers"][&worker], count);
        assert_eq!(run["delta"][i], count);
    }
    assert_eq!(run["designs"].as_array().unwrap().len(), 6);
    assert_eq!(run["brief"]["displacementMm"], 0.5);
    assert_eq!(run["brief"]["stressMPa"], 25);
    for (i, cases) in jobs.chunks_exact(4).enumerate() {
        let design = &run["designs"][i];
        let worst = |key: &str| {
            cases
                .iter()
                .map(|c| c[key].as_f64().unwrap())
                .fold(0.0, f64::max)
        };
        assert_eq!(design["number"], i + 1);
        assert_eq!(design["maxMm"].as_f64(), Some(worst("maxMm")));
        assert_eq!(design["peakMPa"].as_f64(), Some(worst("peakMPa")));
        assert_eq!(
            design["pass"],
            worst("maxMm") <= 0.5 && worst("peakMPa") <= 25.0
        );
        assert_eq!(design["pass"], i == 5);
    }
    assert_eq!(run["best"], 6);
    assert_eq!(report["best"], run["best"]);
}

fn text(value: &Value) -> &str {
    value.as_str().filter(|s| !s.is_empty()).unwrap()
}

fn digest(value: &Value) {
    let s = text(value);
    assert!(s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()));
}

fn at(value: &Value) -> u64 {
    value.as_u64().filter(|v| *v > 0).unwrap()
}

// Check the original intent, not just a successful read somewhere in this project.
fn verify_trial(trial: &Value, restart: bool) {
    assert_eq!(trial["passed"], true);
    let set = &trial["installation"];
    assert_eq!(set["version"], "3.10.3");
    assert_eq!(set["generation"], 1);
    digest(&set["payloadSha256"]);
    digest(&set["installerSha256"]);
    let candidates = trial["candidates"].as_array().unwrap();
    let snapshots = trial["snapshots"].as_array().unwrap();
    let last = snapshots.last().unwrap();
    let rows = last["rows"].as_array().unwrap();
    assert_eq!(rows.len(), if restart { 1 } else { 2 });
    assert_eq!(last["op"], "done");
    assert_eq!(last["pending"], json!([]));
    assert!(snapshots.iter().all(|s| s["jobs"] == 0));
    let mut pids = BTreeSet::new();
    assert_eq!(candidates.len(), 3);
    for name in ["Hub", "Workbench", "Installer"] {
        let window = last["windows"][name].as_array().unwrap();
        assert_eq!(window.len(), 1);
        assert!(pids.insert(at(&window[0])));
        let binary = candidates.iter().find(|c| c["product"] == name).unwrap();
        digest(&binary["sha256"]);
        if name == "Hub" {
            assert_eq!(binary["pid"], window[0]);
        }
        if restart && name == "Workbench" {
            assert_eq!(binary["sha256"], trial["restart"]["sha256"]);
        }
    }
    let first = &rows[0];
    let project = text(&first["project"]);
    let model = text(&first["model"]);
    let original = text(&first["id"]);
    assert_eq!(first["n"], 1);
    assert_eq!(first["loads"], json!([-140, -90, -90]));
    digest(&first["hash"]);
    let trace = trial["trace"].as_array().unwrap();
    let writes: Vec<_> = trace
        .iter()
        .filter(|event| event["method"] != "GET")
        .collect();
    assert_eq!(writes.len(), rows.len() + 1);
    assert!(
        writes
            .iter()
            .all(|w| w["method"] == "POST" && w["status"] == 201)
    );
    assert_eq!(writes[0]["path"], "/api/v1/projects");
    let held = writes[1];
    assert_eq!(held["path"], format!("/api/v1/projects/{project}/models"));
    assert_eq!(held["reason"], "operator");
    digest(&held["receiptSha256"]);
    digest(&held["requestSha256"]);
    let committed = at(&held["committed"]);
    let released = at(&held["released"]);
    assert!(
        at(&writes[0]["at"]) < at(&held["at"])
            && at(&held["at"]) <= committed
            && committed < released
    );
    let original_read = snapshots
        .iter()
        .find(|s| s["pending"].as_array().is_some_and(|p| p.len() == 1))
        .unwrap();
    assert_eq!(original_read["rows"], json!([first]));
    let intent = &original_read["pending"][0];
    assert_eq!(intent["parentId"], project);
    assert_eq!(intent["operation"], "model");
    let id = text(&intent["requestId"]);
    assert_eq!(
        held["requestIdSha256"],
        format!("{:x}", Sha256::digest(id.as_bytes()))
    );
    let route = format!("/api/v1/checkpoints/model/{project}/{id}");
    let lookups: Vec<_> = trace
        .iter()
        .filter(|event| event["method"] == "GET")
        .map(|event| {
            assert_eq!(event["path"], route);
            assert_eq!(event["status"], 200);
            at(&event["at"])
        })
        .collect();
    assert!(!lookups.is_empty());
    if restart {
        let r = &trial["restart"];
        assert_eq!(r["before"], original_read["pending"]);
        assert_eq!(r["before"], r["after"]);
        assert_eq!(r["windows"]["Workbench"], json!([r["old"]]));
        assert_eq!(last["windows"]["Workbench"], json!([r["pid"]]));
        assert!(!pids.contains(&at(&r["old"])));
        for owner in ["Hub", "Installer"] {
            assert_eq!(r["windows"][owner], last["windows"][owner]);
        }
        assert!(
            committed <= at(&r["killed"])
                && at(&r["killed"]) <= released
                && released <= at(&r["reopened"])
        );
        assert!(
            lookups
                .iter()
                .all(|&t| t >= at(&r["reopened"]) && t < at(&last["at"]))
        );
        assert!(
            trial["receiptPanel"]
                .as_array()
                .unwrap()
                .contains(&json!("Saved"))
        );
    } else {
        assert_eq!(original_read["op"], "release");
        assert_eq!(original_read["windows"], last["windows"]);
        assert_eq!(held["clientClosed"], false);
        assert_eq!(
            writes[2]["path"],
            format!("/api/v1/models/{model}/versions/after/{original}")
        );
        assert_eq!(rows[1]["n"], 2);
        assert_eq!(rows[1]["project"], project);
        assert_eq!(rows[1]["model"], model);
        assert_ne!(text(&rows[1]["id"]), original);
        assert_ne!(rows[1]["hash"], first["hash"]);
        digest(&rows[1]["hash"]);
        assert_eq!(rows[1]["loads"], json!([-175, -90, -90]));
        let op = &trial["operator"];
        let actions = op["actions"].as_array().unwrap();
        let time = |name: &str| at(&actions.iter().find(|e| e["action"] == name).unwrap()["at"]);
        let take = time("hub-take");
        let edit = time("edit N2");
        assert!(
            committed < take
                && take < time("Check receipt")
                && time("Check receipt") < time("Open saved version")
                && time("Open saved version") < edit
                && edit < released
        );
        assert!(lookups.iter().any(|&t| t > take && t < edit));
        assert!(
            released <= at(&held["sent"])
                && at(&held["sent"]) < at(&op["afterRelease"]["at"])
                && at(&op["afterRelease"]["at"]) < at(&writes[2]["at"])
        );
        let load = json!("N2 0.60 0.26 -175");
        assert!(op["beforeRelease"].as_array().unwrap().contains(&load));
        assert!(
            op["afterRelease"]["observed"]
                .as_array()
                .unwrap()
                .contains(&load)
        );
        assert!(
            op["versions"][0]
                .as_array()
                .unwrap()
                .contains(&json!("N2 0.60 0.26 -140"))
        );
        assert!(op["versions"][1].as_array().unwrap().contains(&load));
    }
    let exported = &trial["independent"];
    assert_eq!(exported["method"], "fresh-editor-library-export");
    assert_eq!(exported["project"], project);
    assert_eq!(exported["model"], model);
    assert_eq!(exported["latest"], rows.last().unwrap()["id"]);
    assert_eq!(exported["versionCount"], rows.len());
    assert_eq!(exported["forcesY_N"], rows.last().unwrap()["loads"]);
    assert_eq!(exported["nodes"], 11);
    assert_eq!(exported["elements"], 19);
    assert_eq!(exported["writes"], 0);
    digest(&exported["sha256"]);
}

#[test]
fn installed_restart_and_takeover_reconcile_their_own_requests() {
    let proof = receipt();
    assert_eq!(proof["restart"]["mode"], "--installed-restart");
    assert_eq!(proof["takeover"]["mode"], "--installed-pending");
    verify_trial(&proof["restart"], true);
    verify_trial(&proof["takeover"], false);
    verify_trial(&proof["priorTakeover"], false);
    let alert = "A request is in flight.";
    assert!(
        proof["priorTakeover"]["operator"]["versions"]
            .to_string()
            .contains(alert)
    );
    assert!(!proof["takeover"]["operator"].to_string().contains(alert));
    let (root, _, _, _) = current();
    let path = "docs/assets/screenshots/lese-installed-recovery-3103.png";
    assert_eq!(proof["takeover"]["window"], path);
    let shot = std::fs::read(root.join(path)).unwrap();
    assert_eq!(
        proof["takeover"]["windowSha256"],
        format!("{:x}", Sha256::digest(shot))
    );
    let interrupted = &proof["interruptedTransport"];
    assert_eq!(interrupted["passed"], false);
    assert_eq!(interrupted["businessCalls"], 0);
    assert_eq!(interrupted["observed"][0]["jobs"], 0);
    let failed = proof["negativeControls"].as_array().unwrap();
    assert!(
        failed
            .iter()
            .all(|trial| trial["passed"] == false && trial.get("independent").is_none())
    );
    assert_eq!(failed[0]["restart"]["before"], json!([]));
    assert_eq!(failed[1]["restart"]["before"].as_array().unwrap().len(), 1);
    assert_ne!(
        proof["restart"]["independent"]["project"],
        proof["takeover"]["independent"]["project"]
    );
}

#[path = "installed_owner_recalibration_tests.rs"]
mod owners;
