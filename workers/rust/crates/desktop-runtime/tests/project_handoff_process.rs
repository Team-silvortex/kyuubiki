//! The roles run in distinct OS processes, with no access to the real desktop mailbox.
use kyuubiki_desktop_runtime::project_handoff::{
    FailureReason, claim, finish, first_research, installer_services, launch,
};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Child, Command};
use std::time::{Duration, Instant};

const ROLE: &str = "KYUUBIKI_HANDOFF_TEST_ROLE";
const FIRST: &str = "beam-a";
const SECOND: &str = "beam-b";

fn study_visit(
    agent: Option<&str>,
    start: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::scope(|scope| {
        scope.spawn(|| {
            listener.set_nonblocking(true).unwrap();
            let deadline = Instant::now() + Duration::from_secs(5);
            let mut socket = loop {
                match listener.accept() {
                    Ok((socket, _)) => break socket,
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        assert!(Instant::now() < deadline, "missing study preflight");
                        std::thread::sleep(Duration::from_millis(5));
                    }
                    Err(e) => panic!("study listener failed: {e}"),
                }
            };
            socket.set_nonblocking(false).unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut size = [0; 4];
            socket.read_exact(&mut size).unwrap();
            let len = u32::from_be_bytes(size) as usize;
            assert!(len < 4096);
            let mut frame = vec![0; len];
            socket.read_exact(&mut frame).unwrap();
            let req: serde_json::Value = serde_json::from_slice(&frame).unwrap();
            assert_eq!(req["method"], "describe_agent");
            let reply = kyuubiki_protocol::RpcResponse::success(
                req["id"].as_str().unwrap(),
                serde_json::json!({
                    "program":"kyuubiki-rust-agent", "role":"solver_agent",
                    "protocol":{"rpc_version":1,"methods":["describe_agent","solve_beam_1d"]},
                    "deployment_readiness":{"agent_id":agent,"ready":true},
                    "connection_access":{"control_allowed":true},
                    "lifecycle":{"accepting_new_work":true},
                    "execution_admission":{"active_execution_count":0,"max_active_executions":1}
                }),
            );
            let bytes = serde_json::to_vec(&reply).unwrap();
            socket
                .write_all(&(bytes.len() as u32).to_be_bytes())
                .unwrap();
            socket.write_all(&bytes).unwrap();
        });
        first_research::launch_on_loopback(port, start)
    })
}

fn actor(home: &Path, role: &str) -> Command {
    let mut command = Command::new(std::env::current_exe().unwrap());
    command
        .args(["--ignored", "--exact", "isolated_actor", "--nocapture"])
        .env(ROLE, role)
        .env("HOME", home)
        .env("APPDATA", home)
        .env("XDG_CONFIG_HOME", home);
    command
}

struct Receiver(Child);
impl Drop for Receiver {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn next_request_id(project: bool) -> String {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        if project {
            if let Some(ticket) = claim().unwrap() {
                assert_eq!(ticket.project_id, FIRST);
                return ticket.id;
            }
        } else if let Some(v) = installer_services::claim().unwrap() {
            return serde_json::to_value(v).unwrap()["id"]
                .as_str()
                .unwrap()
                .into();
        }
        assert!(Instant::now() < deadline, "no fresh handoff request");
        std::thread::sleep(Duration::from_millis(10));
    }
}

fn check_sender_death(home: &Path, project: bool) {
    let role = if project {
        "abandoned-project"
    } else {
        "abandoned-visit"
    };
    let start = |f: &mut dyn FnMut() -> Result<String, String>| {
        if project {
            launch(FIRST.into(), f)
        } else {
            installer_services::launch(f)
        }
    };
    let confirm = |id: &str| {
        if project {
            finish(id, Some(FIRST), None)
        } else {
            installer_services::finish(id, true)
        }
    };
    let mut sender = Receiver(actor(home, role).spawn().unwrap());
    let old = next_request_id(project);
    assert!(
        matches!(start(&mut || panic!("stole a live sender's request")),
                     Err(e) if e == "handoff:busy")
    );
    sender.0.kill().unwrap();
    sender.0.wait().unwrap();
    confirm(&old).unwrap();
    let retry = Instant::now();
    std::thread::scope(|scope| {
        let outcome = start(&mut || {
            assert!(
                retry.elapsed() < Duration::from_secs(5),
                "waited for the old ticket TTL"
            );
            scope.spawn(|| {
                let new = next_request_id(project);
                assert_ne!(new, old);
                assert!(confirm(&old).is_err());
                confirm(&new).unwrap();
            });
            Ok("manual retry".into())
        });
        assert_eq!(outcome.unwrap(), if project { FIRST } else { "services" });
    });
}

#[test]
#[ignore = "invoked only as a child of cold_and_warm_handoffs"]
fn isolated_actor() {
    let Ok(role) = std::env::var(ROLE) else {
        return;
    };
    let home = std::path::PathBuf::from(std::env::var_os("HOME").unwrap());
    assert!(home.join("isolated-test").is_file());
    if role == "abandoned-visit" {
        installer_services::launch(|| Ok("started".into())).expect("test should kill this sender");
        return;
    }
    if role == "abandoned-project" {
        launch(FIRST.into(), || Ok("started".into())).expect("test should kill this sender");
        return;
    }
    if role == "installer" {
        let deadline = Instant::now() + Duration::from_secs(10);
        for visible in [true, false] {
            let visit = loop {
                if let Some(v) = installer_services::claim().unwrap() {
                    break serde_json::to_value(v).unwrap();
                }
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(10));
            };
            assert_eq!(visit.as_object().unwrap().len(), 2);
            assert!(visit["expires"].is_u64());
            let id = visit["id"].as_str().unwrap();
            assert!(claim().unwrap().is_none());
            assert!(installer_services::claim().unwrap().is_none());
            assert!(finish(id, Some("services"), None).is_err());
            installer_services::finish(id, visible).unwrap();
        }
        return;
    }
    if role == "workbench" {
        let deadline = Instant::now() + Duration::from_secs(15);
        for expected in [FIRST, "offline", "not-in-library", SECOND] {
            let ticket = loop {
                if let Some(t) = claim().unwrap() {
                    break t;
                }
                assert!(Instant::now() < deadline, "no ticket for {expected}");
                std::thread::sleep(Duration::from_millis(10));
            };
            assert_eq!(ticket.project_id, expected);
            assert!(claim().unwrap().is_none(), "claimed ticket replayed");
            let selected = [FIRST, SECOND].into_iter().find(|id| *id == expected);
            let reason = match expected {
                "offline" => Some(FailureReason::CatalogUnavailable),
                "not-in-library" => Some(FailureReason::ProjectNotFound),
                _ => None,
            };
            finish(&ticket.id, selected, reason).unwrap();
        }
        for (visible, agent) in [
            (false, Some("beam-solver")),
            (true, None),
            (true, Some("stale-solver")),
            (true, Some("beam-solver")),
        ] {
            let visit = loop {
                if let Some(v) = first_research::claim().unwrap() {
                    break serde_json::to_value(v).unwrap();
                }
                assert!(Instant::now() < deadline, "missing study visit");
                std::thread::sleep(Duration::from_millis(10));
            };
            assert_eq!(visit["view"], "first-research");
            assert!(visit.get("projectId").is_none());
            let id = visit["id"].as_str().unwrap();
            assert!(first_research::claim().unwrap().is_none());
            assert!(claim().unwrap().is_none());
            assert!(finish(id, Some("first-research"), None).is_err());
            assert!(installer_services::finish(id, true).is_err());
            first_research::finish(id, visible, agent.map(str::to_owned)).unwrap();
            assert!(first_research::finish(id, true, Some("beam-solver".into())).is_err());
        }
        return;
    }
    assert_eq!(role, "hub");
    check_sender_death(&home, false);
    check_sender_death(&home, true);
    assert_eq!(
        launch(FIRST.into(), || Err("open refused".into())).unwrap_err(),
        "open refused"
    );
    let mut receiver = None;
    let cold = launch(FIRST.into(), || {
        receiver = Some(Receiver(actor(&home, "workbench").spawn().unwrap()));
        Ok("started".into())
    });
    assert_eq!(cold.unwrap(), FIRST);
    let mut receiver = receiver.unwrap();
    let mut reactivate = || {
        assert!(receiver.0.try_wait().unwrap().is_none());
        Ok("already running".into())
    };
    assert_eq!(
        launch("offline".into(), &mut reactivate).unwrap_err(),
        "handoff:catalog_unavailable"
    );
    assert_eq!(
        launch("not-in-library".into(), &mut reactivate).unwrap_err(),
        "handoff:project_not_found"
    );
    assert_eq!(launch(SECOND.into(), &mut reactivate).unwrap(), SECOND);
    assert_eq!(
        study_visit(None, || panic!("anonymous Agent launched Workbench")).unwrap_err(),
        "study:identity"
    );
    for expected in ["handoff:unconfirmed", "study:blocked", "study:unverified"] {
        assert_eq!(
            study_visit(Some("beam-solver"), &mut reactivate).unwrap_err(),
            expected
        );
    }
    assert_eq!(
        study_visit(Some("beam-solver"), reactivate).unwrap(),
        "first-research"
    );
    assert!(receiver.0.wait().unwrap().success());
    assert!(claim().unwrap().is_none());
    let mut installer = None;
    assert_eq!(
        installer_services::launch(|| {
            installer = Some(Receiver(actor(&home, "installer").spawn().unwrap()));
            Ok("started".into())
        })
        .unwrap(),
        "services"
    );
    let mut installer = installer.unwrap();
    assert_eq!(
        installer_services::launch(|| {
            assert!(installer.0.try_wait().unwrap().is_none());
            Ok("reactivated".into())
        })
        .unwrap_err(),
        "handoff:unconfirmed"
    );
    assert!(installer.0.wait().unwrap().success());
    assert!(installer_services::claim().unwrap().is_none());
}

#[test]
fn cold_and_warm_handoffs() {
    let dir = std::env::temp_dir().join(format!(
        "kyuubiki-handoff-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("isolated-test"), []).unwrap();
    let output = actor(&dir, "hub").output().unwrap();
    fs::remove_dir_all(&dir).unwrap();
    assert!(
        output.status.success(),
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
}
