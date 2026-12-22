//! Opt-in pruning of versioned first-party library intermediates. Unknown
//! rustc dep-info or Cargo fingerprint layouts are not evidence of a stale build.
use super::{Candidate, Kind, Result, checked_exists};
use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

type Version = [u32; 3];

fn version(s: &str) -> Option<Version> {
    let mut fields = s.split('.');
    let mut values = [0; 3];
    for v in &mut values {
        let token = fields.next()?;
        *v = token.parse().ok()?;
        if v.to_string() != token {
            return None;
        }
    }
    fields.next().is_none().then_some(values)
}

pub(super) struct Build {
    version: Option<Version>,
    pub(super) fingerprint: PathBuf,
    pub(super) artifacts: [PathBuf; 3],
}

// Some crates do not read CARGO_PKG_VERSION. They can be counted when their
// source and fingerprint match, but can never establish a replacement version.
pub(super) fn verified(root: &Path, profile: &Path) -> Result<BTreeMap<String, Vec<Build>>> {
    let mut builds: BTreeMap<String, Vec<Build>> = BTreeMap::new();
    let deps = profile.join("deps");
    let fingerprints = profile.join(".fingerprint");
    if !checked_exists(root, &deps)? || !checked_exists(root, &fingerprints)? {
        return Ok(builds);
    }
    let current = version(env!("CARGO_PKG_VERSION")).ok_or("unsupported workspace version")?;
    for entry in fs::read_dir(&deps).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        let Some((name, hash)) = path
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_suffix(".d"))
            .and_then(|s| s.rsplit_once('-'))
        else {
            continue;
        };
        if !name.starts_with("kyuubiki_")
            || !name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
            || hash.len() != 16
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        {
            continue;
        }
        if let Some(build) = complete(root, &path, &fingerprints, name, hash)? {
            // Never use a future build as evidence to prune a rollback checkout.
            if build.version.is_none_or(|v| v <= current) {
                builds.entry(name.to_owned()).or_default().push(build);
            }
        }
    }
    Ok(builds)
}

pub(super) fn collect(root: &Path, profile: &Path, plan: &mut Vec<Candidate>) -> Result<()> {
    for (name, builds) in verified(root, profile)? {
        let Some(keep) = builds.iter().filter_map(|b| b.version).max() else {
            continue;
        };
        for build in builds
            .into_iter()
            .filter(|b| b.version.is_some_and(|v| v < keep))
        {
            plan.push(Candidate {
                path: build.fingerprint,
                kind: Kind::Fingerprint(name.clone()),
            });
            for path in build.artifacts {
                plan.push(Candidate {
                    path,
                    kind: Kind::File,
                });
            }
        }
    }
    Ok(())
}

fn complete(
    root: &Path,
    dep: &Path,
    fingerprints: &Path,
    name: &str,
    hash: &str,
) -> Result<Option<Build>> {
    let package = name.replace('_', "-");
    let fingerprint = fingerprints.join(format!("{package}-{hash}"));
    let artifacts = [
        dep.to_owned(),
        dep.with_file_name(format!("lib{name}-{hash}.rlib")),
        dep.with_file_name(format!("lib{name}-{hash}.rmeta")),
    ];
    for path in &artifacts {
        let Ok(meta) = fs::symlink_metadata(path) else {
            return Ok(None);
        };
        if !meta.is_file() || meta.len() == 0 || (path == dep && meta.len() > 4 * 1024 * 1024) {
            return Ok(None);
        }
    }
    let Ok(info) = fs::read_to_string(dep) else {
        return Ok(None);
    };
    let mut versions = info
        .lines()
        .filter_map(|l| l.strip_prefix("# env-dep:CARGO_PKG_VERSION="));
    let version = match versions.next() {
        None => None,
        Some(s) => match version(s) {
            Some(v) => Some(v),
            None => return Ok(None),
        },
    };
    if versions.next().is_some() {
        return Ok(None);
    }
    // A third-party path dependency can use the same crate prefix. Only accept
    // source paths under this checkout, or relative to the Rust workspace.
    let source = format!("crates/{}/src/lib.rs", &package["kyuubiki-".len()..]);
    let absolute = root.join("workers/rust").join(&source);
    if !checked_exists(root, &absolute)? || !absolute.is_file() {
        return Ok(None);
    }
    let normalized = absolute.to_string_lossy().replace('\\', "/");
    let absolute = normalized.strip_prefix("//?/").unwrap_or(&normalized);
    let info = info.replace("\\ ", " ").replace('\\', "/");
    for path in &artifacts {
        let name = path.file_name().unwrap().to_string_lossy();
        let marker = format!("/deps/{name}: ");
        if !info.lines().any(|line| {
            line.split_once(&marker).is_some_and(|(_, inputs)| {
                let inputs = inputs.strip_prefix("//?/").unwrap_or(inputs);
                [source.as_str(), absolute].into_iter().any(|origin| {
                    inputs
                        .strip_prefix(origin)
                        .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
                })
            })
        }) {
            return Ok(None);
        }
    }
    if !fingerprint_complete(&fingerprint, name).map_err(|e| e.to_string())? {
        return Ok(None);
    }
    Ok(Some(Build {
        version,
        fingerprint,
        artifacts,
    }))
}

fn fingerprint_files(name: &str) -> [String; 4] {
    [
        format!("lib-{name}"),
        format!("lib-{name}.json"),
        format!("dep-lib-{name}"),
        "invoked.timestamp".to_owned(),
    ]
}

fn fingerprint_complete(path: &Path, name: &str) -> io::Result<bool> {
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()) {
        return Ok(false);
    }
    let files = fingerprint_files(name);
    if fs::read_dir(path)?.count() != files.len()
        || !files.iter().all(|file| {
            fs::symlink_metadata(path.join(file)).is_ok_and(|m| m.is_file() && m.len() > 0)
        })
    {
        return Ok(false);
    }
    let digest = path.join(&files[0]);
    Ok(fs::metadata(&digest)?.len() == 16 && fs::read(digest)?.iter().all(u8::is_ascii_hexdigit))
}

pub(super) fn remove_fingerprint(path: &Path, name: &str) -> io::Result<()> {
    if !fingerprint_complete(path, name)? {
        return Err(io::Error::other(
            "Cargo fingerprint changed since inspection",
        ));
    }
    // Never recursively delete a release directory, even if it grew after the preview.
    for file in fingerprint_files(name) {
        fs::remove_file(path.join(file))?;
    }
    fs::remove_dir(path)
}
