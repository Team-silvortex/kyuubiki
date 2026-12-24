use super::{
    Intent, Platform, RuntimeActivationRecord, RuntimeUpdateLock, activate_version,
    copy_manifest_files, data, ensure_store, latest_activation, next_generation, reject_symlink,
    runtime_store_root, verify_payload,
};
use std::fs;
use std::path::Path;

pub fn install_runtime_payload_with_data(
    source: &Path,
    verification: &Path,
    expected: &str,
) -> Result<RuntimeActivationRecord, String> {
    install_in(
        source,
        &runtime_store_root()?,
        Platform::current(),
        Some((verification, expected)),
    )
}

pub(crate) fn install_runtime_payload_into(
    source: &Path,
    store: &Path,
    platform: Platform,
) -> Result<RuntimeActivationRecord, String> {
    install_in(source, store, platform, None)
}

pub(crate) fn install_in(
    source: &Path,
    store: &Path,
    platform: Platform,
    approval: Option<(&Path, &str)>,
) -> Result<RuntimeActivationRecord, String> {
    let approval = approval.map(|(verification, expected)| data::Approval {
        verification,
        expected,
    });
    ensure_store(store)?;
    let _lock = RuntimeUpdateLock::acquire(store)?;
    reject_symlink(source, "runtime payload source")?;
    let manifest = verify_payload(source, Some(platform))?;
    let target = store.join("versions").join(&manifest.version);
    // An unreviewed existing database must not even cause payload promotion.
    // The activation boundary checks the actual installed files again under the lock.
    if approval.is_none() {
        data::authorize(
            source,
            store,
            &manifest,
            latest_activation(store)?.as_ref(),
            None,
        )?;
    }
    reject_symlink(&target, "runtime payload version target")?;
    let staging = if target.exists() {
        None
    } else {
        let path =
            store
                .join("staging")
                .join(format!("{}-{}", manifest.version, next_generation(store)?));
        reject_symlink(&path, "runtime payload staging target")?;
        if path.exists() {
            fs::remove_dir_all(&path)
                .map_err(|error| format!("failed to clear {}: {error}", path.display()))?;
        }
        if let Err(error) = copy_manifest_files(source, &path, &manifest) {
            let _ = fs::remove_dir_all(&path);
            return Err(error);
        }
        Some(path)
    };
    let result = activate_version(
        store,
        &manifest.version,
        platform,
        Intent::Install {
            expected: &manifest,
            staging: staging.as_deref(),
            approval,
        },
    );
    if result.is_err()
        && let Some(path) = staging
    {
        let _ = fs::remove_dir_all(path);
    }
    result
}
