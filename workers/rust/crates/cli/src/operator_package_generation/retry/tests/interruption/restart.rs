use super::*;
use serde_json::{Value, json};
use std::process::{Child, Command, Stdio};

const CHILD: &str =
    "operator_package_generation::retry::tests::interruption::restart::cleanup_retry_restart_child";

fn write_ready(path: &Path, value: Value) {
    let pending = path.with_extension("pending");
    fs::write(&pending, serde_json::to_vec(&value).unwrap()).unwrap();
    fs::rename(pending, path).unwrap();
}

#[test]
#[ignore = "owned child harness for cleanup worker termination and fresh-process session recovery"]
fn cleanup_retry_restart_child() {
    let Some(cache) = std::env::var_os("KYUUBIKI_RETRY_TEST_CACHE") else {
        return;
    };
    let cache = PathBuf::from(cache);
    let ready = PathBuf::from(std::env::var_os("KYUUBIKI_RETRY_TEST_READY").unwrap());
    let session = OperatorPackageGenerationSession::open(&cache).unwrap();
    if std::env::var("KYUUBIKI_RETRY_TEST_MODE").as_deref() == Ok("recover") {
        let report = session.janitor_report();
        // This process never prepares, downloads or executes a task.
        write_ready(
            &ready,
            json!({
                "removed_sessions": report.removed_stale_session_count,
                "active_sessions": report.retained_active_session_count,
            "invalid_sessions": report.retained_invalid_session_count,
                "pending": report.pending_abandoned_generation_count,
                "removed_generations": report.removed_abandoned_generation_count
            }),
        );
        return;
    }
    let stage = std::env::var("KYUUBIKI_RETRY_TEST_STAGE").unwrap();
    let stage = *STAGES
        .iter()
        .find(|candidate| **candidate == stage)
        .unwrap();
    let prepared = prepare_operator_package_generation(
        session.clone(),
        &cache.join("packages"),
        "operator.next",
    )
    .unwrap();
    let root = prepared.store_root().to_path_buf();
    fs::write(root.join("first-removable"), b"first").unwrap();
    fs::write(prepared.packages_root().join("payload"), b"keep").unwrap();
    let marker = root.join(GENERATION_MARKER_FILE);
    let saved = fs::read(&marker).unwrap();
    fs::write(&marker, b"delay cleanup until the worker hook is ready").unwrap();
    drop(prepared);
    assert_eq!(session.abandoned_generations.counts(), (1, 0));
    let reported_root = root.clone();
    session
        .abandoned_generations
        .hooks
        .set(stage, &root, move || {
            write_ready(&ready, json!({"root": reported_root, "stage": stage}));
            loop {
                std::thread::park_timeout(Duration::from_secs(60));
            }
        });
    fs::write(marker, saved).unwrap();
    loop {
        std::thread::park_timeout(Duration::from_secs(60));
    }
}

struct OwnedChild(Child);
impl OwnedChild {
    fn spawn(cache: &Path, ready: &Path, stage: &str, mode: &str) -> Self {
        Self(
            Command::new(std::env::current_exe().unwrap())
                .args(["--exact", CHILD, "--ignored", "--nocapture"])
                .env("KYUUBIKI_RETRY_TEST_CACHE", cache)
                .env("KYUUBIKI_RETRY_TEST_READY", ready)
                .env("KYUUBIKI_RETRY_TEST_STAGE", stage)
                .env("KYUUBIKI_RETRY_TEST_MODE", mode)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .spawn()
                .unwrap(),
        )
    }

    fn ready(&mut self, path: &Path, exits: bool) -> Value {
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let status = self.0.try_wait().unwrap();
            if path.exists() && (!exits || status.is_some()) {
                if exits {
                    assert!(status.unwrap().success());
                }
                return serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            }
            assert!(
                status.is_none(),
                "child exited before producing recovery evidence"
            );
            assert!(Instant::now() < deadline, "child timed out");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
impl Drop for OwnedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
fn killed_retry_worker_recovers_in_a_fresh_process_without_live_peer_deletion() {
    use std::os::unix::process::ExitStatusExt;
    for stage in STAGES {
        let fixture = Fixture::new();
        let active = fixture.prepared().commit();
        let ready = fixture.cache.join("worker-ready.json");
        let mut worker = OwnedChild::spawn(&fixture.cache, &ready, stage, "worker");
        let evidence = worker.ready(&ready, false);
        assert_eq!(evidence["stage"], *stage);
        let root = PathBuf::from(evidence["root"].as_str().unwrap());
        assert!(
            root.starts_with(
                fixture
                    .session
                    .generations_root()
                    .parent()
                    .unwrap()
                    .parent()
                    .unwrap()
            )
        );
        worker.0.kill().unwrap();
        assert_eq!(worker.0.wait().unwrap().signal(), Some(libc::SIGKILL));
        if *stage == "payload-entry-removed" {
            assert!(!root.join("first-removable").exists());
            assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
        }
        let stale = root.parent().unwrap().parent().unwrap();
        assert!(stale.exists());
        for (attempt, removed) in [("first", 1), ("again", 0)] {
            let output = fixture.cache.join(format!("recovered-{attempt}.json"));
            let mut replacement = OwnedChild::spawn(&fixture.cache, &output, stage, "recover");
            let report = replacement.ready(&output, true);
            assert_eq!(report["removed_sessions"], removed, "{stage}: {report}");
            assert_eq!(report["active_sessions"], 1, "{stage}: {report}");
            assert_eq!(report["invalid_sessions"], 0, "{stage}: {report}");
            assert_eq!(report["pending"], 0);
            assert_eq!(
                report["removed_generations"], 0,
                "volatile counts leaked across restart"
            );
            assert!(!stale.exists());
            assert_eq!(
                fs::read(active.generation_root.join("packages/payload")).unwrap(),
                b"keep"
            );
        }
    }
}

#[test]
fn restart_keeps_interrupted_cleanup_when_session_identity_is_ambiguous() {
    let fixture = Fixture::new();
    let active = fixture.prepared().commit();
    let ready = fixture.cache.join("ambiguous-worker.json");
    let stage = "payload-entry-removed";
    let mut worker = OwnedChild::spawn(&fixture.cache, &ready, stage, "worker");
    let evidence = worker.ready(&ready, false);
    let root = PathBuf::from(evidence["root"].as_str().unwrap());
    worker.0.kill().unwrap();
    worker.0.wait().unwrap();
    let stale = root.parent().unwrap().parent().unwrap();
    let marker = stale.join("kyuubiki-agent-session.json");
    let original = fs::read(&marker).unwrap();
    fs::write(&marker, b"ambiguous session identity").unwrap();
    let output = fixture.cache.join("blocked-recovery.json");
    let mut replacement = OwnedChild::spawn(&fixture.cache, &output, stage, "recover");
    let report = replacement.ready(&output, true);
    assert_eq!(report["removed_sessions"], 0, "{report}");
    assert_eq!(report["invalid_sessions"], 1, "{report}");
    assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
    assert_eq!(fs::read(&marker).unwrap(), b"ambiguous session identity");
    fs::write(marker, original).unwrap();
    let output = fixture.cache.join("repaired-recovery.json");
    let mut replacement = OwnedChild::spawn(&fixture.cache, &output, stage, "recover");
    let report = replacement.ready(&output, true);
    assert_eq!(report["removed_sessions"], 1, "{report}");
    assert_eq!(report["invalid_sessions"], 0, "{report}");
    assert!(!stale.exists());
    assert_eq!(
        fs::read(active.generation_root.join("packages/payload")).unwrap(),
        b"keep"
    );
}
