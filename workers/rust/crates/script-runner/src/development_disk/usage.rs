use super::{Candidate, Result};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Default)]
pub(super) struct Usage {
    pub(super) logical: u64,
    pub(super) by_directory: BTreeMap<PathBuf, u64>,
    #[cfg(unix)]
    pub(super) reclaimable: u64,
}

impl Usage {
    pub(super) fn report(&self) {
        for (path, bytes) in &self.by_directory {
            println!(
                "  {:9.2} MiB logical  {}",
                *bytes as f64 / 1_048_576.0,
                path.display()
            );
        }
        #[cfg(unix)]
        println!(
            "Estimated reclaimable file blocks: {:.2} GiB (excludes retained hard links; snapshots and shared extents may reduce savings).",
            self.reclaimable as f64 / 1_073_741_824.0
        );
        #[cfg(not(unix))]
        println!("Logical sizes only; hard links and filesystem allocation may differ.");
    }
}

pub(super) fn measure(root: &Path, candidates: &[Candidate]) -> Result<Usage> {
    let mut usage = Usage::default();
    #[cfg(unix)]
    let mut links = std::collections::HashMap::new();
    let mut pending = Vec::new();
    for item in candidates {
        let directory = if item.directory {
            item.path.as_path()
        } else {
            item.path.parent().ok_or("missing cache directory")?
        };
        let relative = directory
            .strip_prefix(root)
            .map_err(|_| "invalid cache directory")?;
        let mut bytes = 0;
        pending.push(item.path.clone());
        while let Some(path) = pending.pop() {
            let meta =
                fs::symlink_metadata(&path).map_err(|e| format!("{}: {e}", path.display()))?;
            if meta.is_dir() {
                for entry in fs::read_dir(&path).map_err(|e| format!("{}: {e}", path.display()))? {
                    pending.push(entry.map_err(|e| e.to_string())?.path());
                }
            } else if meta.is_file() {
                bytes += meta.len();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    // Cargo can link a single inode across incremental, deps and a retained tool.
                    if meta.nlink() > 1 {
                        let seen = links.entry((meta.dev(), meta.ino())).or_insert(0);
                        *seen += 1;
                        if *seen != meta.nlink() {
                            continue;
                        }
                    }
                    usage.reclaimable += meta.blocks() * 512;
                }
            }
        }
        usage.logical += bytes;
        *usage
            .by_directory
            .entry(relative.to_path_buf())
            .or_default() += bytes;
    }
    Ok(usage)
}
