//! Completed sessions share identity and lease checks; incomplete creation uses its own prefix proof.
use super::*;
use std::io::Read;

pub(super) fn valid_session_id(id: &str) -> bool {
    id.starts_with("session-")
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

pub(super) fn validate_marker(
    marker: &SessionMarker,
    id: &str,
    cache: &Path,
) -> Result<(), String> {
    if !valid_session_id(id)
        || marker.session_id != id
        || marker.owner_pid == 0
        || marker.schema_version != SESSION_MARKER_SCHEMA
        || marker.cache_store_root != cache.display().to_string()
    {
        return Err("operator session identity mismatch".into());
    }
    Ok(())
}

pub(super) fn parse_marker(bytes: &[u8], id: &str, cache: &Path) -> Result<SessionMarker, String> {
    let marker: SessionMarker = serde_json::from_slice(bytes).map_err(|error| error.to_string())?;
    validate_marker(&marker, id, cache)?;
    Ok(marker)
}

fn inspect_regular(path: &Path) -> Result<(), String> {
    let metadata = path.symlink_metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_MARKER_BYTES {
        return Err("operator session metadata must be a bounded regular file".into());
    }
    Ok(())
}

fn read_bounded(file: &mut File) -> Result<Vec<u8>, String> {
    let metadata = file.metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > MAX_MARKER_BYTES {
        return Err("opened operator session metadata must be a bounded regular file".into());
    }
    let mut bytes = Vec::new();
    file.take(MAX_MARKER_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_MARKER_BYTES {
        return Err("operator session metadata grew beyond its limit".into());
    }
    Ok(bytes)
}

pub(super) fn read_regular(path: &Path) -> Result<Vec<u8>, String> {
    inspect_regular(path)?;
    let mut file = File::open(path).map_err(|error| error.to_string())?;
    read_bounded(&mut file)
}

pub(super) fn open_lease(root: &Path, id: &str) -> Result<File, String> {
    let path = root.join(SESSION_LEASE_FILE);
    inspect_regular(&path)?;
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(&path)
        .map_err(|error| format!("cannot open operator session lease: {error}"))?;
    // Validate the same handle that the caller will lock, not a separately reopened file.
    if read_bounded(&mut file)? != format!("session_id={id}\n").as_bytes() {
        return Err("operator session lease identity mismatch".into());
    }
    Ok(file)
}
