//! One fixed, read-only probe shared by Hub and the native Workbench.
//! A process, an HTTP health check or a visible dialog is not a solver receipt.
use super::*;
use serde_json::{Value, json};
use std::net::{Ipv4Addr, SocketAddr, SocketAddrV4};

const VIEW: &str = "first-research";
pub const LOCAL: SocketAddr = SocketAddr::V4(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 5001));

fn mailbox() -> Result<PathBuf, String> {
    Ok(crate::desktop_preferences_dir()?.join("desktop-research-handoff-v1.json"))
}

fn valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.trim() == value
        && value.len() <= 256
        && !value.chars().any(char::is_control)
}

pub(super) fn check_solver(desc: &Value, method: &str) -> Result<String, String> {
    let deployment = &desc["deployment_readiness"];
    let agent = deployment["agent_id"]
        .as_str()
        .filter(|s| valid_id(s))
        .ok_or("study:identity")?;
    if desc["program"] != "kyuubiki-rust-agent"
        || desc["role"] != "solver_agent"
        || desc["protocol"]["rpc_version"] != kyuubiki_protocol::RPC_VERSION
        || !desc["protocol"]["methods"]
            .as_array()
            .is_some_and(|methods| methods.iter().any(|m| m == method))
    {
        return Err("study:capability".into());
    }
    if deployment["ready"] != true || desc["connection_access"]["control_allowed"] != true {
        return Err("study:configuration".into());
    }
    let capacity = &desc["execution_admission"];
    if desc["lifecycle"]["accepting_new_work"] != true
        || !matches!((capacity["active_execution_count"].as_u64(), capacity["max_active_executions"].as_u64()),
            (Some(active), Some(max)) if active < max)
    {
        return Err("study:busy".into());
    }
    Ok(agent.to_owned())
}

fn check_descriptor(desc: &Value) -> Result<String, String> {
    check_solver(desc, "solve_beam_1d")
}

fn probe(addr: SocketAddr) -> Result<String, String> {
    if !addr.ip().is_loopback() {
        return Err("study:configuration".into());
    }
    let (descriptor, _) = crate::direct_mesh_rpc::request_with_timeout(
        &addr.to_string(),
        "describe_agent",
        json!({}),
        Duration::from_secs(3),
    )
    .map_err(|_| "study:unreachable")?;
    check_descriptor(&descriptor)
}

pub fn check_agent() -> Result<String, String> {
    probe(LOCAL)
}

pub fn launch(start: impl FnOnce() -> Result<String, String>) -> Result<String, String> {
    launch_on_loopback(LOCAL.port(), start)
}

/// The desktop uses LOCAL. Isolated native clients can probe a separate local Agent.
pub fn launch_on_loopback(
    port: u16,
    start: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    let agent = probe(SocketAddr::new(LOCAL.ip(), port))?;
    launch_checked_at(&mailbox()?, VIEW.into(), None, Some(&agent), start)
}

#[derive(Serialize)]
pub struct Visit {
    id: String,
    expires: u64,
    view: &'static str,
}

pub fn claim() -> Result<Option<Visit>, String> {
    Ok(claim_at(&mailbox()?)?
        .filter(|t| t.project_id == VIEW && t.model_step.is_none())
        .map(|t| Visit {
            id: t.id,
            expires: t.expires,
            view: VIEW,
        }))
}

pub fn finish(id: &str, visible: bool, agent: Option<String>) -> Result<(), String> {
    finish_visit(&mailbox()?, id, visible, agent)
}

fn finish_visit(path: &Path, id: &str, visible: bool, agent: Option<String>) -> Result<(), String> {
    access(path, false, |slot| {
        let r = slot
            .as_mut()
            .filter(|r| {
                r.ticket.id == id
                    && r.phase == "claimed"
                    && r.ticket.project_id == VIEW
                    && r.ticket.model_step.is_none()
            })
            .ok_or("handoff:expired")?;
        r.study_agent = agent.filter(|value| visible && valid_id(value));
        r.phase = match (visible, r.study_agent.is_some()) {
            (true, true) => "selected",
            (true, false) => "study_blocked",
            _ => "unconfirmed",
        }
        .into();
        Ok(((), true))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn two_processes_or_anonymous_beam_support_do_not_make_a_study_ready() {
        let desc = json!({
            "program":"kyuubiki-rust-agent", "role":"solver_agent",
            "protocol":{"rpc_version":1,"methods":["describe_agent","solve_beam_1d"]},
            "deployment_readiness":{"agent_id":"local-a","ready":true},
            "connection_access":{"control_allowed":true},
            "lifecycle":{"accepting_new_work":true},
            "execution_admission":{"active_execution_count":0,"max_active_executions":1}
        });
        assert_eq!(check_descriptor(&desc).unwrap(), "local-a");
        for (field, value, code) in [
            ("/deployment_readiness/agent_id", Value::Null, "identity"),
            ("/deployment_readiness/agent_id", json!(" "), "identity"),
            ("/protocol/methods", json!(["describe_agent"]), "capability"),
            ("/protocol/rpc_version", json!(2), "capability"),
            ("/deployment_readiness/ready", json!(false), "configuration"),
            (
                "/connection_access/control_allowed",
                json!(false),
                "configuration",
            ),
            ("/lifecycle/accepting_new_work", json!(false), "busy"),
            (
                "/execution_admission/active_execution_count",
                json!(1),
                "busy",
            ),
            (
                "/execution_admission/max_active_executions",
                Value::Null,
                "busy",
            ),
        ] {
            let mut broken = desc.clone();
            *broken.pointer_mut(field).unwrap() = value;
            assert_eq!(
                check_descriptor(&broken).unwrap_err(),
                format!("study:{code}")
            );
        }
    }

    #[test]
    fn only_a_visible_study_on_the_same_agent_can_confirm_handoff() {
        let root =
            std::env::temp_dir().join(format!("kyuubiki-study-{}-{}", std::process::id(), clock()));
        fs::create_dir(&root).unwrap();
        let path = root.join("study.json");
        for (visible, agent, expected) in [
            (true, Some("legacy"), Err("study:unverified")),
            (true, None, Err("study:blocked")),
            (false, Some("a"), Err("handoff:unconfirmed")),
            (true, Some("b"), Err("study:unverified")),
            (true, Some("a"), Ok(VIEW)),
        ] {
            let actual = std::thread::scope(|scope| {
                launch_checked_at(&path, VIEW.into(), None, Some("a"), || {
                    scope.spawn(|| {
                        let until = Instant::now() + Duration::from_secs(5);
                        let ticket = loop {
                            if let Ok(Some(ticket)) = claim_at(&path) {
                                break ticket;
                            }
                            assert!(Instant::now() < until);
                            std::thread::sleep(Duration::from_millis(10));
                        };
                        assert!(finish_visit(&path, "old", true, Some("a".into())).is_err());
                        if agent == Some("legacy") {
                            finish_at(&path, &ticket.id, Some(VIEW), None).unwrap();
                        } else {
                            finish_visit(&path, &ticket.id, visible, agent.map(str::to_string))
                                .unwrap();
                        }
                    });
                    Ok(String::new())
                })
            });
            assert_eq!(actual.as_deref().map_err(String::as_str), expected);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires two explicitly isolated installer-managed Agents"]
    fn live_first_study_preflight() {
        let endpoints = std::env::var("KYUUBIKI_STUDY_TEST_ENDPOINTS").unwrap();
        let addresses = endpoints
            .split(',')
            .map(|s| s.parse::<SocketAddr>().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(addresses.len(), 2);
        let expected = std::env::var("KYUUBIKI_STUDY_TEST_AGENT_IDS").unwrap_or(endpoints);
        let ids = expected.split(',').collect::<Vec<_>>();
        assert_eq!(ids.len(), addresses.len());
        assert!(ids.iter().all(|id| valid_id(id)));
        assert_ne!(ids[0], ids[1]);
        for (addr, expected_id) in addresses.into_iter().zip(ids) {
            assert!(
                addr.ip().is_loopback()
                    && addr.port() > 1024
                    && ![3000, 4000, 5001, 5002].contains(&addr.port())
            );
            assert_eq!(probe(addr).unwrap(), expected_id);
        }
    }
}
