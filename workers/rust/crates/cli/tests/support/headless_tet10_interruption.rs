use super::{
    LiveServer, agent_support::LiveAgent, live_server::start_tet10_server,
    orchestra_completion::http_json,
};
use serde_json::{Value, json};
use std::{
    error::Error,
    fs,
    path::PathBuf,
    thread,
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn Error>>;

fn admit(server: &LiveServer, body: &Value) -> Result<String> {
    let until = Instant::now() + Duration::from_secs(35);
    loop {
        let (code, health) = http_json(server.port, "/api/health", None)?;
        assert_eq!(code, 200);
        if health["workflow_recovery"]["lease"]["status"] == "owner" {
            break;
        }
        if Instant::now() >= until {
            return Err(format!(
                "Orchestra has not acquired the writer lease: {}",
                health["workflow_recovery"]
            )
            .into());
        }
        thread::sleep(Duration::from_millis(100));
    }
    let (status, receipt) = http_json(
        server.port,
        "/api/v1/workflows/graph/jobs",
        Some(body.clone()),
    )?;
    assert_eq!(status, 202, "{receipt}");
    Ok(receipt["job"]["job_id"]
        .as_str()
        .ok_or("missing job id")?
        .into())
}

fn read(server: &LiveServer, job: &str) -> Result<Value> {
    let (status, receipt) = http_json(server.port, &format!("/api/v1/jobs/{job}"), None)?;
    assert_eq!(status, 200);
    assert_eq!(receipt["job"]["job_id"], job);
    Ok(receipt)
}

fn terminal(server: &LiveServer, job: &str) -> Result<Value> {
    let until = Instant::now() + Duration::from_secs(30);
    loop {
        let receipt = read(server, job)?;
        if matches!(
            receipt["job"]["status"].as_str(),
            Some("failed" | "cancelled" | "completed")
        ) {
            return Ok(receipt);
        }
        if Instant::now() >= until {
            return Err(format!("non-terminal job: {}", receipt["job"]).into());
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[test]
#[ignore = "uses the browser-generated background study, a local Orchestra and a disposable Rust Agent"]
fn middle_grid_process_loss() -> Result<()> {
    let path = PathBuf::from(
        std::env::var_os("KYUUBIKI_TEST_TET10_STUDY").ok_or("missing browser handoff")?,
    );
    let study: Value = serde_json::from_slice(&fs::read(&path)?)?;
    assert_eq!(study["graph"]["id"], "workflow.solid-refinement-p2-v1");
    let mut agent = LiveAgent::start_with_solver_hold("result_nodes", "solve_solid_tetra_p2", "1")?;
    let marker = agent.root.join("interrupt-middle");
    let trace = agent.root.join("tet10-dispatches");
    let db = agent.root.join("study.sqlite3");
    fs::write(&marker, "")?;
    let server = start_tet10_server(agent.port(), &agent.root, &db)?;
    let job = admit(&server, &study)?;
    let until = Instant::now() + Duration::from_secs(15);
    let incarnation = loop {
        let state = agent.request("tet10-checkpoint", "describe_agent", json!({}))?;
        if state["result"]["solver_control"]["active"]
            .as_array()
            .is_some_and(|rows| {
                rows.iter().any(|r| {
                    r["job_id"] == job
                        && r["checkpoint"]["stage"] == "result_nodes"
                        && r["checkpoint"]["completed_steps"] == 64
                })
            })
        {
            break state["result"]["lifecycle"]["process_instance_id"]
                .as_str()
                .ok_or("missing process identity")?
                .to_owned();
        }
        if Instant::now() >= until {
            return Err(format!(
                "middle grid not held: {} trace={:?}",
                read(&server, &job)?["job"],
                fs::read_to_string(&trace)
            )
            .into());
        }
        thread::sleep(Duration::from_millis(20));
    };
    let before = format!("{job} 8 call\n{job} 8 ok\n{job} 27 call\n");
    assert_eq!(fs::read_to_string(&trace)?, before);
    // This kills and reaps only this fixture's owned child, never a discovered process.
    agent.stop_process()?;
    let interrupted = terminal(&server, &job)?;
    assert_eq!(
        interrupted["job"]["status"], "failed",
        "{}",
        interrupted["job"]
    );
    for level in [1, 2, 4] {
        assert!(
            interrupted["result"]["artifacts"]
                .get(format!("output_{level}.result"))
                .is_none()
        );
    }
    let failed_trace = format!("{before}{job} 27 error\n");
    assert_eq!(
        interrupted["result"]["recovery"]["resumable_solid_grids"],
        json!(["solid_1"])
    );
    assert_eq!(fs::read_to_string(&trace)?, failed_trace);
    fs::remove_file(marker)?;
    fs::remove_file(&agent.hold_path)?;
    drop(server);
    agent.start_process()?;
    let fresh = agent.request("new-process", "describe_agent", json!({}))?;
    assert_ne!(
        fresh["result"]["lifecycle"]["process_instance_id"]
            .as_str()
            .ok_or("missing restarted identity")?,
        incarnation
    );
    let server = start_tet10_server(agent.port(), &agent.root, &db)?;
    assert_eq!(read(&server, &job)?, interrupted);
    assert_eq!(fs::read_to_string(&trace)?, failed_trace);
    let new_job = admit(&server, &study)?;
    assert_ne!(job, new_job);
    let completed = terminal(&server, &new_job)?;
    assert_eq!(
        completed["job"]["status"], "completed",
        "{}",
        completed["job"]
    );
    for (level, count) in [(1, 27), (2, 125), (4, 729)] {
        let r = &completed["result"]["artifacts"][format!("output_{level}.result")];
        assert_eq!(r["element_order"], "P2");
        assert_eq!(r["nodes"].as_array().ok_or("missing nodes")?.len(), count);
    }
    let mut expected = failed_trace;
    for n in [8, 27, 125] {
        expected += &format!("{new_job} {n} call\n{new_job} {n} ok\n");
    }
    assert_eq!(fs::read_to_string(&trace)?, expected);
    let mut retry = study.clone();
    retry["resume_from_job_id"] = json!(job);
    for changed in ["inputs", "project", "graph"] {
        let mut wrong = retry.clone();
        match changed {
            "inputs" => wrong["input_artifacts"]["seed_4"]["nodes"][0]["load_x"] = json!(3),
            "project" => wrong["project_id"] = json!("another-project"),
            _ => wrong["graph"]["version"] = json!("1.0.1"),
        }
        let (code, reason) = http_json(server.port, "/api/v1/workflows/graph/jobs", Some(wrong))?;
        assert_eq!(code, 422, "{reason}");
        assert!(
            reason
                .to_string()
                .contains("solid_grid_resume_unavailable_or_mismatched"),
            "{reason}"
        );
    }
    assert_eq!(fs::read_to_string(&trace)?, expected);
    if let Some(other) = std::env::var_os("KYUUBIKI_TEST_TET10_OTHER_AGENT") {
        let original_build = &fresh["result"]["solver_build"];
        assert!(original_build["executable_sha256"].is_string());
        agent.stop_process()?;
        agent.start_process_with_binary(other.as_ref())?;
        let alternate = agent.request("alternate-build", "describe_agent", json!({}))?;
        let digest = &alternate["result"]["solver_build"]["executable_sha256"];
        assert!(digest.is_string());
        assert_ne!(digest, &original_build["executable_sha256"]);
        let mixed = admit(&server, &retry)?;
        let failed = terminal(&server, &mixed)?;
        assert_eq!(failed["job"]["status"], "failed", "{}", failed["job"]);
        assert_eq!(
            failed["result"]["recovery"]["failure"],
            json!({"reason_code":"solid_grid_resume_solver_build_mismatch","node_id":"solid_2"}),
            "{}",
            failed["job"]
        );
        assert!(
            failed["result"]["artifacts"]
                .get("output_4.result")
                .is_none()
        );
        expected += &format!("{mixed} 27 call\n{mixed} 27 error\n");
        assert_eq!(fs::read_to_string(&trace)?, expected);
        fs::write(
            path.with_file_name("build-mismatch.json"),
            serde_json::to_vec(&failed)?,
        )?;
        agent.stop_process()?;
        agent.start_process()?;
    }
    let resumed_job = admit(&server, &retry)?;
    assert_ne!(resumed_job, job);
    let resumed = terminal(&server, &resumed_job)?;
    assert_eq!(resumed["result"]["recovery"]["resumed_from_job_id"], job);
    assert_eq!(resumed["job"]["status"], "completed", "{}", resumed["job"]);
    for level in [1, 2, 4] {
        let key = format!("output_{level}.result");
        assert_eq!(
            resumed["result"]["artifacts"][&key],
            completed["result"]["artifacts"][&key]
        );
    }
    for n in [27, 125] {
        expected += &format!("{resumed_job} {n} call\n{resumed_job} {n} ok\n");
    }
    assert_eq!(fs::read_to_string(&trace)?, expected);
    assert_eq!(read(&server, &job)?, interrupted);
    fs::write(
        path.with_file_name("receipts.json"),
        serde_json::to_vec(&json!([interrupted, completed, resumed]))?,
    )?;
    Ok(())
}
