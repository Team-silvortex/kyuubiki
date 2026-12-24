use super::super::qualifications;
use super::{Value, at, current, digest, json, read_json, text};

#[test]
fn installed_save_owner_checks_old_and_new_commit_independently() {
    verify(false);
}

#[test]
fn installed_inflight_version_never_adopts_the_replacement() {
    verify(true);
}

fn verify(inflight: bool) {
    let (root, tensor, _, _) = current();
    let file = if inflight {
        "releases/usability-evidence/current/installed-checkpoint-inflight-3.10.3.json"
    } else {
        "releases/usability-evidence/current/installed-checkpoint-owner-3.10.3.json"
    };
    let r = read_json(&root, file).unwrap();
    let original_reads = if inflight { 4 } else { 3 };
    assert_eq!(text(&r["command"]).ends_with(" --inflight"), inflight);
    assert_eq!(r["schema"], "kyuubiki.installed-checkpoint-owner-proof/v1");
    assert_eq!(r["passed"], true);
    assert_eq!(r["sameSlot"], true);
    assert_eq!(r["desktop"]["version"], "3.10.3");
    assert_eq!(r["failed"]["passed"], false);
    assert_ne!(
        r["failed"]["editor"]["sha256"],
        r["editor"]["original"]["sha256"]
    );
    assert_ne!(
        r["editor"]["served"]["sha256"],
        r["editor"]["original"]["sha256"]
    );
    for value in [
        &r["rawSha256"],
        &r["failed"]["rawSha256"],
        &r["desktop"]["payloadSha256"],
        &r["desktop"]["installerSha256"],
        &r["editor"]["served"]["sha256"],
        &r["editor"]["original"]["sha256"],
    ] {
        digest(value);
    }
    let trace = r["trace"].as_array().unwrap();
    let posts: Vec<_> = trace.iter().filter(|e| e["method"] == "POST").collect();
    let reads: Vec<_> = trace.iter().filter(|e| e["method"] == "GET").collect();
    assert_eq!(
        (trace.len(), posts.len(), reads.len()),
        (original_reads + 6, 2, original_reads + 4)
    );
    let project = text(&r["project"]);
    for post in &posts {
        assert_eq!(post["path"], format!("/api/v1/projects/{project}/models"));
        assert_eq!(post["status"], 201);
        for field in [
            "requestIdSha256",
            "requestSha256",
            "payloadSha256",
            "receiptSha256",
        ] {
            digest(&post[field]);
        }
    }
    assert_ne!(posts[0]["requestIdSha256"], posts[1]["requestIdSha256"]);
    assert_eq!(posts[0]["payloadSha256"], posts[1]["payloadSha256"]);
    let restart = &r["restart"];
    let binary = r["candidates"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["product"] == "Workbench")
        .unwrap();
    digest(&binary["sha256"]);
    assert_eq!(binary["sha256"], restart["sha256"]);
    assert_eq!(binary["pid"], restart["old"]);
    assert_ne!(restart["old"], restart["pid"]);
    assert_ne!(restart["pid"], r["second"]);
    let times = [
        &posts[0]["committed"],
        &restart["killed"],
        &posts[0]["released"],
        &restart["reopened"],
        &reads[0]["at"],
        &reads[1]["at"],
        &reads[2]["at"],
        &posts[1]["at"],
        &posts[1]["committed"],
        &posts[1]["disconnected"],
        &reads[original_reads]["at"],
    ];
    assert!(times.windows(2).all(|pair| at(pair[0]) <= at(pair[1])));
    assert_eq!(posts[0]["reason"], "workbench-exited");
    for (i, read) in reads.iter().enumerate() {
        assert_eq!(
            read["path"],
            format!("/api/v1/checkpoints/model/{project}/:request")
        );
        assert_eq!(
            read["requestIdSha256"],
            posts[usize::from(i >= original_reads)]["requestIdSha256"]
        );
        assert_eq!(read["status"], 200);
        assert_eq!(read["checkpoint"], "committed");
    }
    let points: Vec<_> = r["points"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|p| p["op"] != "check")
        .collect();
    // Both trials start with the same first commit. In the race, W1's lookup
    // precedes W2's clear, and the clear and second save run back-to-back.
    let mut steps = vec![("cut", 0), ("second", 1), ("both", 2)];
    if !inflight {
        steps.push(("released", 3));
    }
    let replacement = steps.len();
    steps.extend([
        ("replacement", original_reads),
        ("stale", original_reads),
        ("checked", original_reads + 1),
        ("opened", original_reads + 2),
        ("rechecked", original_reads + 3),
        ("done", original_reads + 4),
    ]);
    assert_eq!(steps.len(), points.len());
    let rows = points[replacement]["committed"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    for field in ["model", "version", "ref"] {
        assert_ne!(text(&rows[0][field]), text(&rows[1][field]));
    }
    assert_eq!(rows[0]["payload"], rows[1]["payload"]);
    assert!(
        points
            .windows(2)
            .all(|p| at(&p[0]["at"]) <= at(&p[1]["at"]))
    );
    for (n, (p, (step, count))) in points.iter().zip(steps).enumerate() {
        let owner = usize::from(n >= replacement);
        assert_eq!(p["op"], step);
        assert_eq!(p["writes"], owner + 1);
        assert_eq!(p["reads"], count);
        if count > 0 {
            assert!(at(&reads[count - 1]["at"]) <= at(&p["at"]));
        }
        if count < reads.len() {
            assert!(at(&p["at"]) <= at(&reads[count]["at"]));
        }
        if n >= 2 {
            let ids = p["pid"].as_array().unwrap();
            assert!(ids.len() == 2 && ids.contains(&restart["pid"]) && ids.contains(&r["second"]));
        }
        if matches!(step, "released" | "done") {
            assert_eq!(p["refs"], json!([]));
        } else {
            let id = text(&rows[owner]["ref"]);
            digest(&rows[owner]["ref"]);
            assert_eq!(p["refs"], json!([&id[..8]]));
        }
        assert_eq!(p["committed"], json!(rows[..=owner]));
    }
    if inflight {
        verify_late_read(&r, rows, &reads, posts[1], points[replacement]);
    }
    assert_eq!(r["nativeOpenCount"], 2);
    let opened = r["opens"].as_array().unwrap();
    assert_eq!(opened[0]["path"], "/api/v1/projects");
    assert_eq!(
        opened[1]["path"],
        format!("/api/v1/model-versions/{}", text(&rows[1]["version"]))
    );
    assert!(at(&reads[original_reads + 1]["at"]) <= at(&opened[0]["at"]));
    assert!(at(&opened[0]["at"]) <= at(&opened[1]["at"]));
    assert!(at(&opened[1]["at"]) <= at(&reads[original_reads + 2]["at"]));
    for e in opened {
        assert_eq!(e["status"], 200);
    }
    let exports = r["exports"].as_array().unwrap();
    assert_eq!(exports.len(), 2);
    for (row, export) in rows.iter().zip(exports) {
        assert_eq!(export["project"], project);
        assert_eq!(export["method"], "fresh-editor-library-export");
        assert_eq!(export["model"], row["model"]);
        assert_eq!(export["latest"], row["version"]);
        assert_eq!(export["versionCount"], 2);
        assert_eq!(export["writes"], 0);
        digest(&export["sha256"]);
        digest(&row["payload"]);
        assert_eq!(export["bar"]["elements"], 6);
        assert_eq!(export["bar"]["tip_force"], 1800);
        let id = text(&row["model"]);
        assert!(
            r["windowRows"]
                .as_array()
                .unwrap()
                .iter()
                .any(|s| text(s).ends_with(&id[id.len() - 8..]))
        );
    }
    assert_ne!(exports[0]["sha256"], exports[1]["sha256"]);
    let scopes = qualifications::evaluate(&tensor, "workbench-shell", "persistence_provenance");
    let scope = scopes
        .iter()
        .find(|s| s["id"] == "workbench-uncertain-write-recovery-ui")
        .unwrap();
    assert!(
        scope["claims"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "workbench-installed-checkpoint-owner-3103")
    );
    assert_eq!(scope["met"], false);
    assert_eq!(scope["achieved_grade"], "verified");
}

fn verify_late_read(
    r: &Value,
    rows: &[Value],
    reads: &[&Value],
    post: &Value,
    replacement: &Value,
) {
    let old = &r["inFlight"];
    assert_eq!(old["method"], "GET");
    assert_eq!(
        old["path"],
        format!("/api/v1/model-versions/{}", text(&rows[0]["version"]))
    );
    assert_eq!(old["status"], 200);
    assert_eq!(old["reason"], "replacement-committed");
    assert_eq!(old["clientClosed"], false);
    digest(&old["sha256"]);
    let order = [
        &reads[2]["at"],
        &old["at"],
        &old["held"],
        &reads[3]["at"],
        &post["at"],
        &post["committed"],
        &old["released"],
        &old["sent"],
        &replacement["at"],
        &reads[4]["at"],
    ];
    assert!(order.windows(2).all(|p| at(p[0]) <= at(p[1])));
    assert!(at(&old["sent"]) - at(&old["at"]) < 15_000);
    let timeout = &r["failed"]["inFlight"];
    assert!(at(&timeout["sent"]) >= at(&timeout["at"]) + 15_000);
    let prefix = &text(&rows[1]["ref"])[..8];
    assert_eq!(r["unchecked"], prefix);
    assert_ne!(prefix, &text(&rows[0]["ref"])[..8]);
    let shown = r["visibleAfterLateRead"].as_array().unwrap();
    assert!(
        shown
            .iter()
            .any(|v| text(v).contains(&format!("1. {prefix} "))
                && text(v).ends_with(text(&r["project"])))
    );
    for suffix in ["AXStaticText Check receipt", "AXStaticText manual-study"] {
        assert!(shown.iter().any(|v| text(v).ends_with(suffix)));
    }
}
