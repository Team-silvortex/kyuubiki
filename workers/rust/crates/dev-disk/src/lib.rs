//! Repository-local cache maintenance, independent of the product build graph.

use fs2::FileExt;
use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

mod superseded;
mod usage;

type Result<T> = std::result::Result<T, String>;

const CARGO_ROOTS: &[&str] = &[
    "workers/rust/target",
    "workers/rust/templates/operator-crate-template/target",
    "sdks/rust/target",
    "sdks/rust/adapters/lese/target",
    "target/desktop-cache/macos",
    "target/desktop-cache/linux",
    "target/desktop-cache/windows",
    "apps/hub-gui/src-tauri/target",
    "apps/installer-gui/src-tauri/target",
    "apps/workbench-gui/src-tauri/target",
];
const FRONTEND_CACHE: &str = "apps/frontend/.next/cache";
const COLD_DEBUG_DIRS: &[&str] = &["deps", ".fingerprint", "build"];

#[derive(Clone, Copy, PartialEq)]
enum Superseded {
    Debug,
    All,
}

#[derive(Default)]
struct Options {
    apply: bool,
    inventory: bool,
    test_binaries: bool,
    cold_debug: bool,
    superseded: Option<Superseded>,
}

impl Options {
    // Lock, plan and check Git ownership for exactly the same profiles.
    fn selected_profiles(&self) -> impl Iterator<Item = PathBuf> {
        profiles(self.superseded == Some(Superseded::All))
    }
}

#[derive(Debug)]
struct Candidate {
    path: PathBuf,
    kind: Kind,
}

#[derive(Debug)]
enum Kind {
    File,
    CacheTree,
    Fingerprint(String),
}

pub fn run(root: &Path, args: Vec<OsString>) -> Result<u8> {
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        println!(
            "usage: dev-disk [--inventory | --apply] [--test-binaries | --cold-debug | --superseded[=debug]]\n\
            Preview regenerable incremental, Rust object and frontend build caches.\n\
            --inventory also lists retained Cargo debug and release footprints (preview only).\n\
            --apply removes the previewed caches; --test-binaries also removes hashed Cargo executables in deps and examples.\n\
            --cold-debug also drops debug dependency libraries, fingerprints and build script output.\n\
            --superseded instead selects older verified Kyuubiki library intermediates in debug and release.\n\
            --superseded=debug limits that selection to debug and never cleans release.\n\
            Top-level tools, release bundles, exports and installed apps are retained."
        );
        return Ok(0);
    }
    let options = parse_options(&args)?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    // Hold Cargo's own output locks throughout both inspection and deletion.
    let _locks = if options.apply {
        lock_builds(&root, &options)?
    } else {
        Vec::new()
    };
    let candidates = plan(&root, &options)?;
    if options.apply {
        ensure_no_tracked_outputs(&root, &options)?;
    }
    let usage = usage::measure(&root, &candidates)?;
    let count = candidates.len();
    if options.apply {
        apply(&root, &candidates)?;
    }
    println!(
        "Development cache {}: {count} entries, {} logical.",
        if options.apply { "removed" } else { "preview" },
        usage::size(usage.logical)
    );
    usage.report();
    if options.inventory {
        usage::report_retained(&root, &candidates)?;
    }
    if let Some(scope) = options.superseded {
        let profiles = match scope {
            Superseded::Debug => "debug only",
            Superseded::All => "debug and release",
        };
        println!(
            "Scope: superseded Kyuubiki library builds only ({profiles}); newest complete version per profile retained."
        );
        return Ok(0);
    }
    println!(
        "Scope: debug incremental caches, *.rcgu.o, {FRONTEND_CACHE}{}.",
        if options.cold_debug {
            ", hashed Cargo examples, entire debug deps, .fingerprint and build directories (next build is cold)"
        } else if options.test_binaries {
            ", hashed Cargo executables in deps and examples"
        } else {
            ""
        }
    );
    Ok(0)
}

fn parse_options(args: &[OsString]) -> Result<Options> {
    let mut options = Options::default();
    for arg in args {
        match arg.to_str() {
            Some("--apply") => options.apply = true,
            Some("--inventory") => options.inventory = true,
            Some("--test-binaries") => options.test_binaries = true,
            Some("--cold-debug") => options.cold_debug = true,
            Some(flag @ ("--superseded" | "--superseded=debug")) => {
                let scope = if flag == "--superseded" {
                    Superseded::All
                } else {
                    Superseded::Debug
                };
                if options.superseded.is_some_and(|previous| previous != scope) {
                    return Err("choose either --superseded or --superseded=debug".into());
                }
                options.superseded = Some(scope);
            }
            _ => {
                return Err(format!(
                    "unsupported dev-disk option: {}",
                    arg.to_string_lossy()
                ));
            }
        }
    }
    if options.apply && options.inventory {
        return Err("--inventory is preview only; do not combine it with --apply".into());
    }
    if options.superseded.is_some() && (options.cold_debug || options.test_binaries) {
        return Err("--superseded is separate from debug cache cleanup".into());
    }
    Ok(options)
}

fn profiles(include_release: bool) -> impl Iterator<Item = PathBuf> {
    CARGO_ROOTS.iter().flat_map(move |target| {
        let target = Path::new(target);
        std::iter::once(target.join("debug")).chain(include_release.then(|| target.join("release")))
    })
}

fn lock_builds(root: &Path, options: &Options) -> Result<Vec<File>> {
    let mut locks = Vec::new();
    for relative in options.selected_profiles() {
        let profile = root.join(&relative);
        if !checked_exists(root, &profile)? {
            continue;
        }
        let path = profile.join(".cargo-lock");
        checked_exists(root, &path)?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|e| format!("cannot open build lock: {e}"))?;
        file.try_lock_exclusive().map_err(|e| {
            format!(
                "build cache is in use at {}; retry after Cargo finishes: {e}",
                relative.display()
            )
        })?;
        locks.push(file);
    }
    Ok(locks)
}

fn plan(root: &Path, options: &Options) -> Result<Vec<Candidate>> {
    let mut candidates = Vec::new();
    for relative in options.selected_profiles() {
        let profile = root.join(relative);
        if !checked_exists(root, &profile)? {
            continue;
        }
        if options.superseded.is_some() {
            superseded::collect(root, &profile, &mut candidates)?;
            continue;
        }
        let incremental = profile.join("incremental");
        add_directory(root, incremental, &mut candidates)?;
        // Bench and lab runs accumulate new hashed copies next to named examples.
        // Never remove the entire examples directory, even during a cold cleanup.
        collect_artifacts(root, &profile.join("examples"), options, &mut candidates)?;
        if options.cold_debug {
            // Invalidate fingerprints with their artifacts, not individual dependency versions.
            for name in COLD_DEBUG_DIRS {
                add_directory(root, profile.join(name), &mut candidates)?;
            }
        } else {
            collect_artifacts(root, &profile.join("deps"), options, &mut candidates)?;
        }
    }
    if options.superseded.is_none() {
        add_directory(root, root.join(FRONTEND_CACHE), &mut candidates)?;
    }
    Ok(candidates)
}

fn collect_artifacts(
    root: &Path,
    directory: &Path,
    options: &Options,
    candidates: &mut Vec<Candidate>,
) -> Result<()> {
    if !checked_exists(root, directory)? {
        return Ok(());
    }
    for entry in fs::read_dir(directory).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let path = entry.path();
        let remove = if name.ends_with(".rcgu.o") {
            directory.ends_with("deps")
                || is_cargo_binary(name.split('.').next().unwrap_or(""), &path)?
        } else {
            (options.test_binaries || options.cold_debug) && is_cargo_binary(name, &path)?
        };
        if remove {
            candidates.push(Candidate {
                path,
                kind: Kind::File,
            });
        }
    }
    Ok(())
}

fn is_cargo_binary(name: &str, path: &Path) -> Result<bool> {
    let base = name.strip_suffix(".exe").unwrap_or(name);
    let Some((_, hash)) = base.rsplit_once('-') else {
        return Ok(false);
    };
    if hash.len() != 16 || !hash.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Ok(false);
    }
    // Cargo emits a dep-info companion for linked binaries. Libraries and metadata
    // have their own extensions and must survive this cleanup.
    let companion = path.with_file_name(format!("{base}.d"));
    match fs::symlink_metadata(companion) {
        Ok(meta) => Ok(meta.is_file()),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}

fn add_directory(root: &Path, path: PathBuf, candidates: &mut Vec<Candidate>) -> Result<()> {
    if checked_exists(root, &path)? {
        if !fs::symlink_metadata(&path)
            .map_err(|e| e.to_string())?
            .is_dir()
        {
            return Err(format!(
                "cache directory is not a directory: {}",
                path.display()
            ));
        }
        candidates.push(Candidate {
            path,
            kind: Kind::CacheTree,
        });
    }
    Ok(())
}

fn checked_exists(root: &Path, path: &Path) -> Result<bool> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| "cache path escaped repository")?;
    let mut current = root.to_path_buf();
    for component in relative.components() {
        current.push(component);
        match fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(format!(
                    "cache path contains a symlink: {}",
                    current.display()
                ));
            }
            Ok(_) => (),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(true)
}

fn ensure_no_tracked_outputs(root: &Path, options: &Options) -> Result<()> {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        .args(["ls-files", "--cached", "-z", "--"]);
    command.args(options.selected_profiles());
    if options.superseded.is_none() {
        command.arg(FRONTEND_CACHE);
    }
    let output = command
        .output()
        .map_err(|e| format!("cannot check tracked output protection: {e}"))?;
    if !output.status.success() {
        return Err("cannot check tracked output protection in this repository".into());
    }
    if !output.stdout.is_empty() {
        return Err("tracked files exist in a managed cache; cleanup refused".into());
    }
    Ok(())
}

fn apply(root: &Path, candidates: &[Candidate]) -> Result<()> {
    for item in candidates {
        if !checked_exists(root, &item.path)? {
            continue;
        }
        let result = match &item.kind {
            Kind::CacheTree => fs::remove_dir_all(&item.path),
            Kind::File => fs::remove_file(&item.path),
            Kind::Fingerprint(name) => superseded::remove_fingerprint(&item.path, name),
        };
        result.map_err(|e| format!("failed to remove cache {}: {e}", item.path.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
