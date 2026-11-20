//! Shared entry checks; callers hold catalog coordination through their protected operation.
use super::*;

const RECORD_DIRECTORIES: [&str; 2] = [initialization::DIRECTORY, retirement::DIRECTORY];

pub(super) fn record_directory(sessions: &Path, name: &str) -> Result<PathBuf, String> {
    let parent = sessions.parent().ok_or("session catalog has no parent")?;
    let path = parent.join(name);
    match path.symlink_metadata() {
        Ok(metadata) if metadata.is_dir() => Ok(path),
        Ok(_) => Err(format!("session {name} must be a real directory")),
        Err(error) if error.kind() == ErrorKind::NotFound => Err(format!(
            "session {name} directory is missing; restore the original lifecycle records before retry"
        )),
        Err(error) => Err(format!("cannot inspect session {name}: {error}")),
    }
}

pub(super) fn validate_record_directories(sessions: &Path) -> Result<(), String> {
    for name in RECORD_DIRECTORIES {
        record_directory(sessions, name)?;
    }
    Ok(())
}

pub(super) fn prepare_record_directories(sessions: &Path) -> Result<(), String> {
    let parent = sessions.parent().ok_or("session catalog has no parent")?;
    let mut absent = Vec::new();
    for name in RECORD_DIRECTORIES {
        match parent.join(name).symlink_metadata() {
            Err(error) if error.kind() == ErrorKind::NotFound => absent.push(name),
            _ => {
                record_directory(sessions, name)?;
            }
        }
    }
    if absent.is_empty() {
        return Ok(());
    }
    // Under the catalog lock, only an empty layout can be a fresh or interrupted bootstrap.
    for entry in fs::read_dir(parent).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        if (entry.file_name() != SESSIONS_DIRECTORY
            && !RECORD_DIRECTORIES
                .iter()
                .any(|name| entry.file_name() == *name))
            || !entry
                .file_type()
                .map_err(|error| error.to_string())?
                .is_dir()
            || fs::read_dir(entry.path())
                .map_err(|error| error.to_string())?
                .next()
                .transpose()
                .map_err(|error| error.to_string())?
                .is_some()
        {
            return Err(
                "session lifecycle directories are missing from a nonempty catalog; restore the original records before retry".into(),
            );
        }
    }
    for name in absent {
        fs::create_dir(parent.join(name))
            .map_err(|error| format!("cannot initialize session {name}: {error}"))?;
    }
    Ok(())
}

pub(super) fn ensure_ready(
    sessions: &Path,
    id: &str,
    _catalog: &CatalogLease,
) -> Result<(), String> {
    if initialization::has_pending_records(sessions, id)? {
        return Err(
            "operator session has unresolved initialization records; retry only after resolution"
                .into(),
        );
    }
    if retirement::has_record(sessions, id)? {
        return Err(
            "operator session is retiring; new preparation or attachment is forbidden".into(),
        );
    }
    Ok(())
}
