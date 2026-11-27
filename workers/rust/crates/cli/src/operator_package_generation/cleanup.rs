//! Keep generation identity outside the directory until its final unlink succeeds.
use super::*;
use std::io::ErrorKind;

fn missing(path: &Path) -> Result<bool, String> {
    match path.symlink_metadata() {
        Ok(_) => Ok(false),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(true),
        Err(error) => Err(format!("cannot inspect generation cleanup path: {error}")),
    }
}

fn validate_identity(path: &Path, expected: &GenerationMarker) -> Result<(), String> {
    if read_marker_file(path)? != *expected {
        return Err("owned operator package generation marker mismatch".into());
    }
    Ok(())
}

pub(super) fn record_path(root: &Path) -> Result<PathBuf, String> {
    let parent = root.parent().ok_or("owned generation has no parent")?;
    let id = root
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("invalid generation name")?;
    Ok(parent.join(format!(".kyuubiki-retired-{id}.json")))
}

pub(super) fn ensure_download_ready(root: &Path) -> Result<(), String> {
    if !missing(&record_path(root)?)? {
        return Err("operator generation is retiring; downloader attachment is forbidden".into());
    }
    Ok(())
}

pub(super) fn remove(generation: &OwnedOperatorPackageGeneration) -> Result<(), String> {
    let root = &generation.generation_root;
    let parent = root.parent().ok_or("owned generation has no parent")?;
    if canonical_directory(parent, "operator package generations root")?
        != generation.generations_root
        || root.file_name().and_then(|name| name.to_str())
            != Some(generation.marker.generation_id.as_str())
    {
        return Err("owned operator package generation path identity mismatch".into());
    }
    let record = record_path(root)?;
    let recorded = !missing(&record)?;
    if recorded {
        validate_identity(&record, &generation.marker)?;
    }
    if missing(root)? {
        if recorded {
            let lease = lease::exclusive(&record, &generation.marker)?;
            drop(lease);
            fs::remove_file(&record).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    if !root.symlink_metadata().map_err(|e| e.to_string())?.is_dir() {
        return Err("owned operator package generation must be a real directory".into());
    }
    let marker = root.join(GENERATION_MARKER_FILE);
    let marker_missing = missing(&marker)?;
    if !marker_missing {
        validate_identity(&marker, &generation.marker)?;
    } else if !recorded
        || fs::read_dir(root)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
    {
        return Err("generation lost identity before payload removal".into());
    }
    let lease = lease::exclusive(
        if marker_missing { &record } else { &marker },
        &generation.marker,
    )?;
    let lease = if !recorded {
        // No replacement, partial JSON write, or loss of identity during root deletion.
        fs::hard_link(&marker, &record)
            .map_err(|error| format!("cannot publish generation retirement: {error}"))?;
        // Windows locks apply to the file, including reads through another hard link.
        // The catalog guard and published record exclude new downloads throughout
        // the handoff; recheck identity and reacquire before touching any payload.
        drop(lease);
        lease::exclusive(&record, &generation.marker)?
    } else {
        lease
    };
    checkpoint("record-published", generation)?;
    let mut entries = fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        if entry.file_name() == GENERATION_MARKER_FILE {
            continue;
        }
        if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
            fs::remove_dir_all(entry.path())
        } else {
            fs::remove_file(entry.path())
        }
        .map_err(|error| format!("cannot remove retired generation payload: {error}"))?;
        checkpoint("payload-entry-removed", generation)?;
    }
    checkpoint("payload-removed", generation)?;
    // Windows requires closing the marker handle before unlink. Catalog ownership still excludes admission.
    drop(lease);
    if !marker_missing {
        fs::remove_file(&marker).map_err(|error| error.to_string())?;
    }
    checkpoint("marker-removed", generation)?;
    fs::remove_dir(root).map_err(|error| error.to_string())?;
    checkpoint("directory-removed", generation)?;
    fs::remove_file(record).map_err(|error| error.to_string())
}

fn checkpoint(_stage: &str, _generation: &OwnedOperatorPackageGeneration) -> Result<(), String> {
    #[cfg(test)]
    {
        super::retry::test_hooks::checkpoint(
            &_generation.session,
            _stage,
            &_generation.generation_root,
        );
        super::cleanup_tests::checkpoint(_stage, &_generation.generation_root)?;
    }
    Ok(())
}
