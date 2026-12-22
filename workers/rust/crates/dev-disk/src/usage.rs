//! Read-only accounting. Only the cleanup plan decides what is removable.

use super::{Candidate, Result, checked_exists};
use std::collections::{BTreeMap, HashSet};
use std::fs;
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};

pub(super) fn size(bytes: u64) -> String {
    match bytes {
        0..1024 => format!("{bytes} B"),
        1024..1_048_576 => format!("{:.2} KiB", bytes as f64 / 1024.0),
        1_048_576..1_073_741_824 => format!("{:.2} MiB", bytes as f64 / 1_048_576.0),
        _ => format!("{:.2} GiB", bytes as f64 / 1_073_741_824.0),
    }
}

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
            println!("  {:>12} logical  {}", size(*bytes), path.display());
        }
        #[cfg(unix)]
        println!(
            "Estimated reclaimable file blocks: {} (excludes retained hard links; snapshots and shared extents may reduce savings).",
            size(self.reclaimable)
        );
        #[cfg(not(unix))]
        println!("Logical sizes only; hard links and filesystem allocation may differ.");
    }
}

pub(super) fn measure(root: &Path, candidates: &[Candidate]) -> Result<Usage> {
    measure_paths(
        root,
        candidates.iter().map(|item| {
            (
                item.path.as_path(),
                matches!(item.kind, super::Kind::CacheTree),
            )
        }),
    )
}

fn measure_paths<'a>(root: &Path, paths: impl Iterator<Item = (&'a Path, bool)>) -> Result<Usage> {
    let mut usage = Usage::default();
    #[cfg(unix)]
    let mut links = std::collections::HashMap::new();
    let skip = HashSet::new();
    for (path, is_tree) in paths {
        let directory = if is_tree {
            path
        } else {
            path.parent().ok_or("missing cache directory")?
        };
        let relative = directory
            .strip_prefix(root)
            .map_err(|_| "invalid cache directory")?;
        let mut bytes = 0;
        visit_files(path, &skip, |meta| {
            bytes += meta.len();
            #[cfg(unix)]
            {
                // A retained link to an incremental object or a named tool keeps all its blocks.
                if meta.nlink() > 1 {
                    let seen = links.entry((meta.dev(), meta.ino())).or_insert(0);
                    *seen += 1;
                    if *seen != meta.nlink() {
                        return;
                    }
                }
                usage.reclaimable += meta.blocks() * 512;
            }
        })?;
        usage.logical += bytes;
        *usage
            .by_directory
            .entry(relative.to_path_buf())
            .or_default() += bytes;
    }
    Ok(usage)
}

fn visit_files(
    start: &Path,
    skip: &HashSet<&Path>,
    mut visit: impl FnMut(fs::Metadata),
) -> Result<()> {
    let mut pending = vec![start.to_path_buf()];
    while let Some(path) = pending.pop() {
        if skip.contains(path.as_path()) {
            continue;
        }
        let meta = fs::symlink_metadata(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        if meta.is_dir() {
            for entry in fs::read_dir(&path).map_err(|e| format!("{}: {e}", path.display()))? {
                pending.push(entry.map_err(|e| e.to_string())?.path());
            }
        } else if meta.is_file() {
            visit(meta);
        }
    }
    Ok(())
}

pub(super) fn retained(root: &Path, plan: &[Candidate]) -> Result<BTreeMap<PathBuf, u64>> {
    let skip = plan.iter().map(|item| item.path.as_path()).collect();
    let mut profiles = BTreeMap::new();
    #[cfg(unix)]
    let mut links = HashSet::new();
    for relative in super::profiles(true) {
        let path = root.join(&relative);
        if !checked_exists(root, &path)? {
            continue;
        }
        let mut bytes = 0;
        visit_files(&path, &skip, |meta| {
            #[cfg(unix)]
            if meta.nlink() == 1 || links.insert((meta.dev(), meta.ino())) {
                bytes += meta.blocks() * 512;
            }
            #[cfg(not(unix))]
            {
                bytes += meta.len();
            }
        })?;
        profiles.insert(relative, bytes);
    }
    Ok(profiles)
}

// A subset of the retained total, not part of any cleanup plan.
pub(super) fn retained_release_libraries(
    root: &Path,
    plan: &[Candidate],
) -> Result<(usize, Usage)> {
    let skip: HashSet<_> = plan.iter().map(|item| &item.path).collect();
    let mut builds = Vec::new();
    for relative in super::profiles(true).filter(|p| p.ends_with("release")) {
        let profile = root.join(relative);
        if !checked_exists(root, &profile)? {
            continue;
        }
        for build in super::superseded::verified(root, &profile)?
            .into_values()
            .flatten()
        {
            if !skip.contains(&build.fingerprint) {
                builds.push(build);
            }
        }
    }
    let paths = builds.iter().flat_map(|build| {
        std::iter::once((build.fingerprint.as_path(), false))
            .chain(build.artifacts.iter().map(|file| (file.as_path(), false)))
    });
    Ok((builds.len(), measure_paths(root, paths)?))
}

pub(super) fn report_retained(root: &Path, plan: &[Candidate]) -> Result<()> {
    let profiles = retained(root, plan)?;
    let (libraries, local) = retained_release_libraries(root, plan)?;
    #[cfg(unix)]
    let basis = "file blocks, hard links counted once";
    #[cfg(not(unix))]
    let basis = "logical file sizes";
    println!(
        "Retained Cargo profiles after this plan: {} ({basis}; not the whole checkout).",
        size(profiles.values().sum())
    );
    let mut profiles: Vec<_> = profiles.into_iter().collect();
    profiles.sort_by_key(|(_, bytes)| std::cmp::Reverse(*bytes));
    for (path, bytes) in profiles {
        println!("  {:>12} kept     {}", size(bytes), path.display());
    }
    if libraries > 0 {
        #[cfg(unix)]
        let bytes = local.reclaimable;
        #[cfg(not(unix))]
        let bytes = local.logical;
        println!(
            "  Included above: {} in {libraries} verified local release library builds (including current builds; estimate only, not selected for removal).",
            size(bytes)
        );
    }
    Ok(())
}
