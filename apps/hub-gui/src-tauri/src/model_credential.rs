//! Native Hub BYOK. Nothing exposing the stored secret is registered as IPC.
#[cfg(target_os = "linux")]
use keyring_core as keyring;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use url::Url;
use uuid::Uuid;
use zeroize::Zeroizing;

#[cfg(target_os = "linux")]
mod linux;
mod request;
mod session;
#[cfg(test)]
mod tests;

type Result<T> = std::result::Result<T, &'static str>;
const UNAVAILABLE: &str = "credential_unavailable";
const CHANGED: &str = "credential_changed";
const INVALID: &str = "credential_invalid";
const SERVICE: &str = "com.kyuubiki.hub.model.v1";
const REV_LEN: usize = 32;
// Leave room for the revision within the Windows generic credential blob.
const KEY_LIMIT: usize = 2400;

// Platform credential stores may not support concurrent access. Never hold this
// across a network call, and never hold up Tauri's UI thread for an OS prompt.
static ACCESS: Mutex<session::Session> = Mutex::new(session::Session::new());

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Binding {
    protocol: String,
    endpoint: String,
}

impl Binding {
    fn account(&self) -> Result<String> {
        let url = Url::parse(&self.endpoint).map_err(|_| INVALID)?;
        let suffix = match self.protocol.as_str() {
            "chat" => "/chat/completions",
            "responses" => "/responses",
            "ollama" => "/api/chat",
            _ => return Err(INVALID),
        };
        if self.endpoint.len() > 1024
            || url.as_str() != self.endpoint
            || url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || !url.path().ends_with(suffix)
        {
            return Err(INVALID);
        }
        let digest = Sha256::digest(self.endpoint.as_bytes());
        Ok(format!("{}:{digest:x}", self.protocol))
    }
}

trait Store {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>>;
    fn save(&self, bytes: &[u8]) -> Result<()>;
    fn remove(&self) -> Result<()>;
}

// Project only a bounded recovery hint. Never forward the platform error,
// which may describe the account or the backing store.
#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
fn storage_failure(error: keyring::Error) -> &'static str {
    #[cfg(target_os = "macos")]
    if let keyring::Error::PlatformFailure(source) | keyring::Error::NoStorageAccess(source) =
        &error
        && let Some(error) = source.downcast_ref::<security_framework::base::Error>()
    {
        match error.code() {
            -128 | -25293 => return "credential_denied",
            -25307 => return "credential_no_store",
            -25308 => return "credential_interaction",
            _ => {}
        }
    }
    match error {
        keyring::Error::NoStorageAccess(_) => "credential_inaccessible",
        _ => UNAVAILABLE,
    }
}

#[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
impl Store for keyring::Entry {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
        match self.get_secret() {
            Ok(bytes) => Ok(Some(Zeroizing::new(bytes))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(storage_failure(error)),
        }
    }

    fn save(&self, bytes: &[u8]) -> Result<()> {
        self.set_secret(bytes).map_err(storage_failure)
    }

    fn remove(&self) -> Result<()> {
        self.delete_credential().map_err(storage_failure)
    }
}

fn with_store<T>(
    binding: &Binding,
    operation: impl FnOnce(&mut session::Session, &str, &dyn Store) -> Result<T>,
) -> Result<T> {
    let account = binding.account()?;
    let mut session = ACCESS.lock().map_err(|_| UNAVAILABLE)?;
    session.bind(&account);
    #[cfg(any(target_os = "macos", target_os = "linux", target_os = "windows"))]
    {
        #[cfg(target_os = "linux")]
        let entry = linux::deferred(|| linux::open(SERVICE, &account));
        #[cfg(not(target_os = "linux"))]
        let entry = keyring::Entry::new(SERVICE, &account).map_err(storage_failure)?;
        let value = operation(&mut session, &account, &entry);
        session.arm_timer();
        value
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = (account, operation, SERVICE);
        Err(UNAVAILABLE)
    }
}

fn valid_key(bytes: &[u8]) -> bool {
    !bytes.is_empty() && bytes.len() <= KEY_LIMIT && bytes.iter().all(u8::is_ascii_graphic)
}

struct Record(Zeroizing<Vec<u8>>);

impl Record {
    fn read(store: &dyn Store) -> Result<Option<Self>> {
        let Some(bytes) = store.read()? else {
            return Ok(None);
        };
        if bytes.len() <= REV_LEN
            || !bytes[..REV_LEN].iter().all(u8::is_ascii_hexdigit)
            || !valid_key(&bytes[REV_LEN..])
        {
            return Err("credential_record");
        }
        Ok(Some(Self(bytes)))
    }

    fn revision(&self) -> &str {
        // The fixed-width ASCII prefix is random, not a token fingerprint.
        std::str::from_utf8(&self.0[..REV_LEN]).expect("validated revision")
    }

    fn secret(&self) -> &str {
        std::str::from_utf8(&self.0[REV_LEN..]).expect("validated secret")
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum Change {
    Status {},
    Save {
        expected: Option<String>,
        token: String,
    },
    Delete {
        expected: String,
    },
}

#[derive(Serialize)]
pub(crate) struct Status {
    revision: Option<String>,
}

fn apply_change(store: &dyn Store, action: Change) -> Result<Option<Record>> {
    let current = Record::read(store)?;
    let revision = current.as_ref().map(Record::revision);
    match action {
        Change::Status {} => Ok(current),
        Change::Save { expected, token } => {
            let token = Zeroizing::new(token);
            if revision != expected.as_deref() {
                return Err(CHANGED);
            }
            if !valid_key(token.as_bytes()) {
                return Err(INVALID);
            }
            let revision = Uuid::new_v4().simple().to_string();
            let mut bytes = Zeroizing::new(Vec::with_capacity(REV_LEN + token.len()));
            bytes.extend_from_slice(revision.as_bytes());
            bytes.extend_from_slice(token.as_bytes());
            store.save(&bytes)?;
            Ok(Some(Record(bytes)))
        }
        Change::Delete { expected } => {
            if revision != Some(expected.as_str()) {
                return Err(CHANGED);
            }
            store.remove()?;
            Ok(None)
        }
    }
}

fn selected(store: &dyn Store, revision: &str) -> Result<Record> {
    Record::read(store)?
        .filter(|r| r.revision() == revision)
        .ok_or(CHANGED)
}

#[tauri::command]
pub(crate) async fn model_credential(
    binding: Binding,
    action: Change,
    resume: Option<bool>,
) -> Result<Status> {
    tauri::async_runtime::spawn_blocking(move || {
        with_store(&binding, |session, account, store| {
            session.change(account, store, action, resume.unwrap_or(false))
        })
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

#[tauri::command]
pub(crate) async fn model_completion(
    binding: Binding,
    revision: String,
    body: String,
    webview: tauri::Webview,
    progress: Option<tauri::ipc::JavaScriptChannelId>,
) -> Result<request::Reply> {
    let progress = progress.map(|id| id.channel_on(webview));
    tauri::async_runtime::spawn_blocking(move || {
        request::validate(&binding.protocol, &body)?;
        let notify = |stage: &'static str| {
            if let Some(channel) = &progress {
                let _ = channel.send(stage);
            }
        };
        notify("connection");
        let saved = with_store(&binding, |session, account, store| {
            session.select(account, store, &revision)
        })?;
        notify("request");
        let reply = request::send(&binding.endpoint, saved.secret(), &body, || {
            notify("response")
        });
        if matches!(&reply, Ok(r) if matches!(r.status, 401 | 403))
            && let Ok(mut session) = ACCESS.lock()
        {
            session.reject(&saved);
        }
        reply
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}
