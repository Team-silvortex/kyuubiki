//! Keep the opt-in installed trial distinct from direct source launches.
use super::{
    Fixture, LiveAgent, ProjectOperatorOperation as Op, ProjectOperatorRequest, assert_gone,
    project_operator_in, support::operator_package::sha256_file,
};
use kyuubiki_headless_sdk::prepare_operator_task_payload;
use kyuubiki_installer::{
    Platform, active_agent_binary_in, install_agent_update_package_into,
    prepare_agent_update_package,
};
use serde_json::{Value, json};
use std::{path::Path, time::Instant};

const OPERATOR: &str = "extract.template_summary";

fn install(root: &Path) -> String {
    let binary = Path::new(env!("CARGO_BIN_EXE_kyuubiki-cli"));
    let package = root.join("agent-package");
    let store = root.join("agent-store");
    let platform = Platform::current();
    let sealed =
        prepare_agent_update_package(binary, &package, env!("CARGO_PKG_VERSION"), platform)
            .unwrap();
    let activation = install_agent_update_package_into(&package, &store, platform).unwrap();
    let active = active_agent_binary_in(&store, platform).unwrap();
    assert!(
        active
            .canonicalize()
            .unwrap()
            .starts_with(store.canonicalize().unwrap())
    );
    let sha = sha256_file(&active).unwrap();
    assert_eq!(sha, sha256_file(binary).unwrap());
    assert_eq!(sha, activation.entrypoint_sha256);
    assert_eq!(sha, sealed.entrypoint_sha256);
    sha
}

pub(super) fn start_fresh(f: &Fixture) -> LiveAgent {
    let sha = install(&f.root);
    let agent = launch(f);
    eprintln!("installed-fault-agent sha256={sha}");
    agent
}

fn launch(f: &Fixture) -> LiveAgent {
    LiveAgent::start_managed_with_limits(
        &f.root.join("store/packages"),
        &f.root.join("agent-store"),
        true,
    )
    .unwrap()
}

fn request(operation: Op) -> ProjectOperatorRequest {
    ProjectOperatorRequest {
        platform: None,
        project_id: "isolation".into(),
        scope: "a".repeat(64),
        operation,
    }
}

fn prepare(f: &Fixture, id: &str, fault: &str) -> ProjectOperatorRequest {
    request(Op::Prepare {
        package: f.pin.clone(),
        operator_id: OPERATOR.into(),
        task_id: id.into(),
        input: json!({"values":[2,4,8]}),
        config: json!({"fault":fault, "marker":f.root.join(format!("{id}.pid"))}),
    })
}

fn ready(agent: &LiveAgent) -> String {
    let info = agent
        .request("inspect", "describe_agent", json!({}))
        .unwrap();
    assert_eq!(info["ok"], true);
    let state = &info["result"];
    assert_eq!(state["deployment_readiness"]["ready"], true);
    let authority = &state["authority"];
    assert_eq!(authority["control_mode"], "standalone");
    assert_eq!(authority["authority_mode"], "self_directed");
    assert_eq!(authority["accepts_multi_orchestrator_binding"], false);
    assert!(authority["orchestrator_id"].is_null());
    let lifecycle = &state["lifecycle"];
    assert_eq!(lifecycle["accepting_new_work"], true);
    assert_eq!(lifecycle["active_execution_count"], 0);
    lifecycle["process_instance_id"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap()
        .to_owned()
}

fn execute(f: &Fixture, agent: &LiveAgent, id: &str, fault: &str, failure: Option<&str>) -> Value {
    let started = Instant::now();
    let task = project_operator_in(&f.root.join("store"), prepare(f, id, fault))
        .unwrap()
        .task
        .unwrap();
    let sdk = prepare_operator_task_payload(&json!({"task":task})).unwrap();
    assert_eq!(sdk["status"], "verified");
    assert_eq!(sdk["admission_report"]["accepted"], true);
    assert_eq!(sdk["operator_id"], OPERATOR);
    assert_eq!(sdk["task_id"], id);
    assert_eq!(sdk["authority_mode"], "agent_local");
    assert_eq!(sdk["task_digest"], task["integrity"]["task_digest"]);
    let params = json!({"mode":"execute","job_id":id,"task_ir":task});
    let reply = agent.request(id, "run_operator_task_ir", params).unwrap();
    let child = f.wait_pid(id);
    assert!(child > 1 && child as u32 != agent.process_id());
    assert_gone(child);
    let receipt = if let Some(code) = failure {
        assert_eq!(reply["ok"], false);
        assert!(reply["result"].is_null());
        let error = &reply["error"];
        assert_eq!(error["code"], code);
        let receipt = &error["details"]["operator_task_failure_receipt"];
        assert_eq!(receipt["reason_code"], code);
        assert_eq!(receipt["failure_owner"], "agent_runtime");
        assert_eq!(receipt["recovery"]["retryable"], false);
        assert_eq!(receipt["recovery"]["safe_to_continue_other_tasks"], true);
        receipt
    } else {
        assert_eq!(reply["ok"], true);
        let output = &reply["result"];
        assert_eq!(
            output["execution_runtime_status"],
            "external_operator_package_executed"
        );
        let execution = &output["operator_package_execution"];
        assert_eq!(execution["entrypoint_sha256"], f.pin.entrypoint_sha256);
        assert_eq!(execution["integrity_verified"], true);
        assert_eq!(execution["isolation"]["mode"], "per_call_process");
        assert_eq!(
            execution["isolation"]["parent_loss_cleanup"],
            "owned_process_group"
        );
        assert_eq!(output["result"]["operator_id"], OPERATOR);
        assert_eq!(output["result"]["summary"]["sum"], 14);
        let receipt = &output["provenance_receipt"];
        assert_eq!(receipt["lineage"]["digest_verified"], true);
        assert_eq!(receipt["lineage"]["execution_program_verified"], true);
        receipt
    };
    assert_eq!(receipt["task_id"], id);
    assert_eq!(receipt["task_digest"], sdk["task_digest"]);
    assert_eq!(receipt["operator_id"], OPERATOR);
    assert!(started.elapsed().as_secs() < 10);
    json!({"id":id,"pid":child,"elapsed_ms":started.elapsed().as_millis(),
        "admitted":sdk["admission_report"]["accepted"],"sdk_digest":sdk["task_digest"],
        "receipt_digest":receipt["task_digest"],"code":receipt["reason_code"],
        "retryable":receipt["recovery"]["retryable"],"stage":receipt["failure_stage"],
        "sum":reply["result"]["result"]["summary"]["sum"]})
}

#[test]
#[ignore = "builds a local test library and installs a disposable Agent; run serially"]
fn managed_agent_reconciles_native_failures_before_allowing_next_work() {
    let f = Fixture::new(None);
    let sha = install(&f.root);
    let store = f.root.join("store");
    let op = |action| project_operator_in(&store, request(action)).unwrap();
    let cannot_prepare =
        || assert!(project_operator_in(&store, prepare(&f, "disabled", "healthy")).is_err());
    cannot_prepare();
    op(Op::Enable {
        package: f.pin.clone(),
    });
    let agent = launch(&f);
    let owner = ready(&agent);
    let mut pairs = vec![];
    for (fault, code) in [
        ("abort", "operator_process_crashed"),
        ("hang", "operator_process_timeout"),
        ("free_hang", "operator_process_timeout"),
        ("wrong_result_id", "operator_package_dispatch_failed"),
        ("empty_result_id", "operator_package_dispatch_failed"),
        ("ambiguous_success", "operator_package_dispatch_failed"),
    ] {
        let failed = execute(&f, &agent, fault, fault, Some(code));
        assert_eq!(owner, ready(&agent));
        let next = execute(&f, &agent, &format!("after-{fault}"), "healthy", None);
        assert_eq!(owner, ready(&agent));
        assert_ne!(failed["pid"], next["pid"]);
        pairs.push(json!({"failed":failed,"next":next}));
    }
    let pid = agent.process_id();
    drop(agent);
    let restarted = launch(&f);
    let new_owner = ready(&restarted);
    assert_ne!(owner, new_owner);
    let final_task = execute(&f, &restarted, "reopened", "healthy", None);
    assert_eq!(new_owner, ready(&restarted));
    op(Op::Disable {
        package: f.pin.clone(),
    });
    cannot_prepare();
    let report = json!({
        "schema":"kyuubiki.installed-operator-recovery/v1",
        "version":env!("CARGO_PKG_VERSION"),"system":std::env::consts::OS,"arch":std::env::consts::ARCH,
        "agent_sha256":sha,"library_sha256":f.pin.entrypoint_sha256,"manifest_sha256":f.pin.manifest_sha256,
        "pid":pid,"restarted_pid":restarted.process_id(),"authority":"self_directed","owner_changed":owner!=new_owner,
        "isolated":true,"disabled_prepare_denied":true,"pairs":pairs,"reopened":final_task
    });
    println!("INSTALLED_OPERATOR_RECOVERY {report}");
}
