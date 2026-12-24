//! A sealed reader declaration is data, not permission to run the incoming release.
//! SQLite interpretation stays in Orchestra. Review a trusted, separately produced
//! verification from that reader with all writers stopped.
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::Path;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{
    PAYLOAD_MANIFEST, RuntimeActivationRecord, RuntimePayloadManifest, latest_activation,
    runtime_store_root, sha256_file, validate_version, verify_payload,
};
use crate::Platform;

const READER: &str = "services/orchestrator/sqlite-reader-plan.json";
const MAX_JSON: u64 = 1024 * 1024;
const MAX_DB: u64 = 16 * 1024 * 1024 * 1024;

#[derive(Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Reader {
    schema_version: String,
    backend: String,
    status: String,
    data_version: u64,
    target_data_version: u64,
    minimum_reader_version: u64,
    migration_id: String,
    migration_sha256: String,
    managed_table_count: u64,
    pending_columns: Vec<String>,
    destructive_changes_allowed: bool,
    activation: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Verification {
    schema_version: String,
    status: String,
    output_sha256: String,
    database: Reader,
}

#[derive(Serialize)]
struct ReviewBody {
    schema_version: &'static str,
    platform: String,
    version: String,
    previous_version: Option<String>,
    previous_generation: u64,
    payload_sha256: String,
    verification_sha256: String,
    database_sha256: String,
    database_bytes: u64,
    data_version: u64,
    migration_id: String,
    migration_sha256: String,
}

#[derive(Serialize)]
pub struct RuntimeDataReview {
    #[serde(flatten)]
    body: ReviewBody,
    pub candidate_sha256: String,
}

pub(super) struct Approval<'a> {
    pub verification: &'a Path,
    pub expected: &'a str,
}

pub fn plan_runtime_data(source: &Path, verification: &Path) -> Result<RuntimeDataReview, String> {
    review_in(
        source,
        &runtime_store_root()?,
        Platform::current(),
        verification,
    )
}

pub(crate) fn review_in(
    source: &Path,
    store: &Path,
    platform: Platform,
    verification: &Path,
) -> Result<RuntimeDataReview, String> {
    let manifest = verify_payload(source, Some(platform))?;
    review(
        source,
        store,
        &manifest,
        latest_activation(store)?.as_ref(),
        verification,
    )
}

fn metadata(path: &Path) -> Result<Option<fs::Metadata>, String> {
    match path.symlink_metadata() {
        Ok(meta) if meta.file_type().is_symlink() => {
            Err("runtime data must not use a symlink".into())
        }
        Ok(meta) => Ok(Some(meta)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("cannot inspect managed runtime data: {e}")),
    }
}

fn database_size(store: &Path, version: &str) -> Result<Option<u64>, String> {
    validate_version(version)?;
    let mut dir = store.to_path_buf();
    for component in ["", "state", version, "data"] {
        if !component.is_empty() {
            dir.push(component);
        }
        match metadata(&dir)? {
            None => return Ok(None),
            Some(meta) if meta.is_dir() => (),
            _ => return Err("invalid managed runtime data directory".into()),
        }
    }
    for suffix in ["-wal", "-journal", "-shm"] {
        if metadata(&dir.join(format!("kyuubiki.sqlite3{suffix}")))?.is_some() {
            return Err("managed SQLite candidate has sidecars; stop writers and use a verified standalone snapshot".into());
        }
    }
    match metadata(&dir.join("kyuubiki.sqlite3"))? {
        None => Ok(None),
        Some(meta) if meta.is_file() && (1..=MAX_DB).contains(&meta.len()) => Ok(Some(meta.len())),
        _ => Err("managed SQLite candidate must be a nonempty regular file up to 16 GiB".into()),
    }
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<(T, String), String> {
    if !metadata(path)?.is_some_and(|m| m.is_file() && (1..=MAX_JSON).contains(&m.len())) {
        return Err("expected a runtime data JSON document of at most 1 MiB".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .and_then(|f| f.take(MAX_JSON + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("cannot read runtime data document: {e}"))?;
    if bytes.len() as u64 > MAX_JSON {
        return Err("oversize runtime data document".into());
    }
    let value =
        serde_json::from_slice(&bytes).map_err(|_| "invalid runtime data document".to_string())?;
    Ok((value, format!("{:x}", Sha256::digest(&bytes))))
}

fn review(
    root: &Path,
    store: &Path,
    manifest: &RuntimePayloadManifest,
    active: Option<&RuntimeActivationRecord>,
    verification: &Path,
) -> Result<RuntimeDataReview, String> {
    let version = &manifest.version;
    if active.is_some_and(|r| r.version == *version) {
        return Err("cannot switch data on the currently active runtime".into());
    }
    let size = database_size(store, version)?.ok_or("no managed SQLite candidate at target")?;
    let declaration = manifest
        .files
        .iter()
        .find(|f| f.path == READER)
        .ok_or("sealed runtime does not declare a SQLite reader")?;
    let (reader, digest) = read_json::<Reader>(&root.join(READER))?;
    let (verified, verification_sha256) = read_json::<Verification>(verification)?;
    if digest != declaration.sha256
        || verified.schema_version != "kyuubiki.database-verification/v1"
        || verified.status != "verified"
        || reader != verified.database
        || reader.schema_version != "kyuubiki.database-migration-plan/v1"
        || reader.backend != "sqlite"
        || reader.status != "current"
        || reader.data_version == 0
        || reader.minimum_reader_version != reader.data_version
        || reader.target_data_version != reader.data_version
        || reader.migration_id.is_empty()
        || reader.migration_sha256.len() != 64
        || !reader
            .migration_sha256
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        || reader.managed_table_count == 0
        || !reader.pending_columns.is_empty()
        || reader.destructive_changes_allowed
        || reader.activation != "explicit_service_switch"
    {
        return Err("SQLite verification is incompatible with the sealed runtime reader".into());
    }
    let path = store
        .join("state")
        .join(version)
        .join("data/kyuubiki.sqlite3");
    let database_sha256 = sha256_file(&path)?;
    if database_sha256 != verified.output_sha256 || database_size(store, version)? != Some(size) {
        return Err("SQLite candidate differs from the verified snapshot".into());
    }
    let body = ReviewBody {
        schema_version: "kyuubiki.runtime-data-review/v1",
        platform: manifest.platform.clone(),
        version: version.clone(),
        previous_version: active.map(|r| r.version.clone()),
        previous_generation: active.map_or(0, |r| r.generation),
        payload_sha256: sha256_file(&root.join(PAYLOAD_MANIFEST))?,
        verification_sha256,
        database_sha256,
        database_bytes: size,
        data_version: reader.data_version,
        migration_id: reader.migration_id,
        migration_sha256: reader.migration_sha256,
    };
    let bytes = serde_json::to_vec(&body).map_err(|e| e.to_string())?;
    Ok(RuntimeDataReview {
        body,
        candidate_sha256: format!("{:x}", Sha256::digest(&bytes)),
    })
}

pub(super) fn authorize(
    root: &Path,
    store: &Path,
    manifest: &RuntimePayloadManifest,
    active: Option<&RuntimeActivationRecord>,
    approval: Option<&Approval<'_>>,
) -> Result<(), String> {
    if let Some(approval) = approval {
        let plan = review(root, store, manifest, active, approval.verification)?;
        if approval.expected != plan.candidate_sha256 {
            return Err("runtime data review changed; review the candidate again".into());
        }
    } else if !active.is_some_and(|r| r.version == manifest.version)
        && database_size(store, &manifest.version)?.is_some()
    {
        return Err("existing SQLite data at target; stop writers, verify the snapshot and run plan-runtime-data before installing".into());
    }
    Ok(())
}
