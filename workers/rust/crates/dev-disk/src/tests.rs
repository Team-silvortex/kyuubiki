use super::*;

mod superseded;

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        let mut random = [0; 16];
        getrandom::fill(&mut random).unwrap();
        let path = std::env::temp_dir().join(format!("kyuubiki-dev-disk-{random:x?}"));
        fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn write(&self, path: &str) -> PathBuf {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"fixture").unwrap();
        path
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn development_cleanup_preview_and_apply_preserve_sources_libraries_tools_and_results() {
    let fixture = Fixture::new();
    let removed: Vec<_> = [
        "workers/rust/target/debug/incremental/crate/session/work.o",
        "workers/rust/target/debug/deps/test-ab0123456789abcd.xyz.rcgu.o",
        "workers/rust/target/debug/deps/test-ab0123456789abcd",
        "sdks/rust/target/debug/incremental/sdk/session/work.o",
        "sdks/rust/adapters/lese/target/debug/incremental/adapter/session/work.o",
        "workers/rust/templates/operator-crate-template/target/debug/incremental/template/work.o",
        "apps/frontend/.next/cache/compiler/cache",
    ]
    .iter()
    .map(|p| fixture.write(p))
    .collect();
    fixture.write("workers/rust/target/debug/deps/test-ab0123456789abcd.d");
    let preserved: Vec<_> = [
        "workers/rust/target/debug/kyuubiki-script-runner",
        "workers/rust/target/debug/deps/libtest-ab0123456789abcd.rlib",
        "workers/rust/target/debug/deps/libtest-ab0123456789abcd.rmeta",
        "workers/rust/target/debug/deps/unrelated-ab0123456789abcd",
        "workers/rust/target/release/deps/release-ab0123456789abcd",
        "workers/rust/crates/solver/src/lib.rs",
        "workers/rust/templates/operator-crate-template/target/release/operator.so",
        "sdks/rust/adapters/lese/examples/study.lese",
        "sdks/rust/adapters/lese/target/release/examples/managed_study",
        "sdks/rust/adapters/unmanaged/target/debug/incremental/untouched.o",
        "tmp/data/model.json",
        "reports/research.md",
        "dist/macos/bin/kyuubiki-cli",
    ]
    .iter()
    .map(|p| fixture.write(p))
    .collect();
    let options = Options {
        test_binaries: true,
        ..Default::default()
    };
    let candidates = plan(&fixture.0, &options).unwrap();
    assert!(
        removed.iter().all(|p| p.exists()),
        "preview must not mutate files"
    );
    apply(&fixture.0, &candidates).unwrap();
    assert!(removed.iter().all(|p| !p.exists()));
    assert!(preserved.iter().all(|p| p.exists()));
    assert!(
        plan(&fixture.0, &options).unwrap().is_empty(),
        "repeat cleanup is idempotent"
    );
}

#[test]
fn development_cleanup_keeps_test_binaries_until_explicitly_requested() {
    let fixture = Fixture::new();
    let binary = fixture.write("workers/rust/target/debug/deps/test-ab0123456789abcd.exe");
    fixture.write("workers/rust/target/debug/deps/test-ab0123456789abcd.d");
    apply(&fixture.0, &plan(&fixture.0, &Options::default()).unwrap()).unwrap();
    assert!(binary.exists());
    apply(
        &fixture.0,
        &plan(
            &fixture.0,
            &Options {
                test_binaries: true,
                ..Default::default()
            },
        )
        .unwrap(),
    )
    .unwrap();
    assert!(!binary.exists());
}

#[test]
fn example_cleanup_recognizes_companions_without_touching_named_examples_or_research_files() {
    for flag in [None, Some("--test-binaries"), Some("--cold-debug")] {
        let f = Fixture::new();
        let options = parse_options(flag.map(OsString::from).as_slice()).unwrap();
        let example = |name: &str| f.write(&format!("sdks/rust/target/debug/examples/{name}"));
        let hashed = example("lab-ab0123456789abcd");
        let windows = example("lab-ab0123456789abcd.exe");
        let object = example("lab-ab0123456789abcd.xyz.rcgu.o");
        let keep = [
            example("lab"),
            example("lab.exe"),
            example("lab.d"),
            example("lab-ab0123456789abcd.d"),
            example("lab-ab0123456789abcd.json"),
            example("unknown-1234567890abcdef"),
            example("unknown-1234567890abcdef.xyz.rcgu.o"),
            example("trial/results.json"),
        ];
        let candidates = plan(&f.0, &options).unwrap();
        assert!(object.exists() && hashed.exists() && windows.exists());
        apply(&f.0, &candidates).unwrap();
        assert!(!object.exists());
        assert_eq!(hashed.exists(), flag.is_none());
        assert_eq!(windows.exists(), flag.is_none());
        assert!(keep.iter().all(|path| path.exists()));
        assert!(plan(&f.0, &options).unwrap().is_empty());
    }
}

#[test]
fn development_cleanup_refuses_active_cargo_before_modifying_any_cache() {
    let fixture = Fixture::new();
    let keep = fixture.write("workers/rust/target/debug/incremental/crate/keep");
    let lock_path = fixture.write("sdks/rust/target/debug/.cargo-lock");
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .open(lock_path)
        .unwrap();
    lock.try_lock_exclusive().unwrap();
    let error = run(&fixture.0, vec!["--apply".into()]).unwrap_err();
    assert!(error.contains("in use"), "{error}");
    assert!(keep.exists());
}

#[test]
fn development_cleanup_rejects_tracked_outputs_and_unknown_options() {
    let fixture = Fixture::new();
    let keep = fixture.write("workers/rust/target/debug/incremental/crate/keep");
    for args in [
        vec!["--root", "/"],
        vec!["--all"],
        vec!["--apply", "../../other"],
    ] {
        assert!(parse_options(&args.into_iter().map(OsString::from).collect::<Vec<_>>()).is_err());
    }
    assert!(
        Command::new("git")
            .current_dir(&fixture.0)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success()
    );
    assert!(
        Command::new("git")
            .current_dir(&fixture.0)
            .args(["add", "workers"])
            .status()
            .unwrap()
            .success()
    );
    let error = run(&fixture.0, vec!["--apply".into()]).unwrap_err();
    assert!(error.contains("tracked files"), "{error}");
    assert!(keep.exists());
}

#[cfg(unix)]
#[test]
fn development_cleanup_rejects_symlinked_roots_and_does_not_follow_child_links() {
    use std::os::unix::fs::symlink;
    let fixture = Fixture::new();
    let outside = Fixture::new();
    let keep = outside.write("private/model.json");
    let parent = fixture.0.join("workers/rust/target/debug");
    fs::create_dir_all(&parent).unwrap();
    symlink(&outside.0, parent.join("incremental")).unwrap();
    assert!(
        plan(&fixture.0, &Options::default())
            .unwrap_err()
            .contains("symlink")
    );
    fs::remove_file(parent.join("incremental")).unwrap();
    fs::create_dir(parent.join("incremental")).unwrap();
    symlink(&outside.0, parent.join("incremental/outside")).unwrap();
    let candidates = plan(&fixture.0, &Options::default()).unwrap();
    apply(&fixture.0, &candidates).unwrap();
    assert_eq!(fs::read(keep).unwrap(), b"fixture");
}

#[test]
fn cold_debug_is_opt_in_and_preserves_tools_releases_and_evidence() {
    let f = Fixture::new();
    let options = parse_options(&["--cold-debug".into()]).unwrap();
    assert!(!options.apply);
    let caches = [
        "deps/libold.rlib",
        ".fingerprint/crate/probe",
        "build/crate/out/header",
    ];
    let output = "workers/rust/target/debug/";
    let paths = caches.map(|name| f.write(&format!("{output}{name}")));
    let kept = [
        "workers/rust/target/debug/kyuubiki-cli",
        "target/desktop-cache/macos/release/deps/libgui.rlib",
        "sdks/rust/fixtures/model.json",
        "tmp/run/receipt.json",
    ]
    .map(|p| f.write(p));
    assert!(plan(&f.0, &Options::default()).unwrap().is_empty());
    let candidates = plan(&f.0, &options).unwrap();
    assert!(paths.iter().all(|p| p.is_file()));
    apply(&f.0, &candidates).unwrap();
    assert!(paths.iter().all(|p| !p.exists()));
    assert!(kept.iter().all(|p| p.is_file()));
    assert!(plan(&f.0, &options).unwrap().is_empty());
}

#[cfg(unix)]
#[test]
fn development_disk_counts_blocks_only_when_all_links_are_in_scope() {
    use std::os::unix::fs::MetadataExt;
    let f = Fixture::new();
    let profile = "workers/rust/target/debug";
    let object = f.write(&format!("{profile}/incremental/a.o"));
    fs::write(&object, vec![1; 8192]).unwrap();
    let alias = f.0.join(format!("{profile}/deps/a.rcgu.o"));
    fs::create_dir_all(alias.parent().unwrap()).unwrap();
    fs::hard_link(&object, &alias).unwrap();
    let candidates = plan(&f.0, &Options::default()).unwrap();
    let measured = usage::measure(&f.0, &candidates).unwrap();
    assert_eq!(measured.logical, 16384);
    assert_eq!(
        measured.by_directory[Path::new("workers/rust/target/debug/deps")],
        8192
    );
    assert_eq!(
        measured.reclaimable,
        object.metadata().unwrap().blocks() * 512
    );
    let retained = f.0.join("retained");
    fs::hard_link(&object, &retained).unwrap();
    assert_eq!(usage::measure(&f.0, &candidates).unwrap().reclaimable, 0);
    apply(&f.0, &candidates).unwrap();
    assert_eq!(fs::read(retained).unwrap(), vec![1; 8192]);
}

#[test]
fn small_nonempty_sizes_do_not_round_down_to_zero() {
    assert_eq!(usage::size(0), "0 B");
    assert_eq!(usage::size(1023), "1023 B");
    assert_eq!(usage::size(1024), "1.00 KiB");
    assert_eq!(usage::size(5 << 20), "5.00 MiB");
    assert_eq!(usage::size(1 << 30), "1.00 GiB");
}

#[test]
fn inventory_only_reports_managed_profiles_and_never_applies_the_plan() {
    let f = Fixture::new();
    let debug = "workers/rust/target/debug";
    let release = "target/desktop-cache/macos/release";
    let removed = f.write(&format!("{debug}/incremental/one.o"));
    let hashed = f.write(&format!("{debug}/deps/test-0123456789abcdef"));
    f.write(&format!("{debug}/deps/test-0123456789abcdef.d"));
    let lib = f.write(&format!("{debug}/deps/libkept.rlib"));
    let bundle = f.write(&format!("{release}/bundle/example.app/package"));
    f.write("tmp/data/project");
    f.write("external/target/debug/deps/libexternal.rlib");
    f.write("dist/release/installer");
    let preview = |mode: &str| {
        let options = parse_options(&["--inventory".into(), mode.into()]).unwrap();
        assert!(options.inventory && !options.apply);
        usage::retained(&f.0, &plan(&f.0, &options).unwrap()).unwrap()
    };
    let warm = preview("--test-binaries");
    let cold = preview("--cold-debug");
    assert_eq!(warm.len(), 2);
    assert!(warm[Path::new(debug)] > 0);
    assert_eq!(cold[Path::new(debug)], 0);
    assert_eq!(warm[Path::new(release)], cold[Path::new(release)]);
    assert!(run(&f.0, vec!["--inventory".into(), "--apply".into()]).is_err());
    assert!(!f.0.join(debug).join(".cargo-lock").exists());
    for path in [removed, hashed, lib, bundle] {
        assert_eq!(fs::read(path).unwrap(), b"fixture");
    }
}

#[cfg(unix)]
#[test]
fn inventory_excludes_planned_aliases_and_counts_each_retained_inode_once() {
    use std::os::unix::fs::{MetadataExt, symlink};
    let f = Fixture::new();
    let other = Fixture::new();
    let keep = f.write("workers/rust/target/debug/example");
    fs::write(&keep, [3; 8192]).unwrap();
    let retained = f.0.join("sdks/rust/target/release");
    let planned = f.0.join("workers/rust/target/debug/incremental");
    for path in [&retained, &planned] {
        fs::create_dir_all(path).unwrap();
        fs::hard_link(&keep, path.join("alias")).unwrap();
    }
    let outside = other.write("unmanaged");
    symlink(&other.0, retained.join("outside")).unwrap();
    let files = plan(&f.0, &Options::default()).unwrap();
    assert_eq!(usage::measure(&f.0, &files).unwrap().reclaimable, 0);
    let inventory = usage::retained(&f.0, &files).unwrap();
    assert_eq!(
        inventory.values().sum::<u64>(),
        keep.metadata().unwrap().blocks() * 512
    );
    assert!(outside.exists());
}
