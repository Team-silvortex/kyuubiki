//! Guard semantics only. Synthetic bytes are not SQLite or operational evidence.
use super::{Platform, fixture_root, fs, seal_runtime_payload, write_payload};
use crate::runtime_payload::{
    RuntimeActivationRecord, active_runtime_activation_in, data::review_in, install::install_in,
    install_runtime_payload_into, rollback_runtime_payload_in,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::PathBuf;

const OS: Platform = Platform::Macos;
const READER: &str = "services/orchestrator/sqlite-reader-plan.json";

struct Trial {
    root: PathBuf,
    source: PathBuf,
    store: PathBuf,
    db: PathBuf,
    proof: PathBuf,
}

impl Trial {
    fn new(name: &str) -> Self {
        let root = fixture_root(name);
        let source = root.join("candidate");
        let old = root.join("old");
        let store = root.join("store");
        let proof = root.join("verified.json");
        let db = store.join("state/2/data/kyuubiki.sqlite3");
        write_payload(&old, "1");
        install_runtime_payload_into(&old, &store, OS).unwrap();
        write_payload(&source, "2");
        let plan = json!({
            "schema_version":"kyuubiki.database-migration-plan/v1",
            "backend":"sqlite","data_version":5,"target_data_version":5,"minimum_reader_version":5,
            "migration_id":"test-reader","migration_sha256":"a".repeat(64),
            "status":"current","managed_table_count":19,"pending_columns":[],
            "destructive_changes_allowed":false,"activation":"explicit_service_switch"
        });
        fs::write(source.join(READER), plan.to_string()).unwrap();
        seal_runtime_payload(&source, "2", OS).unwrap();
        fs::create_dir_all(db.parent().unwrap()).unwrap();
        let sample = b"sample database bytes";
        fs::write(&db, sample).unwrap();
        fs::write(
            &proof,
            json!({
                "schema_version":"kyuubiki.database-verification/v1","status":"verified",
                "output_sha256":format!("{:x}",Sha256::digest(sample)),"database":plan
            })
            .to_string(),
        )
        .unwrap();
        Self {
            root,
            source,
            store,
            db,
            proof,
        }
    }

    fn plan(&self) -> Result<String, String> {
        review_in(&self.source, &self.store, OS, &self.proof).map(|p| p.candidate_sha256)
    }

    fn approve(&self, digest: &str) -> Result<RuntimeActivationRecord, String> {
        install_in(&self.source, &self.store, OS, Some((&self.proof, digest)))
    }

    fn active(&self) -> RuntimeActivationRecord {
        active_runtime_activation_in(&self.store, OS).unwrap()
    }
}

impl Drop for Trial {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).unwrap();
    }
}

#[test]
fn review_does_not_switch_or_copy_and_approval_preserves_rollback() {
    let t = Trial::new("sqlite");
    let baseline = t.active();
    let review = t.plan().unwrap();
    assert!(
        install_runtime_payload_into(&t.source, &t.store, OS)
            .unwrap_err()
            .contains("plan-runtime-data")
    );
    assert_eq!(t.active(), baseline);
    assert!(!t.store.join("versions/2").exists());
    assert_eq!(review, t.plan().unwrap());
    let updated = t.approve(&review).unwrap();
    assert_eq!(updated.generation, 2);
    assert_eq!(updated.previous_version.as_deref(), Some("1"));
    assert!(t.approve(&review).is_err());
    assert_eq!(t.active(), updated);
    assert_eq!(
        install_runtime_payload_into(&t.source, &t.store, OS)
            .unwrap()
            .generation,
        3
    );
    let old = rollback_runtime_payload_in(&t.store, OS).unwrap();
    assert_eq!(old.version, "1");
    assert!(t.approve(&review).unwrap_err().contains("review changed"));
    assert_eq!(t.active(), old);
    assert_eq!(fs::read(&t.db).unwrap(), b"sample database bytes");
}

#[test]
fn reviewed_generation_does_not_authorize_changed_payload_data_or_verification() {
    for kind in ["payload", "data", "proof", "generation", "missing"] {
        let t = Trial::new(kind);
        let review = t.plan().unwrap();
        match kind {
            "payload" => {
                fs::write(t.source.join("bin/kyuubiki-cli"), "another build").unwrap();
                seal_runtime_payload(&t.source, "2", OS).unwrap();
            }
            "data" => fs::write(&t.db, b"sample database byteS").unwrap(),
            "proof" => {
                let proof = fs::read_to_string(&t.proof).unwrap();
                fs::write(&t.proof, proof + "\n").unwrap();
            }
            "generation" => {
                install_runtime_payload_into(&t.root.join("old"), &t.store, OS).unwrap();
            }
            "missing" => fs::remove_file(&t.db).unwrap(),
            _ => unreachable!(),
        }
        let active = t.active();
        assert!(t.approve(&review).is_err(), "{kind}");
        assert_eq!(t.active(), active, "{kind}");
        assert!(!t.store.join("versions/2").exists(), "{kind}");
        assert_eq!(
            fs::read_dir(t.store.join("staging")).unwrap().count(),
            0,
            "{kind}"
        );
    }
}

#[test]
fn sealed_reader_and_current_verified_database_must_agree() {
    let t = Trial::new("plan");
    let original: Value = serde_json::from_slice(&fs::read(&t.proof).unwrap()).unwrap();
    let digest = t.plan().unwrap();
    for (field, replacement) in [
        ("/status", json!("partial")),
        ("/database/target_data_version", json!(4)),
        ("/database/status", json!("upgrade_required")),
        ("/database/migration_sha256", json!("b".repeat(64))),
        ("/database/backend", json!("postgres")),
        ("/database/destructive_changes_allowed", json!(true)),
        ("/database/pending_columns", json!(["future"])),
    ] {
        let mut changed = original.clone();
        *changed.pointer_mut(field).unwrap() = replacement;
        fs::write(&t.proof, changed.to_string()).unwrap();
        assert!(t.plan().is_err(), "{field}");
        assert!(t.approve(&digest).is_err(), "{field}");
    }
    fs::write(&t.proof, original.to_string()).unwrap();
    let declaration = t.source.join(READER);
    fs::remove_file(&declaration).unwrap();
    seal_runtime_payload(&t.source, "2", OS).unwrap();
    fs::write(&declaration, original["database"].to_string()).unwrap();
    assert!(t.plan().unwrap_err().contains("does not declare"));
    assert_eq!(t.active().generation, 1);
}

#[test]
fn stopped_writers_and_standalone_candidates_are_required_even_without_a_main_file() {
    let t = Trial::new("sidecars");
    let digest = t.plan().unwrap();
    for suffix in ["sqlite3-wal", "sqlite3-journal", "sqlite3-shm"] {
        let file = t.db.with_extension(suffix);
        fs::write(&file, "sidecar").unwrap();
        assert!(t.plan().is_err());
        assert!(t.approve(&digest).is_err());
        fs::remove_file(&file).unwrap();
    }
    fs::remove_file(&t.db).unwrap();
    fs::write(t.db.with_extension("sqlite3-wal"), "").unwrap();
    assert!(install_runtime_payload_into(&t.source, &t.store, OS).is_err());
    assert_eq!(t.active().generation, 1);
}

#[cfg(unix)]
#[test]
fn linked_candidate_files_and_state_dirs_do_not_authorize_an_activation() {
    use std::os::unix::fs::symlink;
    let t = Trial::new("links");
    let digest = t.plan().unwrap();
    for path in [
        t.proof.clone(),
        t.db.clone(),
        t.store.join("state/2/data"),
        t.store.join("state"),
    ] {
        let elsewhere = t.root.join("moved");
        fs::rename(&path, &elsewhere).unwrap();
        symlink(&elsewhere, &path).unwrap();
        assert!(t.plan().is_err());
        assert!(t.approve(&digest).is_err());
        assert_eq!(t.active().generation, 1);
        fs::remove_file(&path).unwrap();
        fs::rename(&elsewhere, &path).unwrap();
    }
}
