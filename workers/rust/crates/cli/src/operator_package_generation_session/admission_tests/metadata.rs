use super::*;
use crate::operator_package_generation::{
    prepare_operator_package_generation, remove_owned_operator_package_generation,
};

fn malformed_leases(id: &str) -> Vec<(&'static str, Vec<u8>)> {
    vec![
        ("empty", vec![]),
        ("truncated", format!("session_id={id}").into_bytes()),
        ("foreign", b"session_id=session-foreign\n".to_vec()),
        ("trailing", format!("session_id={id}\nextra\n").into_bytes()),
        ("oversized", vec![b'x'; MAX_MARKER_BYTES as usize + 1]),
    ]
}

#[cfg(unix)]
#[test]
fn downloader_and_recovery_reject_lease_symlinks_to_matching_bytes() {
    let fixture = Fixture::new();
    let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    let root = owner.session_root.clone();
    let generation = download_generation_fixture(&owner);
    fs::write(generation.join("payload"), b"keep").unwrap();
    let lease = root.join(SESSION_LEASE_FILE);
    let saved = fixture.root.join("original-lease");
    let original = fs::read(&lease).unwrap();
    fs::rename(&lease, &saved).unwrap();
    std::os::unix::fs::symlink(&saved, &lease).unwrap();
    assert!(acquire_download_session_lease(&generation).is_err());
    drop(owner);
    let peer = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    assert_eq!(peer.janitor_report().removed_stale_session_count, 0);
    assert_eq!(peer.janitor_report().retained_invalid_session_count, 1);
    assert_eq!(fs::read(&saved).unwrap(), original);
    assert_eq!(fs::read(generation.join("payload")).unwrap(), b"keep");
    fs::remove_file(&lease).unwrap();
    fs::rename(saved, lease).unwrap();
    peer.refresh_stale_sessions().unwrap();
    assert!(!root.exists());
    assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
}

#[test]
fn downloader_rejects_zero_owner_identity_like_retirement() {
    let fixture = Fixture::new();
    let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    let root = owner.session_root.clone();
    let generation = download_generation_fixture(&owner);
    fs::write(generation.join("payload"), b"keep").unwrap();
    let marker = root.join(SESSION_MARKER_FILE);
    let original = fs::read(&marker).unwrap();
    let mut invalid = owner.marker.clone();
    invalid.owner_pid = 0;
    fs::write(&marker, serde_json::to_vec(&invalid).unwrap()).unwrap();
    assert!(acquire_download_session_lease(&generation).is_err());
    drop(owner);
    let peer = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    assert_eq!(peer.janitor_report().retained_invalid_session_count, 1);
    assert_eq!(peer.janitor_report().removed_stale_session_count, 0);
    assert_eq!(fs::read(generation.join("payload")).unwrap(), b"keep");
    fs::write(marker, original).unwrap();
    peer.refresh_stale_sessions().unwrap();
    assert!(!root.exists());
    assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
}

#[test]
fn downloader_rejects_malformed_lease_without_revoking_existing_holder() {
    let fixture = Fixture::new();
    let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    let generation = download_generation_fixture(&owner);
    let path = owner.session_root.join(SESSION_LEASE_FILE);
    let original = fs::read(&path).unwrap();
    let holder = acquire_download_session_lease(&generation).unwrap();
    for (scenario, bytes) in malformed_leases(owner.session_id()) {
        fs::write(&path, &bytes).unwrap();
        assert!(
            acquire_download_session_lease(&generation).is_err(),
            "{scenario}"
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        let probe = OpenOptions::new()
            .read(true)
            .write(true)
            .open(&path)
            .unwrap();
        assert!(is_lock_contention(&probe.try_lock_exclusive().unwrap_err()));
    }
    fs::write(path, original).unwrap();
    let lease = acquire_download_session_lease(&generation).unwrap();
    drop(lease);
    drop(holder);
}

#[test]
fn generation_operations_reject_malformed_session_lease_until_repaired() {
    let fixture = Fixture::new();
    let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    let prepared = prepare_operator_package_generation(
        owner.clone(),
        &fixture.cache.join("packages"),
        "operator.next",
    )
    .unwrap();
    let root = prepared.store_root().to_path_buf();
    fs::write(prepared.packages_root().join("payload"), b"keep").unwrap();
    let generation = prepared.commit();
    let path = owner.session_root.join(SESSION_LEASE_FILE);
    let original = fs::read(&path).unwrap();
    for (scenario, bytes) in malformed_leases(owner.session_id()) {
        fs::write(&path, bytes).unwrap();
        assert!(owner.refresh_stale_sessions().is_err(), "{scenario}");
        assert!(
            remove_owned_operator_package_generation(&generation).is_err(),
            "{scenario}"
        );
        assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
    }
    fs::write(path, original).unwrap();
    owner.refresh_stale_sessions().unwrap();
    remove_owned_operator_package_generation(&generation).unwrap();
    assert!(!root.exists());
}

#[test]
fn abandoned_cleanup_retries_after_session_lease_repair_without_new_request() {
    use std::time::{Duration, Instant};
    let fixture = Fixture::new();
    let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
    let prepared = prepare_operator_package_generation(
        owner.clone(),
        &fixture.cache.join("packages"),
        "operator.next",
    )
    .unwrap();
    let root = prepared.store_root().to_path_buf();
    fs::write(prepared.packages_root().join("payload"), b"keep").unwrap();
    let lease = owner.session_root.join(SESSION_LEASE_FILE);
    let original = fs::read(&lease).unwrap();
    fs::write(&lease, b"session_id=session-foreign\n").unwrap();
    drop(prepared);
    owner.retry_abandoned_generations();
    assert_eq!(owner.abandoned_generations.counts(), (1, 0));
    assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
    fs::write(lease, original).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while owner.abandoned_generations.counts() != (0, 1) {
        assert!(
            Instant::now() < deadline,
            "worker did not recover after lease repair"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(!root.exists());
}

#[test]
fn stale_session_recovery_retains_malformed_lease_until_original_is_restored() {
    for scenario in ["empty", "truncated", "foreign", "trailing", "oversized"] {
        let fixture = Fixture::new();
        let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        let root = owner.session_root.clone();
        fs::write(owner.generations_root.join("payload"), b"keep").unwrap();
        let path = root.join(SESSION_LEASE_FILE);
        let original = fs::read(&path).unwrap();
        let (_, bytes) = malformed_leases(owner.session_id())
            .into_iter()
            .find(|(name, _)| *name == scenario)
            .unwrap();
        fs::write(&path, &bytes).unwrap();
        drop(owner);
        let peer = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        assert_eq!(
            peer.janitor_report().removed_stale_session_count,
            0,
            "{scenario}"
        );
        assert_eq!(
            peer.janitor_report().retained_invalid_session_count,
            1,
            "{scenario}"
        );
        assert_eq!(fs::read(&path).unwrap(), bytes);
        assert_eq!(fs::read(root.join("generations/payload")).unwrap(), b"keep");
        fs::write(path, original).unwrap();
        peer.refresh_stale_sessions().unwrap();
        assert!(!root.exists());
        assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
        peer.refresh_stale_sessions().unwrap();
        assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
    }
}
