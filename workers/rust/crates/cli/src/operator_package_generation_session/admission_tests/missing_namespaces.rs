use super::*;
use crate::operator_package_generation::{
    prepare_operator_package_generation, remove_owned_operator_package_generation,
};

struct MissingNamespace {
    path: PathBuf,
    saved: PathBuf,
}

impl MissingNamespace {
    fn hide(fixture: &Fixture, name: &str) -> Self {
        let path = fixture.cache.join(CACHE_GENERATIONS_DIRECTORY).join(name);
        let saved = fixture.root.join(format!("saved-{name}"));
        fs::rename(&path, &saved).unwrap();
        Self { path, saved }
    }
}

impl Drop for MissingNamespace {
    fn drop(&mut self) {
        // Only remove an empty replacement created by a faulty implementation.
        let _ = fs::remove_dir(&self.path);
        let _ = fs::rename(&self.saved, &self.path);
    }
}

#[test]
fn missing_lifecycle_namespaces_block_live_admission_and_generation_cleanup() {
    for name in [initialization::DIRECTORY, retirement::DIRECTORY] {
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
        let existing_download = acquire_download_session_lease(&root).unwrap();
        let missing = MissingNamespace::hide(&fixture, name);
        assert!(acquire_download_session_lease(&root).is_err(), "{name}");
        assert!(remove_owned_operator_package_generation(&generation).is_err());
        assert!(owner.refresh_stale_sessions().is_err());
        assert!(
            prepare_operator_package_generation(
                owner.clone(),
                &fixture.cache.join("packages"),
                "operator.next",
            )
            .is_err()
        );
        assert!(OperatorPackageGenerationSession::open(&fixture.cache).is_err());
        assert!(
            !missing.path.exists(),
            "missing namespace was silently recreated"
        );
        assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
        assert_eq!(fs::read_dir(owner.generations_root()).unwrap().count(), 1);
        drop(missing);
        let lease = acquire_download_session_lease(&root).unwrap();
        drop(lease);
        drop(existing_download);
        remove_owned_operator_package_generation(&generation).unwrap();
        assert!(!root.exists());
    }
}

#[test]
fn missing_lifecycle_namespaces_preserve_background_retry_until_restored() {
    use std::time::{Duration, Instant};
    for name in [initialization::DIRECTORY, retirement::DIRECTORY] {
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
        let missing = MissingNamespace::hide(&fixture, name);
        drop(prepared);
        owner.retry_abandoned_generations();
        assert_eq!(owner.abandoned_generations.counts(), (1, 0));
        assert_eq!(fs::read(root.join("packages/payload")).unwrap(), b"keep");
        assert!(!missing.path.exists());
        drop(missing);
        // Do not submit work or explicitly retry after repair: the weak worker must recover.
        let deadline = Instant::now() + Duration::from_secs(10);
        while owner.abandoned_generations.counts() != (0, 1) {
            assert!(
                Instant::now() < deadline,
                "cleanup did not resume after {name} repair"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!root.exists());
    }
}

#[test]
fn missing_lifecycle_namespaces_retain_empty_owner_on_close() {
    for name in [initialization::DIRECTORY, retirement::DIRECTORY] {
        let fixture = Fixture::new();
        let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        let root = owner.session_root.clone();
        let missing = MissingNamespace::hide(&fixture, name);
        drop(owner);
        assert!(root.join(SESSION_MARKER_FILE).is_file(), "{name}");
        assert!(!missing.path.exists());
        drop(missing);
        let replacement = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        assert_eq!(replacement.janitor_report().removed_stale_session_count, 1);
        assert!(!root.exists());
    }
}

#[test]
fn missing_lifecycle_namespaces_cannot_hide_stale_session_barriers() {
    for (name, kind) in [
        (initialization::DIRECTORY, "initialization"),
        (initialization::DIRECTORY, "staging"),
        (retirement::DIRECTORY, "retirement"),
    ] {
        let fixture = Fixture::new();
        let owner = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        let root = owner.session_root.clone();
        fs::write(owner.generations_root.join("payload"), b"keep").unwrap();
        let record = fixture.block(&owner, kind);
        let missing = MissingNamespace::hide(&fixture, name);
        drop(owner);
        assert!(
            OperatorPackageGenerationSession::open(&fixture.cache).is_err(),
            "{kind}"
        );
        assert!(!missing.path.exists());
        assert_eq!(fs::read(root.join("generations/payload")).unwrap(), b"keep");
        assert_eq!(
            fs::read(missing.saved.join(record.file_name().unwrap())).unwrap(),
            b"unresolved record"
        );
        drop(missing);
        let replacement = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        assert_eq!(replacement.janitor_report().removed_stale_session_count, 0);
        assert_eq!(
            replacement.janitor_report().retained_invalid_session_count,
            1
        );
        fs::remove_file(record).unwrap();
        replacement.refresh_stale_sessions().unwrap();
        assert!(!root.exists());
        assert_eq!(replacement.janitor_report().removed_stale_session_count, 1);
        replacement.refresh_stale_sessions().unwrap();
        assert_eq!(replacement.janitor_report().removed_stale_session_count, 1);
    }
}

#[test]
fn lifecycle_namespace_bootstrap_accepts_only_empty_layouts() {
    for existing in [
        None,
        Some(initialization::DIRECTORY),
        Some(retirement::DIRECTORY),
    ] {
        let fixture = Fixture::new();
        let catalog = fixture.cache.join(CACHE_GENERATIONS_DIRECTORY);
        fs::create_dir_all(catalog.join(SESSIONS_DIRECTORY)).unwrap();
        if let Some(name) = existing {
            fs::create_dir(catalog.join(name)).unwrap();
        }
        let session = OperatorPackageGenerationSession::open(&fixture.cache).unwrap();
        assert!(catalog.join(initialization::DIRECTORY).is_dir());
        assert!(catalog.join(retirement::DIRECTORY).is_dir());
        assert_eq!(session.janitor_report(), GenerationJanitorReport::default());
    }
}

#[test]
fn incomplete_namespace_bootstrap_preserves_ambiguous_catalog_entries() {
    for (present, missing) in [
        (initialization::DIRECTORY, retirement::DIRECTORY),
        (retirement::DIRECTORY, initialization::DIRECTORY),
        ("saved-records", initialization::DIRECTORY),
        (SESSIONS_DIRECTORY, initialization::DIRECTORY),
    ] {
        let fixture = Fixture::new();
        let catalog = fixture.cache.join(CACHE_GENERATIONS_DIRECTORY);
        fs::create_dir_all(catalog.join(present)).unwrap();
        let payload = catalog.join(present).join("keep");
        fs::write(&payload, b"unresolved").unwrap();
        assert!(
            OperatorPackageGenerationSession::open(&fixture.cache).is_err(),
            "{present}"
        );
        assert!(!catalog.join(missing).exists());
        assert_eq!(fs::read(payload).unwrap(), b"unresolved");
    }
}
