use super::agent_support::{LiveAgent, wait_for_lifecycle};
use super::diagnostic_domains::DOMAINS;
use super::orchestra_completion::http_json;
use super::{Scratch, repo_root, start_live_server_with_agent};
use kyuubiki_headless_sdk::{
    TASK_DIGEST_TYPED_V2, prepare_operator_task_payload, seal_operator_task_digest,
};
use kyuubiki_protocol::{canonical_json, verify_operator_task_digest};
use serde_json::{Value, json};
use std::{error::Error, fs, process::Command};

#[allow(dead_code)]
#[path = "operator_download_fixture.rs"]
mod download;
#[path = "operator_package.rs"]
mod package;

fn elixir_authored(inputs: &Value, scratch: &Scratch) -> Result<Vec<Value>, Box<dyn Error>> {
    let path = scratch.0.join("typed-authoring-input.json");
    fs::write(&path, serde_json::to_vec(inputs)?)?;
    let output = Command::new("mix")
        .args([
            "run",
            "--no-start",
            "-r",
            "test/support/task_digest_v2_authoring.exs",
            "-e",
            "KyuubikiWeb.TestSupport.TaskDigestV2Authoring.main(System.argv())",
            "--",
        ])
        .arg(path)
        .env("MIX_ENV", "test")
        .current_dir(repo_root().join("apps/web"))
        .output()?;
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout)?;
    let json = stdout
        .lines()
        .find_map(|line| line.strip_prefix("TASK_DIGEST_V2_AUTHORED "))
        .ok_or("Elixir authoring output missing")?;
    Ok(serde_json::from_str(json)?)
}

// The same operator and library can also be enabled locally. That is a
// different binding, even when a central Agent could fetch it successfully.
fn check_local_binding(port: u16, scratch: &Scratch) -> Result<(), Box<dyn Error>> {
    use kyuubiki_installer::{install_operator_package_into, project_operator_in};
    use kyuubiki_protocol::{ProjectOperatorOperation as Op, ProjectOperatorRequest};

    let store = scratch.0.join("bound-project");
    install_operator_package_into(&package::template_package_root(), &store)?;
    let project = |operation| {
        project_operator_in(
            &store,
            ProjectOperatorRequest {
                project_id: "bound".into(),
                scope: "a".repeat(64),
                platform: None,
                operation,
            },
        )
    };
    let pin = project(Op::List)?
        .installed
        .pop()
        .ok_or("no project package")?;
    project(Op::Enable {
        package: pin.clone(),
    })?;
    let task = project(Op::Prepare {
        package: pin,
        operator_id: download::PACKAGE.into(),
        task_id: "bound-project".into(),
        input: json!({"values":[2,4,8]}),
        config: json!({}),
    })?
    .task
    .ok_or("no project task")?;
    let payload = json!({"task":task});
    prepare_operator_task_payload(&payload)?;
    let (status, verified) = http_json(
        port,
        "/api/v1/operator-tasks/prepare",
        Some(payload.clone()),
    )?;
    assert_eq!(status, 200, "{verified}");
    assert_eq!(verified["execution_mode"], "local_bundle");
    assert_eq!(verified["task_digest"], task["integrity"]["task_digest"]);
    let (status, failed) = http_json(port, "/api/v1/operator-tasks/execute", Some(payload))?;
    assert_eq!(status, 422, "{failed}");
    assert_eq!(failed["error_code"], "operator_task_requires_bound_agent");

    let batch = json!({
        "quality_execution_batch_contract":"kyuubiki.quality_execution_batch/v1",
        "tasks":[{"case_id":"bound","task_ir":task}]
    });
    let (status, result) = http_json(
        port,
        "/api/v1/operator-tasks/execute-batch",
        Some(json!({"batch":batch})),
    )?;
    assert_eq!(status, 200, "{result}");
    assert_eq!(result["ok_count"], 0);
    assert_eq!(result["error_count"], 1);
    let failure = &result["failure_receipts"][0];
    assert_eq!(failure["task_digest"], verified["task_digest"]);
    assert_eq!(failure["reason_code"], failed["error_code"]);
    assert_eq!(failure["failure_stage"], "select_execution_target");
    assert_eq!(
        failure["recovery"]["required_action"],
        "submit_to_bound_project_agent"
    );
    Ok(())
}

#[test]
#[ignore = "requires Elixir and the prebuilt operator-crate-template cdylib"]
fn external_descriptor_runs_through_orchestra_and_agent_without_builtin_registration()
-> Result<(), Box<dyn Error>> {
    use download::{DownloadFixture, PACKAGE};
    use package::{template_library_path, template_packages_root};
    use std::net::TcpListener;

    assert!(!kyuubiki_engine::is_supported_workflow_operator(PACKAGE));
    let scratch = Scratch::new()?;
    let fixture =
        DownloadFixture::complete(fs::read(template_library_path(&template_packages_root()))?);
    let packages = scratch.0.join("store/packages");
    fs::create_dir_all(&packages)?;
    let reservation = TcpListener::bind("127.0.0.1:0")?;
    let port = reservation.local_addr()?.port();
    let agent = package::LiveAgent::start_orchestrated_reserved(
        &packages,
        &fixture.url,
        "test-token",
        reservation,
    )?;
    let server = super::live_server::start_live_server_with_described_agents(port, &scratch.0)?;
    let (status, lookup) = http_json(server.port, &format!("/api/v1/operators/{PACKAGE}"), None)?;
    assert_eq!(status, 404, "{lookup}");
    assert_eq!(lookup["error"], "operator_not_found");
    check_local_binding(server.port, &scratch)?;
    assert_eq!(
        fixture.request_count(),
        0,
        "no central fetch for local packages"
    );
    let inputs = json!([{
        "operator_id":PACKAGE, "family":"template_summary", "package_version":"0.1.0",
        "integrity":{"algorithm":"sha256","digest":fixture.digest},
        "raw":{"values":[2.0,4.0,8.0]}, "config":{}, "task_id":"external-descriptor-live"
    }]);
    let tasks = elixir_authored(&inputs, &scratch)?;
    let [task] = tasks.as_slice() else {
        return Err("expected one compiled Task IR".into());
    };
    verify_operator_task_digest(task).unwrap();
    let payload = json!({"task":task});
    prepare_operator_task_payload(&payload)?;
    let (status, prepared) = http_json(
        server.port,
        "/api/v1/operator-tasks/prepare",
        Some(payload.clone()),
    )?;
    assert_eq!(status, 200, "{prepared}");
    assert_eq!(prepared["task_digest"], task["integrity"]["task_digest"]);
    assert_eq!(
        fixture.request_count(),
        0,
        "prepare must not download packages"
    );

    // A valid digest alone cannot rebind an author's version at execution time.
    let mut wrong_version = task.clone();
    wrong_version["execution_program"]["package_version"] = json!("0.2.0");
    wrong_version["runtime_hints"]["package_version"] = json!("0.2.0");
    let mut wrong_library = task.clone();
    wrong_library["execution_program"]["package_integrity"]["digest"] = json!("0".repeat(64));
    for mut conflict in [wrong_version, wrong_library] {
        seal_operator_task_digest(&mut conflict, TASK_DIGEST_TYPED_V2)?;
        verify_operator_task_digest(&conflict).unwrap();
        assert!(prepare_operator_task_payload(&json!({"task": &conflict})).is_err());
        let (status, blocked) = http_json(
            server.port,
            "/api/v1/operator-tasks/execute",
            Some(json!({"task":conflict})),
        )?;
        assert_eq!(status, 422, "{blocked}");
        assert_eq!(blocked["error_code"], "operator_task_mirror_mismatch");
        assert_eq!(fixture.request_count(), 0, "rejected before package fetch");
    }

    let (status, receipt) =
        http_json(server.port, "/api/v1/operator-tasks/execute", Some(payload))?;
    assert_eq!(status, 200, "{receipt}");
    assert_eq!(receipt["status"], "executed", "{receipt}");
    let result = &receipt["result"];
    assert_eq!(result["task_digest"], prepared["task_digest"]);
    assert_eq!(result["operator_id"], PACKAGE);
    assert_eq!(
        result["execution_runtime_status"],
        "external_operator_package_executed"
    );
    let package = &result["operator_package_execution"];
    assert_eq!(package["origin"], "bound_orchestra_fetch");
    assert_eq!(package["integrity_verified"], true);
    assert_eq!(package["entrypoint_sha256"], fixture.digest);
    assert_eq!(
        fixture.request_count(),
        3,
        "one resolve, manifest and library"
    );
    assert_eq!(result["result"]["summary"]["count"], 3);
    assert_eq!(result["result"]["summary"]["sum"], 14.0);
    let alive = agent.request("after-execute", "describe_agent", json!({}))?;
    assert_eq!(alive["ok"], true);
    Ok(())
}

// Check the actual wire namespace, not just the smaller list of workflow nodes.
// This is preflight only: no project package is installed or executed here.
fn check_solver_namespace(port: u16) -> Result<(), Box<dyn Error>> {
    use kyuubiki_protocol::{
        ProjectOperatorEntry, ProjectOperatorPin, RpcProtocolDescriptor,
        build_project_operator_task,
    };

    let id = "solve.example_extension";
    let pin = ProjectOperatorPin {
        package_id: "example".into(),
        package_version: "1.0.0".into(),
        manifest_sha256: "a".repeat(64),
        entrypoint_sha256: "b".repeat(64),
        operators: vec![ProjectOperatorEntry {
            operator_id: id.into(),
            kind: "solver".into(),
        }],
    };
    let task = build_project_operator_task("project", &pin, id, "preflight", json!({}), json!({}))?;
    let prepare = |t: &Value| {
        http_json(
            port,
            "/api/v1/operator-tasks/prepare",
            Some(json!({"task":t})),
        )
    };
    let sdk = prepare_operator_task_payload(&json!({"task": &task}))?;
    assert_eq!(sdk["status"], "verified");
    assert_eq!(sdk["task_digest"], task["integrity"]["task_digest"]);
    let (status, result) = prepare(&task)?;
    assert_eq!(status, 200, "{result}");
    assert_eq!(result["task_digest"], task["integrity"]["task_digest"]);

    let mut checked = 0;
    for method in RpcProtocolDescriptor::solver_agent_default().methods {
        let name = serde_json::to_value(method)?;
        let Some(suffix) = name.as_str().and_then(|s| s.strip_prefix("solve_")) else {
            continue;
        };
        let id = format!("solve.{suffix}");
        let mut conflict = task.clone();
        conflict["operator"]["id"] = json!(id);
        conflict["execution_program"]["program_id"] = json!(id);
        conflict["execution_program"]["entrypoint"]["name"] = json!(id);
        seal_operator_task_digest(&mut conflict, TASK_DIGEST_TYPED_V2)?;
        verify_operator_task_digest(&conflict).unwrap();
        assert!(
            prepare_operator_task_payload(&json!({"task": &conflict})).is_err(),
            "{id}"
        );
        let (status, rejected) = prepare(&conflict)?;
        assert_eq!(status, 422, "{id} {rejected}");
        assert_eq!(
            rejected["error_code"], "operator_task_execution_abi_mismatch",
            "{id}"
        );
        checked += 1;
    }
    assert!(checked > 0);
    println!("Checked solver package conflicts for {checked} RPC methods");
    Ok(())
}

#[test]
fn real_rust_and_elixir_typed_tasks_are_verified_independently_by_agent_and_http()
-> Result<(), Box<dyn Error>> {
    let agent = LiveAgent::start()?;
    let server = start_live_server_with_agent(Some(agent.port()))?;
    let scratch = Scratch::new()?;
    let config =
        json!({"numeric_probe":[1e-30, 1e-300, 5e-324, -0.0, 0.33333333333333337, 1, 1.0]});
    let inputs = json!(
        DOMAINS
            .iter()
            .map(|domain| json!({"operator_id":domain.diagnostic,
        "family":domain.name, "raw":domain.raw(), "config":config,
        "task_id":format!("typed-elixir-{}",domain.name)}))
            .collect::<Vec<_>>()
    );
    // The old fixture labeled native diagnostics as a concrete central package.
    // Preserve that input as a negative control: it must not run by ID alone.
    let mut authored = inputs.clone();
    let mut shadow = inputs[0].clone();
    shadow["task_id"] = json!("typed-namesake");
    shadow["package_version"] = json!("test-v2");
    authored.as_array_mut().unwrap().push(shadow);
    let mut elixir = elixir_authored(&authored, &scratch)?;
    let remote = elixir.pop().ok_or("missing central binding control")?;
    assert_eq!(elixir.len(), DOMAINS.len());
    check_solver_namespace(server.port)?;
    assert_eq!(remote["runtime_hints"]["execution_mode"], "orchestra_fetch");
    wait_for_lifecycle(&agent, "accepting", 0)?;
    let blocked = agent.request(
        "typed-namesake",
        "run_operator_task_ir",
        json!({"mode":"execute","task_ir":remote}),
    )?;
    assert_eq!(blocked["ok"], true, "{blocked}");
    assert_eq!(
        blocked["result"]["task_digest"],
        remote["integrity"]["task_digest"]
    );
    assert_eq!(
        blocked["result"]["execution_readiness"]["status"], "blocked",
        "{blocked}"
    );
    assert!(blocked["result"]["result"].is_null());

    for (index, domain) in DOMAINS.into_iter().enumerate() {
        let raw = inputs[index]["raw"].clone();
        let expected =
            kyuubiki_engine::run_extract_operator(domain.diagnostic, raw.clone(), config.clone())?;
        let mut rust = domain.task(
            &format!("typed-rust-{}", domain.name),
            domain.diagnostic,
            "extract",
            raw,
            config.clone(),
        );
        seal_operator_task_digest(&mut rust, TASK_DIGEST_TYPED_V2)?;
        for task in [rust, elixir[index].clone()] {
            verify_operator_task_digest(&task).unwrap();
            assert_eq!(task["runtime_hints"]["execution_mode"], "agent_native");
            assert!(
                task["orchestration_context"]
                    .get("workflow_native_invocation_sha256")
                    .is_none()
            );
            prepare_operator_task_payload(&json!({"task":task.clone()}))?;
            let (status, prepared) = http_json(
                server.port,
                "/api/v1/operator-tasks/prepare",
                Some(json!({"task":task.clone()})),
            )?;
            assert_eq!(status, 200, "{prepared}");
            assert_eq!(prepared["task_digest"], task["integrity"]["task_digest"]);

            wait_for_lifecycle(&agent, "accepting", 0)?;
            let response = agent.request(
                "typed-execute",
                "run_operator_task_ir",
                json!({"mode":"execute", "task_ir":task.clone()}),
            )?;
            assert_eq!(response["ok"], true, "{response}");
            assert_eq!(
                response["result"]["task_digest"],
                task["integrity"]["task_digest"]
            );
            assert_eq!(
                response["result"]["operator_task_ir_status"], "executed",
                "{response}"
            );
            assert_eq!(
                response["result"]["execution_runtime_status"],
                "agent_native_builtin_executed"
            );
            assert_eq!(response["result"]["result"], expected);

            let mut changed = task.clone();
            changed["config"]["numeric_probe"][0] = json!(2e-30);
            assert_eq!(
                canonical_json(&changed["config"]),
                canonical_json(&task["config"])
            );
            let mut removed = task.clone();
            removed["integrity"]
                .as_object_mut()
                .unwrap()
                .remove("task_digest_encoding");
            let mut unknown = task.clone();
            unknown["integrity"]["task_digest_encoding"] = json!("future");
            for bad in [changed, removed, unknown] {
                // A terminal reply can precede release of the reply writer's lease.
                // Exercise digest rejection, not the independent capacity gate.
                wait_for_lifecycle(&agent, "accepting", 0)?;
                let response = agent.request(
                    "typed-reject",
                    "run_operator_task_ir",
                    json!({"mode":"execute", "task_ir":bad.clone()}),
                )?;
                assert_eq!(response["ok"], false, "{response}");
                assert!(
                    matches!(
                        response["error"]["code"].as_str(),
                        Some("operator_task_digest_mismatch" | "operator_task_digest_invalid")
                    ),
                    "{response}"
                );
                assert_eq!(
                    response["error"]["details"]["operator_task_failure_receipt"]["failure_stage"],
                    "verify_digest"
                );
                let (status, rejected) = http_json(
                    server.port,
                    "/api/v1/operator-tasks/prepare",
                    Some(json!({"task":bad})),
                )?;
                assert_eq!(status, 422, "{rejected}");
            }
            wait_for_lifecycle(&agent, "accepting", 0)?;
            let healthy = agent.request(
                "typed-healthy",
                "run_operator_task_ir",
                json!({"mode":"preflight", "task_ir":task.clone()}),
            )?;
            assert_eq!(healthy["ok"], true, "{healthy}");
        }
    }
    Ok(())
}

#[test]
fn real_typed_dispatch_requires_advertisement_and_recovers_original_receipts_after_orchestra_restart()
-> Result<(), Box<dyn Error>> {
    use super::live_server::start_live_server_with_described_agents;
    use super::write_ack_loss::count;

    let mut agent = LiveAgent::start()?;
    let scratch = Scratch::new()?;
    let config = json!({"numeric_probe": [1e-30, 1e-300, 5e-324, -0.0, 1, 1.0]});
    let inputs = json!(
        DOMAINS
            .iter()
            .map(|domain| json!({
                "operator_id":domain.diagnostic, "family":domain.name, "raw":domain.raw(),
                "config":config, "task_id":format!("typed-http-elixir-{}", domain.name)
            }))
            .collect::<Vec<_>>()
    );
    let elixir = elixir_authored(&inputs, &scratch)?;

    let unknown = start_live_server_with_agent(Some(agent.port()))?;
    let (status, blocked) = http_json(
        unknown.port,
        "/api/v1/operator-tasks/execute",
        Some(json!({"task":elixir[0]})),
    )?;
    assert_eq!(status, 422, "{blocked}");
    assert_eq!(blocked["error_code"], "no_matching_agent");
    assert_eq!(count(&agent)?, 0);
    drop(unknown);

    let server = start_live_server_with_described_agents(agent.port(), &scratch.0)?;
    let mut retained = Vec::new();
    for (index, domain) in DOMAINS.into_iter().enumerate() {
        let raw = inputs[index]["raw"].clone();
        let expected =
            kyuubiki_engine::run_extract_operator(domain.diagnostic, raw.clone(), config.clone())?;
        let mut rust = domain.task(
            &format!("typed-http-rust-{}", domain.name),
            domain.diagnostic,
            "extract",
            raw,
            config.clone(),
        );
        seal_operator_task_digest(&mut rust, TASK_DIGEST_TYPED_V2)?;
        for task in [rust, elixir[index].clone()] {
            let (status, completed) = http_json(
                server.port,
                "/api/v1/operator-tasks/execute",
                Some(json!({"task":task})),
            )?;
            assert_eq!(status, 200, "{completed}");
            assert_eq!(completed["status"], "executed", "{completed}");
            assert_eq!(
                completed["result"]["execution_runtime_status"],
                "agent_native_builtin_executed"
            );
            assert_eq!(completed["result"]["result"], expected);
            assert_eq!(completed["task_digest"], task["integrity"]["task_digest"]);

            let query =
                json!({"task_id":task["task_id"], "task_digest":task["integrity"]["task_digest"]});
            let (status, inspected) = http_json(
                server.port,
                "/api/v1/operator-tasks/inspect-dispatch",
                Some(query.clone()),
            )?;
            assert_eq!(status, 200, "{inspected}");
            assert_eq!(inspected["retained_attempt_count"], 1);
            assert_eq!(inspected["attempts"][0]["state"], "observed_executed");
            let mut query = query;
            query["attempt_id"] = inspected["attempts"][0]["attempt_id"].clone();
            retained.push((task, query, expected.clone()));
        }
    }
    assert_eq!(count(&agent)?, 10);
    drop(server);

    // Journal survives BEAM restart; successful results stay on the original live Agent only.
    let server = start_live_server_with_described_agents(agent.port(), &scratch.0)?;
    for (task, query, expected) in &retained {
        let (status, recovered) = http_json(
            server.port,
            "/api/v1/operator-tasks/fetch-dispatch-result",
            Some(query.clone()),
        )?;
        assert_eq!(status, 200, "{recovered}");
        assert_eq!(recovered["status"], "receipt_recovered", "{recovered}");
        assert_eq!(recovered["outcome"], "executed");
        assert_eq!(recovered["completion"]["result"]["result"], *expected);
        assert_eq!(
            recovered["completion"]["task_digest"],
            task["integrity"]["task_digest"]
        );
        assert_eq!(recovered["automatic_replay_authorized"], false);
        assert_eq!(recovered["publication_performed"], false);
        let mut changed = task.clone();
        changed["config"]["numeric_probe"][0] = json!(2e-30);
        let (status, rejected) = http_json(
            server.port,
            "/api/v1/operator-tasks/execute",
            Some(json!({"task":changed})),
        )?;
        assert_eq!(status, 422, "{rejected}");
        assert_eq!(rejected["error_code"], "operator_task_digest_mismatch");
    }
    assert_eq!(
        count(&agent)?,
        10,
        "receipt retrieval or rejected drift must not execute"
    );

    agent.restart_with_orchestrator(&format!("http://127.0.0.1:{}", server.port))?;
    for (_, query, _) in &retained {
        let (status, missing) = http_json(
            server.port,
            "/api/v1/operator-tasks/fetch-dispatch-result",
            Some(query.clone()),
        )?;
        assert_eq!(status, 200, "{missing}");
        assert_eq!(missing["outcome"], "unknown");
        assert!(missing["completion"].is_null());
        assert_eq!(missing["automatic_replay_authorized"], false);
        assert_eq!(missing["publication_performed"], false);
    }
    assert_eq!(
        count(&agent)?,
        0,
        "lost Agent receipts are not replay authority"
    );
    Ok(())
}
