use super::*;
use std::cell::RefCell;

fn change(store: &dyn Store, action: Change) -> Result<Status> {
    let mut session = session::Session::new();
    session.change("isolated", store, action, false)
}

#[derive(Default)]
struct Memory(RefCell<Option<Vec<u8>>>);

impl Store for Memory {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
        Ok(self.0.borrow().clone().map(Zeroizing::new))
    }

    fn save(&self, bytes: &[u8]) -> Result<()> {
        self.0.replace(Some(bytes.to_vec()));
        Ok(())
    }

    fn remove(&self) -> Result<()> {
        self.0.replace(None);
        Ok(())
    }
}

// No user binding, remote endpoint or real credential is used. The two
// processes share only a random test namespace and a public revision.
#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
#[test]
#[ignore = "opt in on a desktop with a native credential store; creates and removes one synthetic item"]
fn native_synthetic_credential_survives_another_process() {
    const TEST_ID: &str = "KYUUBIKI_SYNTHETIC_ITEM_ID";
    const REVISION: &str = "KYUUBIKI_SYNTHETIC_ITEM_REVISION";
    const FIRST: &str = "synthetic-byok-test-only-first";
    const SECOND: &str = "synthetic-byok-test-only-replacement";
    let child = std::env::var(TEST_ID).ok();
    let id = child
        .as_deref()
        .map(|s| Uuid::parse_str(s).unwrap())
        .unwrap_or_else(Uuid::new_v4);
    let service = format!("com.kyuubiki.test.byok.{}", id.simple());
    let binding = Binding {
        protocol: "chat".into(),
        endpoint: format!("https://{}.invalid/v1/chat/completions", id.simple()),
    };
    #[cfg(target_os = "linux")]
    let entry = linux::open(&service, &binding.account().unwrap()).unwrap();
    #[cfg(not(target_os = "linux"))]
    let entry = keyring::Entry::new(&service, &binding.account().unwrap()).unwrap();
    if child.is_some() {
        let revision = std::env::var(REVISION).unwrap();
        assert!(selected(&entry, &revision).unwrap().secret() == FIRST);
        change(&entry, save(Some(&revision), SECOND)).unwrap();
        return;
    }

    assert!(entry.read().unwrap().is_none());
    let revision = change(&entry, save(None, FIRST)).unwrap().revision.unwrap();
    struct Cleanup(keyring::Entry);
    impl Drop for Cleanup {
        fn drop(&mut self) {
            let _ = self.0.remove();
        }
    }
    let cleanup = Cleanup(entry);
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "model_credential::tests::native_synthetic_credential_survives_another_process",
            "--ignored",
        ])
        .env(TEST_ID, id.simple().to_string())
        .env(REVISION, &revision)
        .status()
        .unwrap();
    assert!(status.success());
    let entry = &cleanup.0;
    let latest = change(entry, Change::Status {}).unwrap().revision.unwrap();
    assert_ne!(revision, latest);
    assert!(selected(entry, &revision).is_err());
    assert!(selected(entry, &latest).unwrap().secret() == SECOND);
    change(entry, Change::Delete { expected: latest }).unwrap();
    assert!(entry.read().unwrap().is_none());
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
#[test]
fn keyring_entry_roundtrip_uses_an_isolated_backend() {
    #[cfg(target_os = "linux")]
    let entry = linux::deferred(|| {
        use keyring::api::CredentialStoreApi;
        keyring::mock::Store::new()?.build("isolated", "test", None)
    });
    #[cfg(not(target_os = "linux"))]
    let entry =
        keyring::Entry::new_with_credential(Box::<keyring::mock::MockCredential>::default());
    let saved = change(&entry, save(None, "synthetic"))
        .unwrap()
        .revision
        .unwrap();
    assert_eq!(selected(&entry, &saved).unwrap().secret(), "synthetic");
    change(&entry, Change::Delete { expected: saved }).unwrap();
    assert!(entry.read().unwrap().is_none());
}

fn save(expected: Option<&str>, token: &str) -> Change {
    Change::Save {
        expected: expected.map(str::to_owned),
        token: token.to_owned(),
    }
}

#[test]
fn saved_reference_survives_reopen_but_not_rotation_or_removal() {
    let disk = Memory::default();
    assert!(change(&disk, Change::Status {}).unwrap().revision.is_none());
    let first = change(&disk, save(None, "fixture-credential"))
        .unwrap()
        .revision
        .unwrap();
    let reopened = Memory(disk.0);
    let status = change(&reopened, Change::Status {}).unwrap();
    assert_eq!(
        serde_json::to_value(status).unwrap(),
        serde_json::json!({"revision":first})
    );
    assert_eq!(
        selected(&reopened, &first).unwrap().secret(),
        "fixture-credential"
    );
    assert!(change(&reopened, save(None, "other")).is_err());
    let second = change(&reopened, save(Some(&first), "replacement"))
        .unwrap()
        .revision
        .unwrap();
    assert_ne!(first, second);
    assert!(selected(&reopened, &first).is_err());
    assert!(
        change(
            &reopened,
            Change::Delete {
                expected: first.clone()
            }
        )
        .is_err()
    );
    assert!(change(&reopened, save(Some(&first), "other")).is_err());
    assert_eq!(
        selected(&reopened, &second).unwrap().secret(),
        "replacement"
    );
    assert!(
        change(
            &reopened,
            Change::Delete {
                expected: second.clone()
            }
        )
        .unwrap()
        .revision
        .is_none()
    );
    assert!(selected(&reopened, &second).is_err());
    assert!(reopened.0.borrow().is_none());
}

#[test]
fn rejects_bad_input_and_corrupted_entries_without_overwriting_them() {
    let disk = Memory::default();
    for key in ["", "line\nbreak", "two words", &"s".repeat(KEY_LIMIT + 1)] {
        assert!(change(&disk, save(None, key)).is_err());
    }
    assert!(disk.0.borrow().is_none());
    disk.0.replace(Some(vec![255; 64]));
    assert!(matches!(
        change(&disk, Change::Status {}),
        Err("credential_record")
    ));
    assert!(change(&disk, save(None, "replace")).is_err());
    assert_eq!(disk.0.borrow().as_deref(), Some([255; 64].as_slice()));
}

#[test]
#[cfg(target_os = "macos")]
fn native_failures_distinguish_needed_interaction_without_platform_detail() {
    for (code, expected) in [
        (-128, "credential_denied"),
        (-25293, "credential_denied"),
        (-25307, "credential_no_store"),
        (-25308, "credential_interaction"),
        (-50, UNAVAILABLE),
    ] {
        let source = security_framework::base::Error::from_code(code);
        assert_eq!(
            storage_failure(keyring::Error::PlatformFailure(Box::new(source))),
            expected
        );
    }
    let source = std::io::Error::other("private storage path");
    assert_eq!(
        storage_failure(keyring::Error::NoStorageAccess(Box::new(source))),
        "credential_inaccessible"
    );
}

#[test]
fn binds_to_exact_https_path_host_port_and_protocol() {
    let account = |p: &str, u: &str| {
        Binding {
            protocol: p.into(),
            endpoint: u.into(),
        }
        .account()
    };
    let root = "https://model.example/v1/chat/completions";
    let id = account("chat", root).unwrap();
    assert!(!id.contains("model.example"));
    assert_ne!(
        id,
        account("responses", "https://model.example/v1/responses").unwrap()
    );
    for url in [
        "https://other.example/v1/chat/completions",
        "https://model.example:444/v1/chat/completions",
        "https://model.example/v2/chat/completions",
    ] {
        assert_ne!(id, account("chat", url).unwrap());
    }
    for url in [
        "http://127.0.0.1/v1/chat/completions",
        "https://name@model.example/v1/chat/completions",
        "https://model.example/v1/chat/completions#path",
        "https://model.example/v1/chat/completions?x=1",
        "https://model.example/v1/misc",
        "https://model.example/v1/../chat/completions",
    ] {
        assert!(account("chat", url).is_err());
    }
    assert!(account("responses", root).is_err());
    assert!(account("unknown", root).is_err());
}

#[test]
fn ipc_rejects_other_fields_and_never_offers_token_readback() {
    for action in [
        r#"{"action":"read"}"#,
        r#"{"action":"status","reveal":true}"#,
        r#"{"action":"delete"}"#,
    ] {
        assert!(serde_json::from_str::<Change>(action).is_err());
    }
}
