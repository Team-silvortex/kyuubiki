use super::*;

const PROFILE: &str = "workers/rust/target/release";
const NAME: &str = "kyuubiki_fixture";

fn options() -> Options {
    parse_options(&["--superseded".into()]).unwrap()
}

fn fingerprint(profile: &str, hash: &str) -> String {
    format!("{profile}/.fingerprint/kyuubiki-fixture-{hash}")
}

fn library(f: &Fixture, profile: &str, hash: &str, version: &str) -> PathBuf {
    f.write("workers/rust/crates/fixture/src/lib.rs");
    let dir = fingerprint(profile, hash);
    for file in [
        "invoked.timestamp",
        "dep-lib-kyuubiki_fixture",
        "lib-kyuubiki_fixture.json",
    ] {
        f.write(&format!("{dir}/{file}"));
    }
    let marker = f.write(&format!("{dir}/lib-{NAME}"));
    fs::write(marker, "fedcba9876543210").unwrap();
    let dep = f.write(&format!("{profile}/deps/{NAME}-{hash}.d"));
    let lib = f.write(&format!("{profile}/deps/lib{NAME}-{hash}.rlib"));
    let meta = f.write(&format!("{profile}/deps/lib{NAME}-{hash}.rmeta"));
    let mut info = String::new();
    for path in [&dep, &lib, &meta] {
        info.push_str(&format!("{}: crates/fixture/src/lib.rs\n", path.display()));
    }
    info.push_str(&format!("# env-dep:CARGO_PKG_VERSION={version}\n"));
    fs::write(dep, info).unwrap();
    lib
}

#[test]
fn debug_only_pruning_keeps_old_release_builds_and_does_not_lock_them() {
    let f = Fixture::new();
    let debug = "workers/rust/target/debug";
    let old = library(&f, debug, "1111111111111111", "2.9.0");
    let keep = [
        library(&f, debug, "2222222222222222", "2.10.0"),
        library(&f, PROFILE, "1111111111111111", "2.9.0"),
        library(&f, PROFILE, "2222222222222222", "2.10.0"),
        f.write("workers/rust/target/debug/incremental/current/session.o"),
        f.write("apps/frontend/.next/cache/keep"),
    ];
    let args = ["--superseded=debug".into()];
    let opts = parse_options(&args).unwrap();
    let _locks = lock_builds(&f.0, &opts).unwrap();
    assert!(!f.0.join(PROFILE).join(".cargo-lock").exists());
    let candidates = plan(&f.0, &opts).unwrap();
    assert_eq!(candidates.len(), 4);
    assert!(old.exists());
    apply(&f.0, &candidates).unwrap();
    assert!(!old.exists());
    assert!(keep.iter().all(|p| p.exists()));
    assert!(plan(&f.0, &opts).unwrap().is_empty());
    assert_eq!(plan(&f.0, &options()).unwrap().len(), 4);
    for arg in ["--cold-debug", "--test-binaries", "--superseded"] {
        assert!(parse_options(&[arg.into(), args[0].clone()]).is_err());
        assert!(parse_options(&[args[0].clone(), arg.into()]).is_err());
    }
}

#[test]
fn superseded_keeps_each_profiles_latest_variants_and_other_cache_classes() {
    let f = Fixture::new();
    let old = library(&f, PROFILE, "1111111111111111", "2.9.9");
    let keep = [
        library(&f, PROFILE, "2222222222222222", "2.10.0"),
        library(&f, PROFILE, "3333333333333333", "2.10.0"),
        library(&f, PROFILE, "4444444444444444", "99.0.0"),
        library(&f, "workers/rust/target/debug", "1111111111111111", "2.9.9"),
        library(
            &f,
            "target/desktop-cache/macos/release",
            "1111111111111111",
            "2.9.9",
        ),
        f.write("workers/rust/target/release/bundle/macos/app"),
        f.write("workers/rust/target/release/kyuubiki-fixture"),
        f.write("workers/rust/target/debug/incremental/session/data"),
        f.write("apps/frontend/.next/cache/item"),
    ];
    for arg in ["--cold-debug", "--test-binaries"] {
        assert!(parse_options(&[arg.into(), "--superseded".into()]).is_err());
    }
    let candidates = plan(&f.0, &options()).unwrap();
    assert_eq!(candidates.len(), 4);
    assert!(old.exists());
    apply(&f.0, &candidates).unwrap();
    assert!(!old.exists());
    assert!(keep.iter().all(|p| p.exists()));
    assert!(plan(&f.0, &options()).unwrap().is_empty());
}

#[test]
fn failed_builds_unknown_versions_and_extra_files_are_not_upgrade_evidence() {
    let f = Fixture::new();
    library(&f, PROFILE, "1111111111111111", "2.5.0");
    for (hash, version) in [
        ("2222222222222222", "2.8.1-dev"),
        (
            "3333333333333333",
            "2.7.0\n# env-dep:CARGO_PKG_VERSION=2.5.1",
        ),
        ("4444444444444444", "2.7"),
        ("5555555555555555", "99.0.0"),
        ("6666666666666666", "02.9.9"),
        ("7777777777777777", "2.4.0+local"),
    ] {
        library(&f, PROFILE, hash, version);
    }
    let incomplete = library(&f, PROFILE, "8888888888888888", "2.6.0");
    fs::remove_file(incomplete).unwrap();
    library(&f, PROFILE, "9999999999999999", "2.8.0");
    let path = fingerprint(PROFILE, "9999999999999999");
    fs::write(f.0.join(path).join(format!("lib-{NAME}")), "").unwrap();
    library(&f, PROFILE, "aaaaaaaaaaaaaaaa", "2.7.0");
    f.write(&format!(
        "{}/notes",
        fingerprint(PROFILE, "aaaaaaaaaaaaaaaa")
    ));
    assert!(plan(&f.0, &options()).unwrap().is_empty());
}

#[test]
fn shared_cache_does_not_prune_unrelated_worktree_or_unowned_crates() {
    let f = Fixture::new();
    let hash = "1111111111111111";
    library(&f, PROFILE, hash, "2.9.0");
    library(&f, PROFILE, "2222222222222222", "2.10.0");
    let dep = f.0.join(format!("{PROFILE}/deps/{NAME}-{hash}.d"));
    let original = fs::read_to_string(&dep).unwrap();
    let unrelated = original.replace(": crates/", ": another-checkout/crates/");
    fs::write(&dep, unrelated).unwrap();
    assert!(plan(&f.0, &options()).unwrap().is_empty());
    fs::write(&dep, original).unwrap();
    fs::remove_file(f.0.join("workers/rust/crates/fixture/src/lib.rs")).unwrap();
    assert!(plan(&f.0, &options()).unwrap().is_empty());
}

#[test]
fn release_lock_and_changes_to_a_fingerprint_block_removal() {
    let f = Fixture::new();
    let old = library(&f, PROFILE, "aaaaaaaaaaaaaaaa", "2.3.0");
    library(&f, PROFILE, "bbbbbbbbbbbbbbbb", "2.4.0");
    let lock = File::create(f.0.join(PROFILE).join(".cargo-lock")).unwrap();
    lock.try_lock_exclusive().unwrap();
    let error = run(&f.0, vec!["--superseded".into(), "--apply".into()]).unwrap_err();
    assert!(error.contains("in use"), "{error}");
    drop(lock);
    let candidates = plan(&f.0, &options()).unwrap();
    let extra = f.write(&format!(
        "{}/notes",
        fingerprint(PROFILE, "aaaaaaaaaaaaaaaa")
    ));
    assert!(apply(&f.0, &candidates).is_err());
    assert!(old.exists() && extra.exists());
    assert!(plan(&f.0, &options()).unwrap().is_empty());
}

#[test]
fn tracked_release_artifacts_are_not_removed() {
    let f = Fixture::new();
    let old = library(&f, PROFILE, "aaaaaaaaaaaaaaaa", "2.1.0");
    library(&f, PROFILE, "bbbbbbbbbbbbbbbb", "2.2.0");
    assert!(
        Command::new("git")
            .current_dir(&f.0)
            .args(["init", "-q"])
            .status()
            .unwrap()
            .success()
    );
    assert!(
        Command::new("git")
            .current_dir(&f.0)
            .args(["add", "-f", "--"])
            .arg(&old)
            .status()
            .unwrap()
            .success()
    );
    let error = run(&f.0, vec!["--superseded".into(), "--apply".into()]).unwrap_err();
    assert!(error.contains("tracked files"), "{error}");
    assert!(old.exists());
}

#[test]
fn inventory_counts_only_retained_verified_release_libraries() {
    let f = Fixture::new();
    let desktop = "target/desktop-cache/macos/release";
    let hash = "1111111111111111";
    let unversioned = library(&f, PROFILE, hash, "3.1.0");
    let info = f.0.join(format!("{PROFILE}/deps/{NAME}-{hash}.d"));
    let contents = fs::read_to_string(&info).unwrap();
    fs::write(&info, contents.split_once("# env-dep").unwrap().0).unwrap();
    let desktop_lib = library(&f, desktop, hash, env!("CARGO_PKG_VERSION"));
    let info = f.0.join(format!("{desktop}/deps/{NAME}-{hash}.d"));
    let local = f.0.join("workers/rust/crates/fixture/src/lib.rs");
    let contents = fs::read_to_string(&info).unwrap();
    fs::write(
        &info,
        contents.replace("crates/fixture/src/lib.rs", &local.to_string_lossy()),
    )
    .unwrap();

    let other = library(&f, PROFILE, "2222222222222222", "3.1.0");
    let info =
        f.0.join(format!("{PROFILE}/deps/{NAME}-2222222222222222.d"));
    let contents = fs::read_to_string(&info).unwrap();
    fs::write(&info, contents.replace(": crates/", ": /external/crates/")).unwrap();
    let extra = library(&f, PROFILE, "3333333333333333", "3.0.0");
    f.write(&format!(
        "{}/extra",
        fingerprint(PROFILE, "3333333333333333")
    ));
    let keep = [
        other,
        extra,
        library(&f, "workers/rust/target/debug", hash, "3.0.0"),
        library(&f, PROFILE, "4444444444444444", "99.0.0"),
        library(&f, PROFILE, "5555555555555555", "malformed"),
        f.write(&format!("{PROFILE}/deps/libserde-{hash}.rlib")),
        f.write(&format!("{PROFILE}/deps/{NAME}-{hash}")),
        f.write(&format!(
            "{desktop}/bundle/macos/Workbench.app/Contents/test"
        )),
        f.write(&format!("{desktop}/build/fixture/out/output")),
        f.write("apps/frontend/.next/cache/keep"),
        f.write("workers/rust/target/release/kyuubiki-cli"),
    ];
    assert!(plan(&f.0, &options()).unwrap().is_empty());
    run(&f.0, vec!["--inventory".into()]).unwrap();
    let (count, measured) = usage::retained_release_libraries(&f.0, &[]).unwrap();
    assert_eq!(count, 2);
    assert!(measured.logical > 0);
    assert!(unversioned.exists() && desktop_lib.exists());
    assert!(keep.iter().all(|p| p.exists()));
    assert!(!f.0.join(PROFILE).join(".cargo-lock").exists());
}

#[test]
fn release_estimate_does_not_double_count_the_superseded_plan() {
    let f = Fixture::new();
    let previous = library(&f, PROFILE, "1111111111111111", "2.9.0");
    let current = library(&f, PROFILE, "2222222222222222", "2.10.0");
    let plan = plan(&f.0, &options()).unwrap();
    let (all, before) = usage::retained_release_libraries(&f.0, &[]).unwrap();
    let (kept, after) = usage::retained_release_libraries(&f.0, &plan).unwrap();
    assert_eq!((all, kept), (2, 1));
    assert_eq!(
        before.logical - after.logical,
        usage::measure(&f.0, &plan).unwrap().logical
    );
    assert!(previous.exists() && current.exists());
}
