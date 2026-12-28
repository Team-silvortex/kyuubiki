use super::agent_support::{LiveAgent, wait_for_lifecycle};
use super::orchestra_completion::{batch, builtin_solver_task, http_json};
use super::start_live_server_with_agent;
use kyuubiki_headless_sdk::{
    HeadlessExecutor, ServiceHeadlessExecutor, TASK_DIGEST_TYPED_V2, execute_batch_with_executor,
    seal_operator_task_digest, validate_operator_task_for_builtin_agent,
};
use serde_json::{Value, json};
use std::error::Error;

const N: usize = 128;

pub(super) fn beam(thermal: bool) -> Value {
    let nodes: Vec<_> = (0..=N)
        .map(|i| {
            json!({
                "id":format!("n{i}"), "x":i as f64 / N as f64,
                "fix_y":i == 0, "fix_rz":i == 0, "moment_z":0.0,
                "load_y":if i == N && !thermal { -12.0 } else { 0.0 }
            })
        })
        .collect();
    let elements: Vec<_> = (0..N)
        .map(|i| {
            let mut element = json!({
                "id":format!("e{i}"), "node_i":i, "node_j":i+1,
                "youngs_modulus":2e11,"moment_of_inertia":5e-8,
                "section_modulus":2e-6, "distributed_load_y":0.0
            });
            if thermal {
                element["thermal_expansion"] = json!(12e-6);
                element["section_depth"] = json!(0.05);
                element["temperature_gradient_y"] = json!(10.0);
            }
            element
        })
        .collect();
    json!({"nodes":nodes,"elements":elements})
}

pub(super) fn springs() -> Value {
    let nodes: Vec<_> = (0..=N)
        .map(|i| {
            json!({
                "id":format!("n{i}"), "x":i as f64, "fix_x":i==0,
                "load_x":if i == N { 350.0 } else { 0.0 }
            })
        })
        .collect();
    let elements: Vec<_> = (0..N)
        .map(|i| {
            json!({
                "id":format!("e{i}"),"node_i":i,"node_j":i+1,
                "stiffness":25_000.0,"cubic_stiffness":1_200.0
            })
        })
        .collect();
    json!({"nodes":nodes,"elements":elements,"load_steps":4,"max_iterations":24,"tolerance":1e-12})
}

fn close(actual: &Value, expected: f64) {
    let value = actual.as_f64().expect("quantity must survive the wire");
    assert!(
        (value - expected).abs() <= expected.abs() * 1e-10,
        "{value} vs {expected}"
    );
}

#[test]
fn native_solver_entries_reject_wrong_rpc_and_unsupported_direct_only_methods() {
    for id in kyuubiki_protocol::AGENT_BUILTIN_SOLVER_OPERATOR_IDS {
        let name = id.strip_prefix("solve.").unwrap();
        let mut task = builtin_solver_task("entrypoint-check", name, json!({}));
        let rpc = task["execution_program"]["entrypoint"]["name"].clone();
        serde_json::from_value::<kyuubiki_protocol::RpcMethod>(rpc).unwrap();
        assert!(validate_operator_task_for_builtin_agent(&task).ok);
        task["execution_program"]["entrypoint"]["name"] = json!(if name == "bar_1d" {
            "solve_beam_1d"
        } else {
            "solve_bar_1d"
        });
        seal_operator_task_digest(&mut task, TASK_DIGEST_TYPED_V2).unwrap();
        let rejected = validate_operator_task_for_builtin_agent(&task);
        assert!(rejected.digest_ok && !rejected.ok, "{id}");
        assert!(rejected.errors.iter().any(|s| s.contains("entrypoint")));
    }
    let unsupported = builtin_solver_task("direct-only", "contact_gap_1d", json!({}));
    let rejected = validate_operator_task_for_builtin_agent(&unsupported);
    assert!(rejected.digest_ok && !rejected.ok);
    assert!(rejected.errors.iter().any(|s| s.contains("not supported")));
}

#[test]
fn real_orchestra_partial_spring_path_stops_batch_then_accepts_corrected_input()
-> Result<(), Box<dyn Error>> {
    let agent = LiveAgent::start()?;
    let server = start_live_server_with_agent(Some(agent.port()))?;
    let mut executor =
        ServiceHeadlessExecutor::try_new(&format!("http://127.0.0.1:{}", server.port))
            .map_err(|error| error.message)?;
    let (status, before) = http_json(server.port, "/api/v1/projects", None)?;
    assert_eq!(status, 200);
    let id = "spring-iteration-budget";
    let mut insufficient = springs();
    insufficient["max_iterations"] = json!(1);
    let bad = builtin_solver_task(id, "nonlinear_spring_1d", insufficient);
    let plan = batch(bad.clone(), Some("must-not-follow-partial-equilibrium"));
    let failed = execute_batch_with_executor(&plan, &mut executor, false, false);
    assert_eq!(failed.status, "failed");
    assert_eq!(failed.executed_step_count, 0);
    assert_eq!(failed.steps.len(), 1);
    let failure = &failed.steps[0].result_preview["failure_receipt"];
    assert_eq!(failure["task_digest"], bad["integrity"]["task_digest"]);
    assert_eq!(
        failure["reason_code"],
        "operator_task_solver_execution_failed"
    );
    assert_eq!(failure["failure_stage"], "dispatch_engine_solver");
    assert_eq!(failure["recovery"]["retryable"], false);
    assert_eq!(
        http_json(server.port, "/api/v1/projects", None)?,
        (200, before)
    );
    wait_for_lifecycle(&agent, "accepting", 0)?;

    let fixed = builtin_solver_task(id, "nonlinear_spring_1d", springs());
    assert_ne!(
        fixed["integrity"]["task_digest"],
        bad["integrity"]["task_digest"]
    );
    let outcome = executor
        .execute_step("operator_task_execute", 1, &json!({"task":fixed}))
        .map_err(|error| error.message)?;
    assert_eq!(outcome.status, "executed");
    assert_eq!(
        outcome.result["task_digest"],
        fixed["integrity"]["task_digest"]
    );
    assert_eq!(
        outcome.result["result"]["result"]["achieved_load_factor"],
        1.0
    );
    wait_for_lifecycle(&agent, "accepting", 0)?;
    Ok(())
}

#[test]
fn real_orchestra_preserves_chain_actions_extensions_and_task_identity()
-> Result<(), Box<dyn Error>> {
    let agent = LiveAgent::start()?;
    let server = start_live_server_with_agent(Some(agent.port()))?;
    let mut executor =
        ServiceHeadlessExecutor::try_new(&format!("http://127.0.0.1:{}", server.port))
            .map_err(|error| error.message)?;

    for (name, input) in [
        ("beam_1d", beam(false)),
        ("thermal_beam_1d", beam(true)),
        ("nonlinear_spring_1d", springs()),
    ] {
        let task = builtin_solver_task(&format!("chain-{name}"), name, input);
        let preflight = validate_operator_task_for_builtin_agent(&task);
        assert!(preflight.ok, "{name}: {:?}", preflight.errors);
        let outcome = executor
            .execute_step("operator_task_execute", 1, &json!({"task":task}))
            .map_err(|error| error.message)?;
        assert_eq!(
            outcome.status, "executed",
            "{name}: {}",
            outcome.result["failure_receipt"]
        );
        let receipt = &outcome.result["result"];
        assert_eq!(
            receipt["execution_runtime_status"],
            "agent_engine_solver_executed"
        );
        assert_eq!(receipt["operator_task_ir_status"], "executed");
        assert_eq!(receipt["task_id"], task["task_id"]);
        assert_eq!(receipt["task_digest"], task["integrity"]["task_digest"]);
        assert_eq!(receipt["operator_id"], task["operator"]["id"]);
        let result = &receipt["result"];
        assert_eq!(result["nodes"].as_array().unwrap().len(), N + 1);
        assert_eq!(result["elements"].as_array().unwrap().len(), N);
        match name {
            "beam_1d" => {
                close(&result["nodes"][N]["uy"], -12.0 / (3.0 * 10_000.0));
                close(&result["elements"][0]["moment_i"], 12.0);
                close(&result["max_stress"], 6e6);
                close(&result["total_strain_energy"], 0.0024);
            }
            "thermal_beam_1d" => {
                close(&result["nodes"][N]["uy"], 0.0012);
                close(&result["max_stress"], 0.0);
                close(&result["total_strain_energy"], 0.0);
            }
            "nonlinear_spring_1d" => {
                assert_eq!(result["converged"], true);
                assert_eq!(result["steps"].as_array().unwrap().len(), 4);
                for step in result["steps"].as_array().unwrap() {
                    assert_eq!(step["converged"], true);
                    assert!(step["residual_norm"].as_f64().unwrap() <= 1e-12);
                }
                let mut sum = 0.0;
                for element in result["elements"].as_array().unwrap() {
                    let d = element["extension"].as_f64().unwrap();
                    close(&element["force"], 25_000.0 * d + 1200.0 * d.powi(3));
                    close(&element["force"], 350.0);
                    sum += d;
                }
                close(&result["nodes"][N]["ux"], sum);
            }
            _ => unreachable!(),
        }
        wait_for_lifecycle(&agent, "accepting", 0)?;
    }
    Ok(())
}
