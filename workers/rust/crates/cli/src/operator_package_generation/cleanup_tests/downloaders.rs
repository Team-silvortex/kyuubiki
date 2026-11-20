use super::*;
use crate::operator_package_generation_session::acquire_download_session_lease;
use std::time::{Duration, Instant};

#[cfg(unix)]
mod process;

#[test]
fn generation_cleanup_preserves_downloaders_without_blocking_healthy_siblings() {
    let fixture = Fixture::new("download-lease");
    let generation = fixture.prepared().commit();
    let first = acquire_download_session_lease(&generation.generation_root).unwrap();
    let second = acquire_download_session_lease(&generation.generation_root).unwrap();
    assert!(remove_owned_operator_package_generation(&generation).is_err());
    assert_eq!(
        fs::read(generation.generation_root.join("packages/locked/remaining")).unwrap(),
        b"keep"
    );
    assert!(
        !record(&generation).exists(),
        "busy generation was marked retiring"
    );
    let healthy = fixture.prepared().commit();
    remove_owned_operator_package_generation(&healthy).unwrap();
    assert!(!healthy.generation_root.exists());
    drop(first);
    assert!(remove_owned_operator_package_generation(&generation).is_err());
    drop(second);
    remove_owned_operator_package_generation(&generation).unwrap();
    assert!(!generation.generation_root.exists());
}

#[test]
fn abandoned_generation_waits_for_downloader_then_background_reclaims_it() {
    let fixture = Fixture::new("abandoned-download");
    let prepared = fixture.prepared();
    let root = prepared.store_root().to_path_buf();
    let downloader = acquire_download_session_lease(&root).unwrap();
    drop(prepared);
    fixture.session.retry_abandoned_generations();
    assert_eq!(fixture.session.abandoned_generations.counts(), (1, 0));
    assert_eq!(
        fs::read(root.join("packages/locked/remaining")).unwrap(),
        b"keep"
    );
    drop(downloader);
    let deadline = Instant::now() + Duration::from_secs(10);
    while fixture.session.abandoned_generations.counts() != (0, 1) {
        assert!(
            Instant::now() < deadline,
            "cleanup did not resume after downloader release"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(!root.exists());
}

#[test]
fn downloader_requires_matching_bounded_generation_identity() {
    let fixture = Fixture::new("download-identity");
    let generation = fixture.prepared().commit();
    let root = &generation.generation_root;
    let path = root.join(GENERATION_MARKER_FILE);
    let original = fs::read(&path).unwrap();
    let mut cases = vec![
        ("empty", vec![]),
        ("truncated", b"{\"schema_version\":".to_vec()),
        ("oversized", vec![b'x'; MAX_MARKER_BYTES as usize + 1]),
    ];
    for field in ["schema_version", "session_id", "generation_id"] {
        let mut marker = serde_json::to_value(&generation.marker).unwrap();
        marker[field] = "foreign".into();
        cases.push((field, serde_json::to_vec(&marker).unwrap()));
    }
    for (scenario, bytes) in cases {
        fs::write(&path, &bytes).unwrap();
        assert!(acquire_download_session_lease(root).is_err(), "{scenario}");
        assert_eq!(fs::read(&path).unwrap(), bytes, "{scenario}");
        assert_eq!(
            fs::read(root.join("packages/locked/remaining")).unwrap(),
            b"keep"
        );
    }
    fs::remove_file(&path).unwrap();
    assert!(acquire_download_session_lease(root).is_err());
    assert!(!path.exists(), "admission recreated missing identity");
    fs::create_dir(&path).unwrap();
    assert!(acquire_download_session_lease(root).is_err());
    fs::remove_dir(&path).unwrap();
    fs::write(&path, original).unwrap();
    drop(acquire_download_session_lease(root).unwrap());
    remove_owned_operator_package_generation(&generation).unwrap();
}

#[test]
fn generation_exclusive_lease_rejects_downloader_without_leaking_session_lock() {
    let fixture = Fixture::new("download-exclusive");
    let owner = OperatorPackageGenerationSession::open(&fixture.root).unwrap();
    let generation = prepare_fixture(&fixture.root, owner.clone()).commit();
    let path = generation.generation_root.join(GENERATION_MARKER_FILE);
    let exclusive = lease::exclusive(&path, &generation.marker).unwrap();
    assert!(acquire_download_session_lease(&generation.generation_root).is_err());
    drop(exclusive);
    drop(acquire_download_session_lease(&generation.generation_root).unwrap());
    let session_root = owner.generations_root().parent().unwrap().to_path_buf();
    drop(generation);
    drop(owner);
    fixture.session.refresh_stale_sessions().unwrap();
    assert!(
        !session_root.exists(),
        "failed admission leaked a session lease"
    );
    assert_eq!(
        fixture.session.janitor_report().removed_stale_session_count,
        1
    );
}
