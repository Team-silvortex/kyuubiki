use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::{
    InstallationIntegrityEntry, IntegrityContract, ResidueCandidate, is_protected_relative,
    is_runtime_artifact, relative_display, runtime_artifact_is_active, runtime_dir_has_live_owner,
};

// A preview needs the residue list, not a stat of every file. A full report also
// totals nested layout paths in this walk, without retaining a per-file index.
pub(super) fn collect(
    root: &Path,
    contract: &IntegrityContract,
    layout: &mut [InstallationIntegrityEntry],
) -> Vec<ResidueCandidate> {
    let mut scan = Scan {
        root,
        contract,
        sizes: layout
            .iter()
            .map(|item| (root.join(&item.relative_path), 0))
            .collect(),
        residues: Vec::new(),
    };
    let total = scan.walk(root, true);
    for entry in layout {
        entry.size_bytes = if entry.relative_path == "." {
            total
        } else {
            scan.sizes[&root.join(&entry.relative_path)]
        };
    }
    scan.residues
        .sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    scan.residues
}

struct Scan<'a> {
    root: &'a Path,
    contract: &'a IntegrityContract,
    sizes: HashMap<PathBuf, u64>,
    residues: Vec<ResidueCandidate>,
}

impl Scan<'_> {
    fn walk(&mut self, dir: &Path, check_residue: bool) -> u64 {
        let Ok(entries) = fs::read_dir(dir) else {
            return 0;
        };
        let measure = !self.sizes.is_empty();
        let parent = relative_display(self.root, dir);
        let live_owner = parent == "tmp/run" && runtime_dir_has_live_owner(dir);
        let mut total = 0u64;
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            // DMG staging trees include an Applications link to the host.
            // Following it counts unrelated installs (and may revisit this tree).
            if kind.is_symlink() {
                continue;
            }
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let inspect = check_residue && name != ".git";
            let candidate = inspect
                && !kind.is_dir()
                && matches_pattern(&parent, &name, &self.contract.removable_patterns);
            if !measure && !kind.is_dir() && !candidate {
                continue;
            }
            let path = entry.path();
            let size = if kind.is_dir() {
                if parent == "dist"
                    && !self
                        .contract
                        .allowed_dist_children
                        .iter()
                        .any(|child| child == &name)
                {
                    self.residues.push(ResidueCandidate {
                        relative_path: relative_display(self.root, &path),
                        reason: "non-standard dist child; review before removing".to_string(),
                        removable: false,
                    });
                }
                let inspect = inspect && !self.protected(&path);
                if !measure && !inspect {
                    continue;
                }
                self.walk(&path, inspect)
            } else {
                if candidate && !self.protected(&path) {
                    self.record_candidate(&path, live_owner);
                }
                if !measure || !kind.is_file() {
                    continue;
                }
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            };
            if measure {
                if let Some(value) = self.sizes.get_mut(&path) {
                    *value = size;
                }
                total = total.saturating_add(size);
            }
        }
        total
    }

    fn protected(&self, path: &Path) -> bool {
        is_protected_relative(
            &relative_display(self.root, path),
            &self.contract.protected_paths,
        )
    }

    fn record_candidate(&mut self, path: &Path, live_owner: bool) {
        let relative_path = relative_display(self.root, path);
        if runtime_artifact_is_active(path, &relative_path, live_owner) {
            return;
        }
        self.residues.push(ResidueCandidate {
            reason: if is_runtime_artifact(&relative_path) {
                "stale runtime process state".to_string()
            } else {
                "platform cache file".to_string()
            },
            relative_path,
            removable: true,
        });
    }
}

fn matches_pattern(parent: &str, name: &str, patterns: &[String]) -> bool {
    patterns.iter().any(|pattern| {
        let leaf = match pattern.rsplit_once('/') {
            Some((dir, leaf)) if dir == parent => leaf,
            Some(_) => return false,
            None => pattern.as_str(),
        };
        if let Some(suffix) = leaf.strip_prefix("*.") {
            name.strip_suffix(suffix)
                .is_some_and(|base| base.ends_with('.'))
        } else if let Some(prefix) = leaf.strip_suffix('*') {
            name.starts_with(prefix)
        } else {
            name == leaf
        }
    })
}
