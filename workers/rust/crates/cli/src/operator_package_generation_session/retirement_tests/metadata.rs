use super::*;

#[test]
fn recorded_retirement_checks_remaining_lease_identity_before_resuming() {
    for stage in ["record-published", "payload-removed"] {
        for corrupt in [b"".as_slice(), b"session_id=session-foreign\n"] {
            let fixture = Fixture::new("lease-identity");
            let root = fixture.stale();
            let failure = Failure::at(stage, &root);
            let catalog = CatalogLease::acquire(&fixture.cache).unwrap();
            assert!(try_reap_session(&root, &fixture.cache, &catalog).is_err());
            drop(catalog);
            drop(failure);
            let lease = root.join(SESSION_LEASE_FILE);
            let original = fs::read(&lease).unwrap();
            let record = fixture.record(&root);
            let recorded = fs::read(&record).unwrap();
            fs::write(&lease, corrupt).unwrap();
            let peer = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
            assert_eq!(
                peer.janitor_report().removed_stale_session_count,
                0,
                "{stage}"
            );
            assert_eq!(
                peer.janitor_report().retained_invalid_session_count,
                1,
                "{stage}"
            );
            assert_eq!(fs::read(&lease).unwrap(), corrupt);
            assert_eq!(fs::read(&record).unwrap(), recorded);
            if stage == "record-published" {
                assert_eq!(
                    fs::read(root.join("generations/payload/remaining")).unwrap(),
                    b"recover me"
                );
            }
            fs::write(lease, original).unwrap();
            peer.refresh_stale_sessions().unwrap();
            assert!(!root.exists());
            assert!(!record.exists());
            assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
            peer.refresh_stale_sessions().unwrap();
            assert_eq!(peer.janitor_report().removed_stale_session_count, 1);
        }
    }
}
