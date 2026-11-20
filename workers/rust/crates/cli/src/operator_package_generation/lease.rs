//! Reuse the immutable generation marker as a lease; catalog coordination covers final unlink.
use super::*;
use fs2::FileExt;

#[derive(Debug)]
pub(crate) struct MarkerLease(fs::File);

impl Drop for MarkerLease {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.0);
    }
}

fn open(path: &Path) -> Result<(fs::File, GenerationMarker), String> {
    let metadata = path.symlink_metadata().map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("generation lease must use a regular identity file".into());
    }
    let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .open(path)
        .map_err(|error| format!("cannot open generation identity lease: {error}"))?;
    let marker = read_marker_handle(path, &mut file)?;
    Ok((file, marker))
}

pub(super) fn shared(root: &Path, session_id: &str) -> Result<MarkerLease, String> {
    cleanup::ensure_download_ready(root)?;
    let (file, marker) = open(&root.join(GENERATION_MARKER_FILE))?;
    if marker.session_id != session_id
        || root.file_name().and_then(|value| value.to_str()) != Some(marker.generation_id.as_str())
    {
        return Err("download generation identity mismatch".into());
    }
    FileExt::try_lock_shared(&file)
        .map_err(|error| format!("generation download lease unavailable: {error}"))?;
    Ok(MarkerLease(file))
}

pub(super) fn exclusive(path: &Path, expected: &GenerationMarker) -> Result<MarkerLease, String> {
    let (file, marker) = open(path)?;
    if marker != *expected {
        return Err("generation cleanup lease identity mismatch".into());
    }
    FileExt::try_lock_exclusive(&file).map_err(|error| {
        format!("generation cleanup lease unavailable; retain and retry: {error}")
    })?;
    Ok(MarkerLease(file))
}
