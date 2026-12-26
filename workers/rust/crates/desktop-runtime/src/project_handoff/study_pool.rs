//! A model may ask the Installer to *inspect* the already configured pool.
//! No host, port, script or service mutation is accepted over the mailbox.
use super::*;
use serde_json::{Value, json};
use std::net::SocketAddr;

const BAD: &str = "study:configuration";

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Study {
    Truss,
    Stand,
    Beam,
    Field,
    Harness,
}

impl Study {
    fn prefix(self) -> &'static str {
        match self {
            Self::Truss => "inspect-truss-",
            Self::Stand => "inspect-stand-",
            Self::Beam => "inspect-beam-",
            Self::Field => "inspect-field-",
            Self::Harness => "inspect-harness-",
        }
    }

    fn solvers(self) -> &'static [&'static str] {
        match self {
            Self::Truss => &["solve_truss_2d"],
            Self::Stand => &["solve_truss_3d"],
            Self::Beam => &["solve_beam_1d"],
            // Harness discovers the intersection; it has no mandatory example solver.
            Self::Harness => &[],
            // The starter with four prescribed temperatures ends at heat.
            Self::Field => &[
                "solve_electrostatic_plane_triangle_2d",
                "solve_heat_plane_triangle_2d",
                "solve_thermal_plane_triangle_2d",
                "solve_electrostatic_plane_quad_2d",
                "solve_heat_plane_quad_2d",
            ],
        }
    }

    fn from_ticket(view: &str) -> Option<Self> {
        [
            Self::Truss,
            Self::Stand,
            Self::Beam,
            Self::Field,
            Self::Harness,
        ]
        .into_iter()
        .find(|kind| {
            view.strip_prefix(kind.prefix()).is_some_and(|v| {
                v.len() == 32
                    && v.bytes()
                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
            })
        })
    }
}

pub(super) fn is_inspection(view: &str) -> bool {
    Study::from_ticket(view).is_some()
}

#[derive(Debug, Serialize, PartialEq)]
pub struct Pool {
    kind: Study,
    members: Vec<Member>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    solvers: Vec<String>,
}

#[derive(Debug, Serialize, PartialEq)]
struct Member {
    id: String,
    address: SocketAddr,
    build: String,
}

impl Pool {
    fn evidence(&self) -> Result<String, String> {
        let bytes = serde_json::to_vec(self).map_err(|_| BAD)?;
        let digest = ring::digest::digest(&ring::digest::SHA256, &bytes);
        Ok(digest.as_ref().iter().map(|b| format!("{b:02x}")).collect())
    }
}

fn observe(
    kind: Study,
    endpoints: &str,
    probe: impl Fn(SocketAddr) -> Result<Value, String>,
) -> Result<Pool, String> {
    let mut pool = Pool {
        kind,
        members: vec![],
        solvers: vec![],
    };
    let addresses = endpoints
        .split(',')
        .map(|entry| {
            entry
                .trim()
                .parse::<SocketAddr>()
                .ok()
                .filter(|addr| addr.ip().is_loopback() && addr.port() > 1024)
                .ok_or(BAD)
        })
        .collect::<Result<Vec<_>, _>>()?;
    if addresses.is_empty() || addresses.len() > 8 {
        return Err(BAD.into());
    }
    for addr in addresses {
        let desc = probe(addr)?;
        let id = if kind == Study::Harness {
            let methods = desc["protocol"]["methods"].as_array().ok_or(BAD)?;
            if pool.members.is_empty() {
                pool.solvers = methods
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|name| {
                        name.starts_with("solve_")
                            && (7..=96).contains(&name.len())
                            && name
                                .bytes()
                                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
                    })
                    .map(str::to_owned)
                    .collect();
                pool.solvers.sort_unstable();
                pool.solvers.dedup();
                if pool.solvers.len() > 512 {
                    return Err(BAD.into());
                }
            } else {
                pool.solvers
                    .retain(|name| methods.iter().any(|method| method == name));
            }
            // Check identity, readiness, capacity and admission on every peer.
            let method = pool.solvers.first().ok_or("study:capability")?;
            first_research::check_solver(&desc, method)?
        } else {
            let (first, rest) = kind.solvers().split_first().ok_or(BAD)?;
            let id = first_research::check_solver(&desc, first)?;
            for method in rest {
                first_research::check_solver(&desc, method)?;
            }
            id
        };
        if pool
            .members
            .iter()
            .any(|peer| peer.id == id || peer.address == addr)
            || id.len() > 128
            || !id
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
        {
            return Err("study:identity".into());
        }
        let build = desc["solver_build"]["executable_sha256"]
            .as_str()
            .filter(|sha| sha.len() == 64 && sha.bytes().all(|c| c.is_ascii_hexdigit()))
            .ok_or("study:build")?;
        pool.members.push(Member {
            address: addr,
            id,
            build: build.into(),
        });
    }
    Ok(pool)
}

pub fn read_pool(kind: Study) -> Result<Pool, String> {
    observe(
        kind,
        &crate::runtime_control::local_study_endpoints()?,
        |addr| {
            crate::direct_mesh_rpc::request_with_timeout(
                &addr.to_string(),
                "describe_agent",
                json!({}),
                Duration::from_secs(3),
            )
            .map(|(desc, _)| desc)
            .map_err(|_| "study:unreachable".into())
        },
    )
}

pub fn launch(
    kind: Study,
    offer: &str,
    start: impl FnOnce() -> Result<String, String>,
) -> Result<Pool, String> {
    let target = format!("{}{offer}", kind.prefix());
    if !is_inspection(&target) {
        return Err("study:offer".into());
    }
    let before = read_pool(kind)?;
    launch_checked_at(
        &installer_services::mailbox()?,
        target,
        Some([2, 3]),
        Some(&before.evidence()?),
        start,
    )?;
    if read_pool(kind)? != before {
        return Err("study:changed".into());
    }
    Ok(before)
}

// Only the inspection ticket determines the method. Do not expose member
// addresses, executable paths or the pool fingerprint to the progress UI.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Inspection {
    ticket: String,
    #[serde(flatten)]
    methods: Methods,
    count: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(untagged)]
enum Methods {
    Single { solver: &'static str },
    Chain { solvers: &'static [&'static str] },
    Common { solvers: Vec<String> },
}

impl From<Study> for Methods {
    fn from(kind: Study) -> Self {
        match kind.solvers() {
            [solver] => Self::Single { solver },
            solvers => Self::Chain { solvers },
        }
    }
}

pub fn inspect(id: &str) -> Result<Inspection, String> {
    inspect_at(&installer_services::mailbox()?, id, read_pool)
}

fn inspect_at(
    path: &Path,
    id: &str,
    probe: impl FnOnce(Study) -> Result<Pool, String>,
) -> Result<Inspection, String> {
    let eligible = |record: &Record| {
        record.phase == "claimed"
            && record.ticket.id == id
            && is_inspection(&record.ticket.project_id)
            && record.study_agent.is_none()
    };
    let target = access(path, false, |slot| {
        let record = slot
            .as_ref()
            .filter(|r| eligible(r))
            .ok_or("handoff:expired")?;
        Ok((record.ticket.project_id.clone(), false))
    })?;
    // Never hold the mailbox lock across the network check. Recheck the visit after it.
    let kind = Study::from_ticket(&target).ok_or(BAD)?;
    let pool = probe(kind)?;
    if pool.kind != kind {
        return Err("study:changed".into());
    }
    access(path, false, |slot| {
        let r = slot
            .as_mut()
            .filter(|r| eligible(r) && r.ticket.project_id == target)
            .ok_or("handoff:expired")?;
        r.study_agent = Some(pool.evidence()?);
        Ok((
            Inspection {
                ticket: target,
                methods: if kind == Study::Harness {
                    Methods::Common {
                        solvers: pool.solvers,
                    }
                } else {
                    kind.into()
                },
                count: pool.members.len(),
            },
            true,
        ))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use Study::{Beam, Field, Harness, Stand, Truss};

    #[test]
    #[ignore = "requires two isolated test workers and explicit endpoints"]
    fn live_pool_preflight() {
        let endpoints = std::env::var("KYUUBIKI_STUDY_TEST_ENDPOINTS").unwrap();
        let ports = endpoints
            .split(',')
            .map(|s| s.parse::<SocketAddr>().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(ports.len(), 2);
        assert!(ports.iter().all(|a| a.ip().is_loopback()
            && a.port() > 1024
            && ![3000, 4000, 5001, 5002].contains(&a.port())));
        assert_eq!(
            crate::runtime_control::local_study_endpoints().unwrap(),
            endpoints
        );
        for kind in [Truss, Stand, Beam, Field, Harness] {
            let pool = read_pool(kind).unwrap();
            assert_eq!(pool.members[0].id, "owned-live-agent");
            assert_eq!(pool.members[1].id, "owned-live-peer");
            assert_eq!(pool, read_pool(kind).unwrap());
        }
    }
    fn fixture(agent: &str, build: &str) -> Value {
        json!({"program":"kyuubiki-rust-agent","role":"solver_agent",
            "protocol":{"rpc_version":1,"methods":["solve_truss_2d"]},
            "deployment_readiness":{"agent_id":agent,"ready":true},
            "connection_access":{"control_allowed":true},
            "lifecycle":{"accepting_new_work":true},
            "execution_admission":{"active_execution_count":0,"max_active_executions":2},
            "solver_build":{"executable_sha256":build.repeat(64)}})
    }
    #[test]
    fn inspection_is_local_unique_and_build_sensitive() {
        let local = "127.0.0.1:18081";
        let first = || observe(Truss, local, |_| Ok(fixture("test", "a"))).unwrap();
        let second = observe(Truss, local, |_| Ok(fixture("test", "b"))).unwrap();
        assert_ne!(first().evidence(), second.evidence());
        assert!(observe(Truss, "192.0.2.1:12345", |_| panic!()).is_err());
        assert!(
            observe(Truss, &format!("{local},127.0.0.1:18082"), |_| Ok(fixture(
                "test", "a"
            )))
            .is_err()
        );
        assert!(observe(Truss, local, |_| Ok(fixture("test", "x"))).is_err());
        assert!(
            observe(Truss, local, |_| {
                let mut wrong = fixture("test", "b");
                wrong["protocol"]["methods"] = json!(["solve_beam_1d"]);
                Ok(wrong)
            })
            .is_err()
        );
    }
    #[test]
    fn pool_evidence_is_specific_to_the_ticket_and_required_solver() {
        let local = "127.0.0.1:18081";
        assert!(observe(Beam, local, |_| Ok(fixture("test", "a"))).is_err());
        let both = |kind| {
            observe(kind, local, |_| {
                let mut desc = fixture("test", "a");
                desc["protocol"]["methods"] = json!(["solve_beam_1d", "solve_truss_2d"]);
                Ok(desc)
            })
            .unwrap()
            .evidence()
            .unwrap()
        };
        assert_ne!(both(Beam), both(Truss));
        assert_eq!(
            Study::from_ticket(&format!("inspect-beam-{}", "a".repeat(32))),
            Some(Beam)
        );
        for name in ["inspect-unknown-", "inspect-truss-beam-", "inspect-beam-1"] {
            assert!(!is_inspection(&format!("{name}{}", "a".repeat(32))));
        }
    }
    #[test]
    fn stand_inspection_does_not_accept_a_planar_solver() {
        let view = format!("inspect-stand-{}", "f".repeat(32));
        assert_eq!(Study::from_ticket(&view), Some(Stand));
        assert_eq!(
            json!(Methods::from(Stand)),
            json!({"solver":"solve_truss_3d"})
        );
        let local = "127.0.0.1:18081";
        assert!(observe(Stand, local, |_| Ok(fixture("test", "a"))).is_err());
        let mut desc = fixture("test", "a");
        desc["protocol"]["methods"] = json!(["solve_truss_3d"]);
        assert!(observe(Stand, local, |_| Ok(desc.clone())).is_ok());
        assert!(observe(Truss, local, |_| Ok(desc.clone())).is_err());
    }
    #[test]
    fn field_inspection_checks_the_whole_chain_on_each_peer() {
        let view = format!("inspect-field-{}", "f".repeat(32));
        assert_eq!(Study::from_ticket(&view), Some(Field));
        assert_eq!(
            json!(Methods::from(Field)),
            json!({"solvers":Field.solvers()})
        );
        assert_eq!(
            json!(Methods::from(Truss)),
            json!({"solver":"solve_truss_2d"})
        );
        let test = |omit: Option<usize>| {
            observe(Field, "127.0.0.1:18081,127.0.0.1:18082", |addr| {
                let mut desc = fixture(&addr.port().to_string(), "a");
                let mut methods = Field.solvers().to_vec();
                if addr.port() == 18082 {
                    if let Some(index) = omit {
                        methods.remove(index);
                    }
                }
                desc["protocol"]["methods"] = json!(methods);
                Ok(desc)
            })
        };
        assert!(test(None).is_ok());
        for index in 0..Field.solvers().len() {
            assert!(test(Some(index)).is_err());
        }
    }

    #[test]
    fn harness_inspection_pins_common_solver_evidence_not_a_demo_profile() {
        let ticket = format!("inspect-harness-{}", "1".repeat(32));
        assert_eq!(Study::from_ticket(&ticket), Some(Harness));
        let inspect = |second: Value| {
            observe(Harness, "127.0.0.1:18081,127.0.0.1:18082", |addr| {
                let mut desc = fixture(&addr.port().to_string(), "a");
                desc["protocol"]["methods"] = if addr.port() == 18081 {
                    json!([
                        "control",
                        "solve_x",
                        "solve_y",
                        "solve_x",
                        "solve_not/a/method"
                    ])
                } else {
                    second.clone()
                };
                Ok(desc)
            })
        };
        let a = inspect(json!(["solve_y", "solve_x", "control"])).unwrap();
        let b = inspect(json!(["solve_x", "solve_y"])).unwrap();
        assert_eq!(a.solvers, ["solve_x", "solve_y"]);
        assert_eq!(a.evidence(), b.evidence());
        let c = inspect(json!(["solve_y", "solve_z"])).unwrap();
        assert_eq!(c.solvers, ["solve_y"]);
        assert_ne!(a.evidence(), c.evidence());
        assert!(inspect(json!(["solve_z", "control", "solve_not/a/method"])).is_err());
    }

    #[test]
    fn visible_services_alone_never_grant_a_study() {
        let root =
            std::env::temp_dir().join(format!("kyuubiki-truss-{}-{}", std::process::id(), clock()));
        fs::create_dir(&root).unwrap();
        let path = root.join("inspection.json");
        let view = format!("{}{}", Truss.prefix(), "a".repeat(32));
        let pool = |kind| observe(kind, "127.0.0.1:18081", |_| Ok(fixture("test", "a")));
        for (inspect, expected) in [(false, false), (true, true)] {
            let ok = std::thread::scope(|s| {
                launch_checked_at(
                    &path,
                    view.clone(),
                    Some([2, 3]),
                    Some(&pool(Truss).unwrap().evidence().unwrap()),
                    || {
                        s.spawn(|| {
                            let until = Instant::now() + Duration::from_secs(5);
                            let id = loop {
                                if let Some(t) = claim_at(&path).unwrap() {
                                    break t.id;
                                }
                                assert!(Instant::now() < until);
                                std::thread::sleep(Duration::from_millis(10));
                            };
                            assert!(inspect_at(&path, "old", |_| panic!()).is_err());
                            if inspect {
                                let receipt = inspect_at(&path, &id, pool).unwrap();
                                assert_eq!(receipt.ticket, view);
                                assert_eq!(receipt.methods, Methods::from(Truss));
                                assert_eq!(receipt.count, 1);
                                assert!(inspect_at(&path, &id, |_| panic!()).is_err());
                            }
                            finish_at(&path, &id, Some("services"), None).unwrap();
                        });
                        Ok(String::new())
                    },
                )
                .is_ok()
            });
            assert_eq!(ok, expected);
        }
        fs::remove_dir_all(root).unwrap();
    }
}
