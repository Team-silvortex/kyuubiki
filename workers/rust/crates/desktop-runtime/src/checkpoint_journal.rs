use fs2::FileExt;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

const FILE: &str = "desktop-checkpoint-recovery.json";
const MAX_ENTRIES: usize = 64;
const MAX_BYTES: u64 = 64 * 1024;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct CheckpointIntent {
    pub key: String,
    pub scope: String,
    pub operation: String,
    pub parent_id: String,
    pub request_id: String,
    pub created_at: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    version: u8,
    pending: Vec<CheckpointIntent>,
    // Stored under the pending entry's lock, never returned by list/reserve.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    receipts: Vec<ReceiptBinding>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ReceiptBinding {
    key: String,
    digest: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointReservation {
    pub intent: CheckpointIntent,
    pub is_new: bool,
}

// A study owns only the metadata it reserved during this visit. A later
// ordinary Workbench can reconcile it even if this process never returns.
#[derive(Default)]
pub struct StudyCheckpoints(std::sync::Mutex<Vec<CheckpointIntent>>);

#[derive(Deserialize)]
#[serde(tag = "action", deny_unknown_fields, rename_all_fields = "camelCase")]
pub enum StudyCheckpointRequest {
    #[serde(rename = "list_checkpoint_intents")]
    List {},
    #[serde(rename = "reserve_checkpoint_intent")]
    Reserve { payload: CheckpointIntent },
    #[serde(rename = "bind_checkpoint_receipt")]
    Bind {
        payload: CheckpointIntent,
        digest: String,
    },
    #[serde(rename = "remove_checkpoint_intent")]
    Remove { key: String, request_id: String },
}

impl StudyCheckpoints {
    pub fn execute(&self, request: StudyCheckpointRequest) -> Result<serde_json::Value, String> {
        self.apply(request, &Store::open(super::desktop_preferences_dir()?)?)
    }

    fn apply(
        &self,
        request: StudyCheckpointRequest,
        store: &Store,
    ) -> Result<serde_json::Value, String> {
        let mut owned = self.0.try_lock().map_err(|_| "checkpoint:journal_busy")?;
        // Store holds the process-shared file lock through selection and mutation.
        let journal = store.snapshot()?;
        owned.retain(|item| journal.pending.contains(item));
        match request {
            StudyCheckpointRequest::List {} => serde_json::to_value(&*owned),
            StudyCheckpointRequest::Reserve { payload } => {
                let reservation = store.reserve_pending(payload, journal)?;
                if reservation.is_new {
                    owned.push(reservation.intent.clone());
                } else if !owned.contains(&reservation.intent) {
                    return Err("checkpoint:journal_busy".into());
                }
                serde_json::to_value(reservation)
            }
            StudyCheckpointRequest::Bind { payload, digest } => {
                if !owned.contains(&payload) {
                    return Err("checkpoint:journal_unavailable".into());
                }
                store.bind(&payload, digest, journal)?;
                return Ok(serde_json::Value::Null);
            }
            StudyCheckpointRequest::Remove { key, request_id } => {
                let Some(index) = owned
                    .iter()
                    .position(|item| item.key == key && item.request_id == request_id)
                else {
                    return Err("checkpoint:journal_unavailable".into());
                };
                store.remove_pending(&key, &request_id, journal)?;
                owned.remove(index);
                return Ok(serde_json::Value::Null);
            }
        }
        .map_err(|_| "checkpoint:journal_corrupt".into())
    }
}

fn valid_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|v| v.is_ascii_digit() || (b'a'..=b'f').contains(&v))
}

impl CheckpointIntent {
    fn validate(&self) -> Result<(), String> {
        if !valid_digest(&self.key)
            || !valid_digest(&self.scope)
            || !matches!(self.operation.as_str(), "model" | "version")
            || self.parent_id.is_empty()
            || self.parent_id.len() > 128
            || !valid_request_id(&self.request_id)
            || self.created_at > 8_640_000_000_000_000
        {
            return Err("checkpoint:journal_corrupt".into());
        }
        Ok(())
    }
}

fn valid_request_id(value: &str) -> bool {
    (16..=128).contains(&value.len())
        && value
            .bytes()
            .all(|v| v.is_ascii_alphanumeric() || v == b'-' || v == b'_')
}

pub fn list_checkpoint_intents() -> Result<Vec<CheckpointIntent>, String> {
    Store::open(super::desktop_preferences_dir()?)?.read()
}

pub fn reserve_checkpoint_intent(
    intent: CheckpointIntent,
) -> Result<CheckpointReservation, String> {
    intent.validate()?;
    Store::open(super::desktop_preferences_dir()?)?.reserve(intent)
}

pub fn bind_checkpoint_receipt(intent: CheckpointIntent, digest: String) -> Result<(), String> {
    let store = Store::open(super::desktop_preferences_dir()?)?;
    store.bind(&intent, digest, store.snapshot()?)
}

pub fn remove_checkpoint_intent(key: String, request_id: String) -> Result<(), String> {
    if key.len() != 64 || !valid_request_id(&request_id) {
        return Err("checkpoint:invalid_recovery_key".into());
    }
    Store::open(super::desktop_preferences_dir()?)?.remove(&key, &request_id)
}

struct Store {
    root: PathBuf,
    lock: File,
}

impl Drop for Store {
    fn drop(&mut self) {
        // Closing one descriptor need not release the lock if another copy is still open.
        let _ = FileExt::unlock(&self.lock);
    }
}

fn regular(path: &Path, directory: bool) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(meta)
            if !meta.file_type().is_symlink()
                && if directory {
                    meta.is_dir()
                } else {
                    meta.is_file()
                } =>
        {
            Ok(())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        _ => Err("checkpoint:journal_unsafe_path".into()),
    }
}

fn private_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    options
}

impl Store {
    fn open(root: PathBuf) -> Result<Self, String> {
        regular(&root, true)?;
        fs::create_dir_all(&root).map_err(|_| "checkpoint:journal_unavailable")?;
        let lock_path = root.join("desktop-checkpoint-recovery.lock");
        regular(&lock_path, false)?;
        let file = private_options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(lock_path)
            .map_err(|_| "checkpoint:journal_unavailable")?;
        if !file
            .metadata()
            .map_err(|_| "checkpoint:journal_unavailable")?
            .is_file()
        {
            return Err("checkpoint:journal_unsafe_path".into());
        }
        file.try_lock_exclusive()
            .map_err(|_| "checkpoint:journal_busy")?;
        Ok(Self { root, lock: file })
    }

    fn read(&self) -> Result<Vec<CheckpointIntent>, String> {
        Ok(self.snapshot()?.pending)
    }

    fn snapshot(&self) -> Result<Journal, String> {
        let path = self.root.join(FILE);
        regular(&path, false)?;
        let file = match private_options().read(true).open(path) {
            Ok(file) => file,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Journal {
                    version: 1,
                    pending: Vec::new(),
                    receipts: Vec::new(),
                });
            }
            Err(_) => return Err("checkpoint:journal_unavailable".into()),
        };
        if !file
            .metadata()
            .map_err(|_| "checkpoint:journal_unavailable")?
            .is_file()
        {
            return Err("checkpoint:journal_unsafe_path".into());
        }
        let mut bytes = Vec::new();
        file.take(MAX_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| "checkpoint:journal_unavailable")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("checkpoint:journal_corrupt".into());
        }
        let journal: Journal =
            serde_json::from_slice(&bytes).map_err(|_| "checkpoint:journal_corrupt")?;
        let required_version = if journal.receipts.is_empty() { 1 } else { 2 };
        if journal.version != required_version || journal.pending.len() > MAX_ENTRIES {
            return Err("checkpoint:journal_corrupt".into());
        }
        let mut keys = HashSet::new();
        for intent in &journal.pending {
            intent.validate()?;
            if !keys.insert(&intent.key) {
                return Err("checkpoint:journal_corrupt".into());
            }
        }
        for binding in &journal.receipts {
            // A binding with no pending owner, or two bindings for one slot, is corrupt.
            if !keys.remove(&binding.key) || !valid_digest(&binding.digest) {
                return Err("checkpoint:journal_corrupt".into());
            }
        }
        Ok(journal)
    }

    fn bind(
        &self,
        intent: &CheckpointIntent,
        digest: String,
        mut journal: Journal,
    ) -> Result<(), String> {
        intent.validate()?;
        if !valid_digest(&digest) {
            return Err("checkpoint:journal_corrupt".into());
        }
        if !journal.pending.contains(intent) {
            return Err("checkpoint:pending_not_found".into());
        }
        if let Some(bound) = journal
            .receipts
            .iter()
            .find(|receipt| receipt.key == intent.key)
        {
            return if bound.digest == digest {
                Ok(())
            } else {
                Err("checkpoint:receipt_changed".into())
            };
        }
        journal.receipts.push(ReceiptBinding {
            key: intent.key.clone(),
            digest,
        });
        self.write(journal)
    }

    fn reserve(&self, intent: CheckpointIntent) -> Result<CheckpointReservation, String> {
        self.reserve_pending(intent, self.snapshot()?)
    }

    fn reserve_pending(
        &self,
        intent: CheckpointIntent,
        mut journal: Journal,
    ) -> Result<CheckpointReservation, String> {
        intent.validate()?;
        let pending = &mut journal.pending;
        if let Some(existing) = pending.iter().find(|entry| entry.key == intent.key) {
            if existing.scope != intent.scope
                || existing.operation != intent.operation
                || existing.parent_id != intent.parent_id
            {
                return Err("checkpoint:journal_corrupt".into());
            }
            return Ok(CheckpointReservation {
                intent: existing.clone(),
                is_new: false,
            });
        }
        if pending.len() >= MAX_ENTRIES {
            return Err("checkpoint:recovery_capacity_reached".into());
        }
        pending.push(intent.clone());
        self.write(journal)?;
        Ok(CheckpointReservation {
            intent,
            is_new: true,
        })
    }

    fn remove(&self, key: &str, id: &str) -> Result<(), String> {
        self.remove_pending(key, id, self.snapshot()?)
    }

    fn remove_pending(&self, key: &str, id: &str, mut journal: Journal) -> Result<(), String> {
        let pending = &mut journal.pending;
        let count = pending.len();
        pending.retain(|entry| entry.key != key || entry.request_id != id);
        if pending.len() != count {
            journal.receipts.retain(|receipt| receipt.key != key);
            self.write(journal)?;
        }
        Ok(())
    }

    fn write(&self, mut journal: Journal) -> Result<(), String> {
        let path = self.root.join(FILE);
        regular(&path, false)?;
        // A single locked staging name bounds residue even if the process dies.
        let staging = self.root.join("desktop-checkpoint-recovery.pending");
        regular(&staging, false)?;
        match fs::remove_file(&staging) {
            Ok(()) => (),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("checkpoint:journal_unavailable".into()),
        }
        journal.version = if journal.receipts.is_empty() { 1 } else { 2 };
        let bytes = serde_json::to_vec(&journal).map_err(|_| "checkpoint:journal_corrupt")?;
        if bytes.len() as u64 > MAX_BYTES {
            return Err("checkpoint:journal_corrupt".into());
        }
        let result = (|| {
            let mut file = private_options()
                .write(true)
                .create_new(true)
                .open(&staging)?;
            file.write_all(&bytes)?;
            file.sync_all()?;
            drop(file);
            fs::rename(&staging, path)?;
            #[cfg(unix)]
            File::open(&self.root)?.sync_all()?;
            Ok::<_, std::io::Error>(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(staging);
        }
        result.map_err(|_| "checkpoint:journal_unavailable".into())
    }
}

#[cfg(test)]
#[path = "checkpoint_journal_tests.rs"]
mod tests;
