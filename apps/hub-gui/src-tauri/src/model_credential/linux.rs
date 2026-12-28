use super::{Result, Store, storage_failure};
use keyring_core::{Entry, api::CredentialStoreApi};
use std::{cell::LazyCell, collections::HashMap};
use zeroize::Zeroizing;

pub(super) fn open(service: &str, account: &str) -> keyring_core::Result<Entry> {
    // Match the exact service, username and target written by keyring 3.
    let store = dbus_secret_service_keyring_store::Store::new()?;
    store.build(
        service,
        account,
        Some(&HashMap::from([("target", "default")])),
    )
}

// Opening the synchronous Secret Service store connects to the bus. Cached
// sessions must not open it, and a read/replace must use the same connection.
pub(super) fn deferred(open: impl FnOnce() -> keyring_core::Result<Entry>) -> impl Store {
    Deferred(LazyCell::new(move || open().map_err(storage_failure)))
}

struct Deferred<F: FnOnce() -> Result<Entry>>(LazyCell<Result<Entry>, F>);

impl<F: FnOnce() -> Result<Entry>> Store for Deferred<F> {
    fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
        self.0.as_ref().map_err(|e| *e)?.read()
    }

    fn save(&self, bytes: &[u8]) -> Result<()> {
        self.0.as_ref().map_err(|e| *e)?.save(bytes)
    }

    fn remove(&self) -> Result<()> {
        self.0.as_ref().map_err(|e| *e)?.remove()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    #[test]
    fn bus_is_lazy_and_connection_failure_is_not_a_missing_record() {
        let attempts = Cell::new(0);
        let store = deferred(|| {
            attempts.set(attempts.get() + 1);
            Err(keyring_core::Error::NoStorageAccess(Box::new(
                std::io::Error::other("test store offline"),
            )))
        });
        assert_eq!(attempts.get(), 0);
        assert_eq!(store.read().unwrap_err(), "credential_inaccessible");
        assert_eq!(store.remove().unwrap_err(), "credential_inaccessible");
        assert_eq!(attempts.get(), 1);
    }
}
