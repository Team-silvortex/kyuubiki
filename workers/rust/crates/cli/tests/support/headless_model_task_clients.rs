//! Opt-in public clients against a disposable, source-built Orchestra and Agent.
//! Only the plans and approvals are synthetic. No model service or installation.
use super::agent_support::{LiveAgent, wait_for_lifecycle};
use super::orchestra_chains::{beam, springs};
use super::orchestra_completion::builtin_solver_task;
use super::{Scratch, repo_root, start_live_server_with_agent};
use serde_json::{Value, json};
use std::{error::Error, fs, process::Command};

fn cases(client: &str) -> Vec<Value> {
    let task = |case: &str, name: &str, input: Value| {
        builtin_solver_task(&format!("{client}-{case}"), name, input)
    };
    let spring = |id: &str, limited: bool| {
        let mut input = springs();
        if limited {
            input["max_iterations"] = json!(1);
        }
        task(id, "nonlinear_spring_1d", input)
    };
    let batch = |id: &str, limited: bool| {
        json!({"batch":{
            "quality_execution_batch_contract":"kyuubiki.quality_execution_batch/v1",
            "metadata":{"notes":[],"tolerance":0.125},
            "task_count":2,
            "tasks":[
                {"case_id":"first", "task_ir":spring(&format!("{id}-first"),false)},
                {"case_id":"second", "task_ir":spring(&format!("{id}-second"),limited)}
            ]
        }})
    };
    vec![
        json!({"task":task("thermal", "thermal_beam_1d", beam(true))}),
        json!({"task":spring("insufficient",true)}),
        batch("complete", false),
        batch("partial", true),
    ]
}

fn check(client: &str, inputs: &[Value], reports: &Value) {
    let plans = reports.as_array().expect("client plan receipts");
    assert_eq!(plans.len(), inputs.len());
    for (index, (input, plan)) in inputs.iter().zip(plans).enumerate() {
        let success = index % 2 == 0;
        let records = plan["records"].as_array().expect("plan step records");
        let step = &records[1];
        let output = &step["output"];
        eprintln!(
            "{client} #{index}: plan={} step={} output={} error={} ok={} failed={}",
            plan["status"],
            step["action"],
            output["status"],
            step["error"],
            output["ok_count"],
            output["error_count"]
        );
        assert_eq!(plan["status"], if success { "completed" } else { "failed" });
        assert_eq!(plan["completed_steps"], if success { 3 } else { 1 });
        assert_eq!(records.len(), if success { 3 } else { 2 });
        assert_eq!(step["authority"], "control_plane");
        if !success {
            assert_eq!(plan["failed_step"], 2);
            assert!(
                step["error"]
                    .as_str()
                    .unwrap()
                    .contains(if input.get("task").is_some() {
                        "operator_task_execution_failed:"
                    } else {
                        "operator_task_execution_partial:"
                    })
            );
        }
        if let Some(task) = input.get("task") {
            assert_eq!(output["task_digest"], task["integrity"]["task_digest"]);
            if success {
                let agent = &output["result"];
                assert_eq!(
                    agent["execution_runtime_status"],
                    "agent_engine_solver_executed"
                );
                let tip = agent["result"]["nodes"].as_array().unwrap().last().unwrap();
                assert!((tip["uy"].as_f64().unwrap() - 0.0012).abs() < 1e-14);
            } else {
                assert_eq!(
                    output["failure_receipt"]["reason_code"],
                    "operator_task_solver_execution_failed"
                );
            }
            continue;
        }
        assert_eq!(output["ok_count"], if success { 2 } else { 1 });
        assert_eq!(output["error_count"], if success { 0 } else { 1 });
        let results = output["results"].as_array().unwrap();
        assert_eq!(results.len(), 2);
        for entry in input["batch"]["tasks"].as_array().unwrap() {
            let item = results
                .iter()
                .find(|row| row["case_id"] == entry["case_id"])
                .unwrap();
            assert_eq!(
                item["task_digest"],
                entry["task_ir"]["integrity"]["task_digest"]
            );
            if success || entry["case_id"] == "first" {
                assert_eq!(item["status"], "ok");
                let result = &item["result"]["result"];
                assert_eq!(result["achieved_load_factor"], 1.0);
                assert!(result["residual_norm"].as_f64().unwrap() <= 1e-12);
            } else {
                assert_eq!(item["status"], "error");
                assert_eq!(item["error_code"], "operator_task_solver_execution_failed");
            }
        }
    }
}

#[test]
#[ignore = "needs the public Rust, Python and Elixir SDK test toolchains"]
fn three_public_sdks_check_real_completion() -> Result<(), Box<dyn Error>> {
    let agent = LiveAgent::start()?;
    let server = start_live_server_with_agent(Some(agent.port()))?;
    let scratch = Scratch::new()?;
    for client in ["rust", "python", "elixir"] {
        let inputs = cases(client);
        let path = scratch.0.join(format!("{client}.json"));
        fs::write(
            &path,
            serde_json::to_vec(&json!({"port":server.port,"cases":inputs}))?,
        )?;
        let (program, args): (_, &[&str]) = match client {
            "rust" => (
                env!("CARGO"),
                &[
                    "test",
                    "--offline",
                    "--locked",
                    "--release",
                    "--test",
                    "model_task_completion",
                    "--",
                    "--ignored",
                    "--exact",
                    "interop::sdk_task_live",
                ],
            ),
            "python" => (
                "python3",
                &[
                    "-B",
                    "-m",
                    "unittest",
                    "discover",
                    "-s",
                    "tests",
                    "-p",
                    "test_model_research_execution.py",
                    "-k",
                    "test_sdk_task_live",
                ],
            ),
            _ => (
                "mix",
                &[
                    "test",
                    "test/model_research_execution_test.exs",
                    "--only",
                    "sdk_task_live",
                ],
            ),
        };
        let output = Command::new(program)
            .args(args)
            .current_dir(repo_root().join("sdks").join(client))
            .env("KYUUBIKI_TASK_COMPLETION_TRIAL", &path)
            .output()?;
        assert!(
            output.status.success(),
            "{client}: {} {}",
            String::from_utf8_lossy(&output.stdout),
            String::from_utf8_lossy(&output.stderr)
        );
        let receipts = fs::read(path.with_extension("receipts"))?;
        check(client, &inputs, &serde_json::from_slice(&receipts)?);
        wait_for_lifecycle(&agent, "accepting", 0)?;
    }
    Ok(())
}
