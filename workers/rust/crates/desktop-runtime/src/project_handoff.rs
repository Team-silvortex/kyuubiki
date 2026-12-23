//! User-local navigation only. Projects and fixed views use separate mailboxes;
//! a visit never carries a bundle path, solver request or executable action.
use fs2::FileExt;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const TTL_MS: u64 = 45_000;
const BUSY: &str = "handoff:busy";
const UNAVAILABLE: &str = "handoff:storage_unavailable";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub id: String,
    pub project_id: String,
    pub expires: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_step: Option<[u8; 2]>,
}

#[derive(Serialize, Deserialize)]
struct Record {
    ticket: Ticket,
    phase: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    study_agent: Option<String>,
    #[serde(default)]
    sender_guarded: bool,
}

fn clock() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn open_local_file(path: &Path, create: bool) -> Result<Option<File>, String> {
    let root = path.parent().ok_or(UNAVAILABLE)?;
    if create {
        fs::create_dir_all(root).map_err(|_| UNAVAILABLE)?;
    }
    if fs::symlink_metadata(root).is_ok_and(|m| !m.is_dir())
        || fs::symlink_metadata(path).is_ok_and(|m| !m.is_file())
    {
        return Err(UNAVAILABLE.into());
    }
    let mut opts = OpenOptions::new();
    opts.read(true).write(true).create(create).truncate(false);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    match opts.open(path) {
        Err(e) if !create && e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        other => other.map(Some).map_err(|_| UNAVAILABLE.into()),
    }
}

struct HandoffLock(File);

impl HandoffLock {
    fn acquire(file: File, wait: Duration) -> Result<Self, String> {
        let deadline = Instant::now() + wait;
        loop {
            match file.try_lock_exclusive() {
                Ok(()) => return Ok(Self(file)),
                Err(e) if e.raw_os_error() == fs2::lock_contended_error().raw_os_error() => {
                    if Instant::now() >= deadline {
                        return Err(BUSY.into());
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
                Err(_) => return Err(UNAVAILABLE.into()),
            }
        }
    }
}

impl Drop for HandoffLock {
    fn drop(&mut self) {
        // A concurrent fork can keep this open file description alive after the handoff.
        let _ = FileExt::unlock(&self.0);
    }
}

// All transitions, including claiming a request across two open windows, are serialized.
fn access<T>(
    path: &Path,
    create: bool,
    f: impl FnOnce(&mut Option<Record>) -> Result<(T, bool), String>,
) -> Result<T, String> {
    let Some(file) = open_local_file(path, create)? else {
        return Ok(f(&mut None)?.0);
    };
    let mut lock = HandoffLock::acquire(file, Duration::from_millis(250))?;
    let file = &mut lock.0;
    let meta = file.metadata().map_err(|_| UNAVAILABLE)?;
    if !meta.is_file() || meta.len() > 4096 {
        return Err(UNAVAILABLE.into());
    }
    let mut bytes = Vec::new();
    Read::by_ref(file)
        .take(4097)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    // Torn ephemeral requests after a crash are never replayed.
    let mut record = serde_json::from_slice::<Record>(&bytes).ok().filter(|r| {
        let now = clock();
        r.ticket.expires > now && r.ticket.expires <= now.saturating_add(TTL_MS)
    });
    let (value, dirty) = f(&mut record)?;
    if dirty {
        let bytes = record
            .map(|r| serde_json::to_vec(&r))
            .transpose()
            .map_err(|_| UNAVAILABLE)?
            .unwrap_or_default();
        file.rewind()
            .and_then(|()| file.set_len(0))
            .and_then(|()| file.write_all(&bytes))
            .map_err(|_| UNAVAILABLE)?;
    }
    Ok(value)
}

fn claim_at(path: &Path) -> Result<Option<Ticket>, String> {
    access(path, false, |slot| match slot {
        Some(r) if r.phase == "pending" => {
            r.phase = "claimed".into();
            Ok((Some(r.ticket.clone()), true))
        }
        _ => Ok((None, false)),
    })
}

fn project_mailbox() -> Result<PathBuf, String> {
    Ok(super::desktop_preferences_dir()?.join("desktop-project-handoff-v1.json"))
}

pub fn claim() -> Result<Option<Ticket>, String> {
    claim_at(&project_mailbox()?)
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FailureReason {
    CatalogUnavailable,
    ProjectNotFound,
    ModelStopped,
}

fn finish_at(
    path: &Path,
    id: &str,
    selected: Option<&str>,
    reason: Option<FailureReason>,
) -> Result<(), String> {
    access(path, false, |slot| {
        let r = slot
            .as_mut()
            .filter(|r| r.ticket.id == id && r.phase == "claimed")
            .ok_or("handoff:expired")?;
        r.phase = match (selected, reason) {
            (_, Some(FailureReason::ModelStopped)) if r.ticket.model_step.is_some() => {
                "model_stopped"
            }
            (Some(project), None) if project == r.ticket.project_id => "selected",
            (Some("services"), None)
                if study_pool::is_inspection(&r.ticket.project_id) && r.study_agent.is_some() =>
            {
                "selected"
            }
            (None, Some(FailureReason::CatalogUnavailable)) => "catalog_unavailable",
            (None, Some(FailureReason::ProjectNotFound)) => "project_not_found",
            _ => "unconfirmed",
        }
        .into();
        Ok(((), true))
    })
}

pub fn finish(
    id: &str,
    selected: Option<&str>,
    reason: Option<FailureReason>,
) -> Result<(), String> {
    finish_at(&project_mailbox()?, id, selected, reason)
}

fn launch_at(
    path: &Path,
    project_id: String,
    model_step: Option<[u8; 2]>,
    launch: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    launch_checked_at(path, project_id, model_step, None, launch)
}

fn launch_checked_at(
    path: &Path,
    project_id: String,
    model_step: Option<[u8; 2]>,
    expected_agent: Option<&str>,
    launch: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    if model_step.is_some_and(|[step, total]| step == 0 || step > total || total > 16) {
        return Err("handoff:invalid_step".into());
    }
    if project_id.is_empty()
        || project_id.trim() != project_id
        || project_id.len() > 256
        || project_id.chars().any(char::is_control)
    {
        return Err("handoff:invalid_project".into());
    }
    let mut nonce = [0; 16];
    SystemRandom::new()
        .fill(&mut nonce)
        .map_err(|_| UNAVAILABLE)?;
    let id = u128::from_ne_bytes(nonce).to_string();
    // Separate from the short mailbox lock: the receiver must be able to claim and finish
    // while Hub waits. The OS releases this lease even when Hub cannot run its cleanup.
    let sender = open_local_file(&path.with_extension("sender.lock"), true)?.ok_or(UNAVAILABLE)?;
    let _sender = HandoffLock::acquire(sender, Duration::ZERO)?;
    access(path, true, |slot| {
        // An older sender has no lease; keep its original TTL rather than stealing it.
        if slot.as_ref().is_some_and(|r| !r.sender_guarded) {
            return Err(BUSY.into());
        }
        *slot = Some(Record {
            ticket: Ticket {
                id: id.clone(),
                project_id: project_id.clone(),
                expires: clock() + TTL_MS,
                model_step,
            },
            phase: "starting".into(),
            study_agent: None,
            sender_guarded: true,
        });
        Ok(((), true))
    })?;
    let until = Instant::now() + Duration::from_millis(TTL_MS);
    let outcome = launch().and_then(|_| {
        loop {
            match access(path, false, |slot| {
                let r = slot
                    .as_mut()
                    .filter(|r| r.ticket.id == id)
                    .ok_or("handoff:expired")?;
                let publish = r.phase == "starting";
                if publish {
                    r.phase = "pending".into();
                }
                if r.phase == "selected" && r.study_agent.as_deref() != expected_agent {
                    return Err("study:unverified".into());
                }
                if r.phase == "study_blocked" {
                    return Err("study:blocked".into());
                }
                Ok((r.phase.clone(), publish))
            }) {
                Ok(s) if s == "selected" => break Ok(project_id.clone()),
                Ok(s)
                    if matches!(
                        s.as_str(),
                        "unconfirmed"
                            | "project_not_found"
                            | "catalog_unavailable"
                            | "model_stopped"
                    ) =>
                {
                    break Err(format!("handoff:{s}"));
                }
                Err(e) if e != BUSY => break Err(e),
                _ if Instant::now() >= until => break Err("handoff:expired".into()),
                _ => std::thread::sleep(Duration::from_millis(150)),
            }
        }
    });
    let _ = access(path, false, |slot| {
        let ours = slot.as_ref().is_some_and(|r| r.ticket.id == id);
        if ours {
            *slot = None;
        }
        Ok(((), ours))
    });
    outcome
}

pub fn launch(
    project_id: String,
    start: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    launch_with_step(project_id, None, start)
}

pub fn launch_with_step(
    project_id: String,
    step: Option<[u8; 2]>,
    start: impl FnOnce() -> Result<String, String>,
) -> Result<String, String> {
    launch_at(&project_mailbox()?, project_id, step, start)
}

/// The existing project catalog is not a prerequisite for the guided study.
pub mod first_research;
pub mod study_pool;

/// Separate mailbox and fixed destination: Installer never receives a research project or a service action.
pub mod installer_services {
    use super::*;

    pub(super) fn mailbox() -> Result<PathBuf, String> {
        Ok(super::super::desktop_preferences_dir()?.join("desktop-services-handoff-v1.json"))
    }

    pub fn launch(start: impl FnOnce() -> Result<String, String>) -> Result<String, String> {
        launch_with_step(None, start)
    }

    pub fn launch_with_step(
        step: Option<[u8; 2]>,
        start: impl FnOnce() -> Result<String, String>,
    ) -> Result<String, String> {
        launch_at(&mailbox()?, "services".into(), step, start)
    }

    #[derive(Serialize)]
    pub struct Visit {
        id: String,
        expires: u64,
        #[serde(skip_serializing_if = "Option::is_none")]
        inspection: Option<String>,
        #[serde(rename = "modelStep", skip_serializing_if = "Option::is_none")]
        model_step: Option<[u8; 2]>,
    }

    pub fn claim() -> Result<Option<Visit>, String> {
        Ok(claim_at(&mailbox()?)?
            .filter(|t| t.project_id == "services" || study_pool::is_inspection(&t.project_id))
            .map(|t| Visit {
                inspection: study_pool::is_inspection(&t.project_id).then_some(t.project_id),
                id: t.id,
                expires: t.expires,
                model_step: t.model_step,
            }))
    }

    pub fn finish(id: &str, visible: bool) -> Result<(), String> {
        finish_at(&mailbox()?, id, visible.then_some("services"), None)
    }

    pub fn stop_model(id: &str) -> Result<(), String> {
        finish_at(&mailbox()?, id, None, Some(FailureReason::ModelStopped))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn sender_release_does_not_wait_for_inherited_descriptors() {
        let root = std::env::temp_dir().join(format!("kyuubiki-sender-{}", std::process::id()));
        let mailbox = root.join("handoff.json");
        let file = open_local_file(&mailbox.with_extension("sender.lock"), true)
            .unwrap()
            .unwrap();
        let first = HandoffLock::acquire(file, Duration::ZERO).unwrap();
        // A process forked before exec can hold the same open file description.
        let inherited = first.0.try_clone().unwrap();
        let attempt = || launch_at(&mailbox, "p".into(), None, || Err("launch failed".into()));
        assert_eq!(attempt().unwrap_err(), BUSY);
        drop(first);
        let retry = launch_at(&mailbox, "p".into(), None, || {
            drop(inherited);
            assert_eq!(attempt().unwrap_err(), BUSY);
            Err("retry reached launcher".into())
        });
        assert_eq!(retry.unwrap_err(), "retry reached launcher");
        assert_eq!(attempt().unwrap_err(), "launch failed");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn live_legacy_services_ticket_keeps_its_ttl() {
        let root =
            std::env::temp_dir().join(format!("kyuubiki-legacy-visit-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let path = root.join("services.json");
        let legacy = serde_json::json!({
            "ticket": {"id":"old", "projectId":"services", "expires":clock() + TTL_MS},
            "phase":"selected"
        });
        fs::write(&path, legacy.to_string()).unwrap();
        assert_eq!(
            launch_at(&path, "services".into(), None, || panic!(
                "stole legacy ticket"
            ))
            .unwrap_err(),
            BUSY
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), legacy.to_string());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn only_one_receiver_and_exact_readback_can_confirm() {
        let root = std::env::temp_dir().join(format!(
            "kyuubiki-handoff-test-{}-{}",
            std::process::id(),
            clock()
        ));
        let mailbox = root.join("handoff.json");
        for selected in [None, Some("same-name-other-id"), Some("p")] {
            let result = std::thread::scope(|scope| {
                launch_at(&mailbox, "p".into(), None, || {
                    assert!(
                        claim_at(&mailbox)?.is_none(),
                        "must not select before launch succeeds"
                    );
                    scope.spawn(|| {
                        let deadline = Instant::now() + Duration::from_secs(4);
                        let t = loop {
                            if let Ok(Some(t)) = claim_at(&mailbox) {
                                break t;
                            }
                            assert!(Instant::now() < deadline);
                            std::thread::sleep(Duration::from_millis(5));
                        };
                        assert!(claim_at(&mailbox).unwrap().is_none());
                        assert!(finish_at(&mailbox, "previous-request", Some("p"), None).is_err());
                        finish_at(&mailbox, &t.id, selected, None).unwrap();
                    });
                    Ok("launched".into())
                })
            });
            if selected == Some("p") {
                assert_eq!(result.as_deref(), Ok("p"));
            } else {
                assert_eq!(result.unwrap_err(), "handoff:unconfirmed");
            }
            assert!(claim_at(&mailbox).unwrap().is_none());
        }
        assert!(launch_at(&mailbox, "p".into(), None, || Err("not installed".into())).is_err());
        assert!(claim_at(&mailbox).unwrap().is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn model_stop_is_bound_to_the_claimed_step_and_cannot_pass_as_selection() {
        let root = std::env::temp_dir().join(format!("kyuubiki-stop-{}", std::process::id()));
        let mailbox = root.join("handoff.json");
        for bad in [[0, 1], [3, 2], [1, 17]] {
            assert_eq!(
                launch_at(&mailbox, "p".into(), Some(bad), || panic!()).unwrap_err(),
                "handoff:invalid_step"
            );
        }
        for step in [Some([2, 3]), None] {
            let result = std::thread::scope(|scope| {
                launch_at(&mailbox, "p".into(), step, || {
                    scope.spawn(|| {
                        let deadline = Instant::now() + Duration::from_secs(4);
                        let ticket = loop {
                            if let Some(ticket) = claim_at(&mailbox).unwrap() {
                                break ticket;
                            }
                            assert!(Instant::now() < deadline);
                            std::thread::sleep(Duration::from_millis(5));
                        };
                        assert_eq!(ticket.model_step, step);
                        let stop = |id| {
                            finish_at(&mailbox, id, Some("p"), Some(FailureReason::ModelStopped))
                        };
                        assert!(stop("old").is_err());
                        stop(&ticket.id).unwrap();
                        assert!(finish_at(&mailbox, &ticket.id, Some("p"), None).is_err());
                    });
                    Ok("launched".into())
                })
            });
            assert_eq!(
                result.unwrap_err(),
                if step.is_some() {
                    "handoff:model_stopped"
                } else {
                    "handoff:unconfirmed"
                }
            );
        }
        fs::remove_dir_all(root).unwrap();
    }
}
