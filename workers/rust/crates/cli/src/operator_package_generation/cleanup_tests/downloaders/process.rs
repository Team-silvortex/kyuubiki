use super::*;
use std::os::unix::process::ExitStatusExt;
use std::process::{Child, Command, Stdio};

const CHILD: &str = "operator_package_generation::cleanup_tests::downloaders::process::generation_download_lease_child";

struct OwnedChild(Child);
impl Drop for OwnedChild {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[test]
#[ignore = "owned subprocess entrypoint, driven by generation downloader lease regression"]
fn generation_download_lease_child() {
    let Some(root) = std::env::var_os("KYUUBIKI_GENERATION_LEASE_TEST_ROOT") else {
        return;
    };
    let _lease = acquire_download_session_lease(&PathBuf::from(root)).unwrap();
    let ready = std::env::var_os("KYUUBIKI_GENERATION_LEASE_TEST_READY").unwrap();
    fs::write(ready, b"leased").unwrap();
    loop {
        std::thread::park_timeout(Duration::from_secs(60));
    }
}

#[test]
fn killed_downloader_releases_generation_for_background_retry_without_session_restart() {
    let fixture = Fixture::new("download-process");
    let healthy = fixture.prepared().commit();
    let prepared = fixture.prepared();
    let root = prepared.store_root().to_path_buf();
    let ready = fixture.root.join("download-ready");
    let mut child = OwnedChild(
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", CHILD, "--ignored", "--nocapture"])
            .env("KYUUBIKI_GENERATION_LEASE_TEST_ROOT", &root)
            .env("KYUUBIKI_GENERATION_LEASE_TEST_READY", &ready)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    );
    let deadline = Instant::now() + Duration::from_secs(10);
    while !ready.exists() {
        assert!(
            child.0.try_wait().unwrap().is_none(),
            "lease child exited early"
        );
        assert!(
            Instant::now() < deadline,
            "lease child did not become ready"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
    assert!(remove_owned_operator_package_generation(&prepared.owned).is_err());
    drop(prepared);
    fixture.session.retry_abandoned_generations();
    assert_eq!(fixture.session.abandoned_generations.counts(), (1, 0));
    assert_eq!(
        fs::read(root.join("packages/locked/remaining")).unwrap(),
        b"keep"
    );
    assert!(!cleanup::record_path(&root).unwrap().exists());
    child.0.kill().unwrap();
    assert_eq!(child.0.wait().unwrap().signal(), Some(libc::SIGKILL));
    let deadline = Instant::now() + Duration::from_secs(10);
    while fixture.session.abandoned_generations.counts() != (0, 1) {
        assert!(
            Instant::now() < deadline,
            "background retry did not reclaim released generation"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(!root.exists());
    assert!(!cleanup::record_path(&root).unwrap().exists());
    assert!(fixture.session.generations_root().is_dir());
    assert_eq!(
        fs::read(healthy.generation_root.join("packages/locked/remaining")).unwrap(),
        b"keep"
    );
    fixture.session.retry_abandoned_generations();
    assert_eq!(fixture.session.abandoned_generations.counts(), (0, 1));
    assert_eq!(
        fixture.session.janitor_report().removed_stale_session_count,
        0
    );
}
