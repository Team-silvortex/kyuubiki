use std::fs;
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) struct PackageRoot(PathBuf);

pub(super) fn temp_dir(label: &str) -> PackageRoot {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let serial = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "kyuubiki-engine-{label}-{}-{serial}",
            std::process::id()
        ));
        match fs::create_dir(&path) {
            Ok(()) => return PackageRoot(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => panic!("could not create package fixture: {error}"),
        }
    }
}

impl Deref for PackageRoot {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl From<&PackageRoot> for PathBuf {
    fn from(root: &PackageRoot) -> Self {
        root.0.clone()
    }
}

impl AsRef<Path> for PackageRoot {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl Drop for PackageRoot {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0) {
            eprintln!(
                "could not remove package fixture {}: {error}",
                self.0.display()
            );
        }
    }
}

#[test]
fn package_fixture_removes_nested_files_on_scope_exit() {
    let root = temp_dir("fixture-cleanup");
    let path = PathBuf::from(&root);
    fs::create_dir(path.join("package")).unwrap();
    fs::write(path.join("package/manifest.json"), b"{}").unwrap();
    drop(root);
    assert!(!path.exists());
}
