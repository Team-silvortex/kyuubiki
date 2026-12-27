//! One short-lived native unlock, not a second credential store. The random
//! revision is the only part of a saved record that crosses IPC.
use super::{ACCESS, CHANGED, Change, Record, Result, Status, Store, apply_change, selected};
use std::{
    sync::Arc,
    time::{Duration, Instant},
};

const IDLE: Duration = Duration::from_secs(15 * 60);
const MAX_AGE: Duration = Duration::from_secs(60 * 60);

struct Unlock {
    account: String,
    record: Arc<Record>,
    until: Instant,
    hard_stop: Instant,
}

pub(super) struct Session {
    unlock: Option<Unlock>,
    timer_running: bool,
}

impl Session {
    pub(super) const fn new() -> Self {
        Self {
            unlock: None,
            timer_running: false,
        }
    }

    fn expire(&mut self, now: Instant) -> Option<Duration> {
        let unlock = self.unlock.as_ref()?;
        if now >= unlock.until {
            self.unlock = None;
            return None;
        }
        Some(unlock.until - now)
    }

    pub(super) fn bind(&mut self, account: &str) {
        self.expire(Instant::now());
        if self.unlock.as_ref().is_some_and(|u| u.account != account) {
            self.unlock = None;
        }
    }

    fn remember(&mut self, account: &str, record: Record) -> Arc<Record> {
        let now = Instant::now();
        let record = Arc::new(record);
        self.unlock = Some(Unlock {
            account: account.to_owned(),
            record: record.clone(),
            until: now + IDLE,
            hard_stop: now + MAX_AGE,
        });
        record
    }

    pub(super) fn change(
        &mut self,
        account: &str,
        store: &dyn Store,
        action: Change,
        resume: bool,
    ) -> Result<Status> {
        self.bind(account);
        // Only automatic rediscovery can reuse an unlock. Explicit check,
        // replace and delete must read the device, including on stale writes.
        if !(resume && matches!(action, Change::Status {}) && self.unlock.is_some()) {
            self.unlock = None;
            if let Some(record) = apply_change(store, action)? {
                self.remember(account, record);
            }
        }
        Ok(Status {
            revision: self.unlock.as_ref().map(|u| u.record.revision().to_owned()),
        })
    }

    pub(super) fn select(
        &mut self,
        account: &str,
        store: &dyn Store,
        revision: &str,
    ) -> Result<Arc<Record>> {
        self.bind(account);
        if let Some(u) = &mut self.unlock {
            if u.record.revision() != revision {
                return Err(CHANGED);
            }
            u.until = (Instant::now() + IDLE).min(u.hard_stop);
            return Ok(u.record.clone());
        }
        let record = selected(store, revision)?;
        Ok(self.remember(account, record))
    }

    pub(super) fn reject(&mut self, used: &Arc<Record>) {
        // A late HTTP rejection must not evict a newly checked connection.
        if self
            .unlock
            .as_ref()
            .is_some_and(|u| Arc::ptr_eq(&u.record, used))
        {
            self.unlock = None;
        }
    }

    // Drop the Zeroizing record even if no further IPC arrives. One sleeper
    // per Hub, no per-call threads and no store lock while it sleeps.
    pub(super) fn arm_timer(&mut self) {
        if self.unlock.is_none() || self.timer_running {
            return;
        }
        let timer = std::thread::Builder::new()
            .name("hub-model-expiry".into())
            .spawn(|| {
                loop {
                    let sleep = {
                        let Ok(mut session) = ACCESS.lock() else {
                            return;
                        };
                        let Some(delay) = session.expire(Instant::now()) else {
                            session.timer_running = false;
                            return;
                        };
                        delay
                    };
                    std::thread::sleep(sleep);
                }
            });
        self.timer_running = timer.is_ok();
        if !self.timer_running {
            self.unlock = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use zeroize::Zeroizing;

    #[derive(Default)]
    struct Counted {
        bytes: RefCell<Option<Vec<u8>>>,
        prompts: Cell<usize>,
    }

    impl Store for Counted {
        fn read(&self) -> Result<Option<Zeroizing<Vec<u8>>>> {
            self.prompts.set(self.prompts.get() + 1);
            Ok(self.bytes.borrow().clone().map(Zeroizing::new))
        }
        fn save(&self, record: &[u8]) -> Result<()> {
            self.bytes.replace(Some(record.to_vec()));
            Ok(())
        }
        fn remove(&self) -> Result<()> {
            self.bytes.replace(None);
            Ok(())
        }
    }

    fn save(expected: Option<&str>) -> Change {
        Change::Save {
            expected: expected.map(str::to_owned),
            token: "synthetic-only".into(),
        }
    }

    #[test]
    fn reopened_hub_reads_once_across_a_study_and_checks_again_on_request() {
        let store = Counted::default();
        let mut first = Session::new();
        let rev = first
            .change("a", &store, save(None), false)
            .unwrap()
            .revision
            .unwrap();
        first.select("a", &store, &rev).unwrap();
        assert_eq!(store.prompts.get(), 1);
        drop(first);
        let mut hub = Session::new();
        for _ in 0..2 {
            let status = hub.change("a", &store, Change::Status {}, true).unwrap();
            assert_eq!(status.revision.as_ref(), Some(&rev));
        }
        for _ in 0..10 {
            assert_eq!(hub.select("a", &store, &rev).unwrap().revision(), rev);
        }
        assert_eq!(store.prompts.get(), 2);
        hub.change("a", &store, Change::Status {}, false).unwrap();
        assert_eq!(store.prompts.get(), 3);
        let expired = hub.unlock.as_ref().unwrap().until;
        assert!(hub.expire(expired).is_none());
        assert!(hub.unlock.is_none());
        hub.select("a", &store, &rev).unwrap();
        assert_eq!(store.prompts.get(), 4);
    }

    #[test]
    fn refuses_stale_versions_and_never_reuses_an_unlock_across_destinations() {
        let (store, other) = (Counted::default(), Counted::default());
        let mut hub = Session::new();
        let old = hub
            .change("a", &store, save(None), false)
            .unwrap()
            .revision
            .unwrap();
        let in_flight = hub.select("a", &store, &old).unwrap();
        let rev = hub
            .change("a", &store, save(Some(&old)), true)
            .unwrap()
            .revision
            .unwrap();
        assert!(hub.select("a", &store, &old).is_err());
        hub.reject(&in_flight);
        let active = hub.select("a", &store, &rev).unwrap();
        assert_eq!(store.prompts.get(), 2);
        hub.reject(&active);
        assert!(hub.unlock.is_none());
        hub.select("a", &store, &rev).unwrap();
        assert_eq!(store.prompts.get(), 3);
        assert!(hub.select("b", &other, &rev).is_err());
        assert!(hub.unlock.is_none());
        assert_eq!(other.prompts.get(), 1);
        hub.select("a", &store, &rev).unwrap();
        assert_eq!(store.prompts.get(), 4);
        hub.change(
            "a",
            &store,
            Change::Delete {
                expected: rev.clone(),
            },
            true,
        )
        .unwrap();
        assert!(hub.select("a", &store, &rev).is_err());
    }

    #[test]
    fn refresh_failure_releases_old_record_and_activation_cannot_extend_hard_deadline() {
        let store = Counted::default();
        let mut hub = Session::new();
        let rev = hub
            .change("a", &store, save(None), false)
            .unwrap()
            .revision
            .unwrap();
        let stop = Instant::now() + Duration::from_secs(60);
        hub.unlock.as_mut().unwrap().hard_stop = stop;
        hub.select("a", &store, &rev).unwrap();
        assert_eq!(hub.unlock.as_ref().unwrap().until, stop);
        store.bytes.replace(Some(vec![0; 48]));
        assert!(hub.change("a", &store, Change::Status {}, false).is_err());
        assert!(hub.unlock.is_none());
        assert!(hub.select("a", &store, &rev).is_err());
    }
}
