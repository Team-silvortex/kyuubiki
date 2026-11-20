//! Only failed preparations enter here; never rediscover or activate generations.
use super::*;
use std::collections::VecDeque;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Mutex, MutexGuard, TryLockError, Weak};
use std::time::Duration;

pub(crate) const INTERVAL_MS: u64 = 1_000;
pub(crate) const BATCH_LIMIT: usize = 16;

#[derive(Debug)]
struct Pending {
    root: PathBuf,
    generations_root: PathBuf,
    marker: GenerationMarker,
}

#[derive(Debug, Default)]
struct State {
    pending: VecDeque<Pending>,
    known: BTreeSet<PathBuf>,
    worker_running: bool,
    removed: usize,
}

#[derive(Debug, Default)]
pub(crate) struct RetryQueue {
    state: Mutex<State>,
    sweep: Mutex<()>,
    #[cfg(test)]
    hooks: test_hooks::Hooks,
}

struct Batch<'a> {
    queue: &'a RetryQueue,
    entries: Vec<Pending>,
    removed: BTreeSet<PathBuf>,
}

impl<'a> Batch<'a> {
    fn take(queue: &'a RetryQueue) -> Self {
        let entries = {
            let mut state = queue.state();
            let count = state.pending.len().min(BATCH_LIMIT);
            state.pending.drain(..count).collect()
        };
        Self {
            queue,
            entries,
            removed: BTreeSet::new(),
        }
    }
}

impl Drop for Batch<'_> {
    fn drop(&mut self) {
        let mut state = self.queue.state();
        for pending in self.entries.drain(..) {
            if self.removed.contains(&pending.root) {
                state.known.remove(&pending.root);
                state.removed = state.removed.saturating_add(1);
            } else {
                state.pending.push_back(pending);
            }
        }
    }
}

impl RetryQueue {
    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn counts(&self) -> (usize, usize) {
        let state = self.state();
        (state.known.len(), state.removed)
    }

    pub(super) fn enqueue(&self, generation: &OwnedOperatorPackageGeneration) {
        let mut state = self.state();
        if state.known.insert(generation.generation_root.clone()) {
            state.pending.push_back(Pending {
                root: generation.generation_root.clone(),
                generations_root: generation.generations_root.clone(),
                marker: generation.marker.clone(),
            });
        }
    }

    pub(crate) fn retry(&self, session: &Arc<OperatorPackageGenerationSession>) {
        let _sweep = match self.sweep.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::WouldBlock) => return,
            Err(TryLockError::Poisoned(error)) => error.into_inner(),
        };
        let mut panics = 0;
        let outcome = catch_unwind(AssertUnwindSafe(|| {
            // The guard returns unacknowledged entries even when the sweep unwinds.
            let mut batch = Batch::take(self);
            let Some(first) = batch.entries.first() else {
                return;
            };
            checkpoint(session, "batch-detached", &first.root);
            let _ = session.with_generation_cleanup(|| {
                for pending in &batch.entries {
                    let generation = OwnedOperatorPackageGeneration {
                        generation_root: pending.root.clone(),
                        generations_root: pending.generations_root.clone(),
                        marker: pending.marker.clone(),
                        session: session.clone(),
                    };
                    // A single failing cleanup must not starve healthy siblings.
                    match catch_unwind(AssertUnwindSafe(|| cleanup::remove(&generation))) {
                        Ok(Ok(())) => {
                            batch.removed.insert(pending.root.clone());
                            checkpoint(session, "entry-completed", &pending.root);
                        }
                        Ok(Err(_)) => {}
                        Err(_) => panics += 1,
                    }
                }
                Ok(())
            });
        }));
        panics += usize::from(outcome.is_err());
        if panics != 0 {
            eprintln!(
                "{}",
                serde_json::json!({
                    "event": "operator_generation_cleanup_unwind",
                    "caught_count": panics,
                    "recovery": "retain_unfinished_entries_and_retry",
                    "automatic_replay": false
                })
            );
        }
    }

    pub(crate) fn ensure_worker(&self, session: &Arc<OperatorPackageGenerationSession>) {
        self.ensure_worker_with(session, |session| {
            std::thread::Builder::new()
                .name("kyuubiki-generation-cleanup".into())
                .spawn(move || run_worker(session))
                .map(|_| ())
        });
    }

    fn ensure_worker_with(
        &self,
        session: &Arc<OperatorPackageGenerationSession>,
        spawn: impl FnOnce(Weak<OperatorPackageGenerationSession>) -> std::io::Result<()>,
    ) {
        {
            let mut state = self.state();
            if state.worker_running || state.known.is_empty() {
                return;
            }
            state.worker_running = true;
        }
        let result = spawn(Arc::downgrade(session));
        if let Err(error) = result {
            self.state().worker_running = false;
            eprintln!(
                "generation cleanup worker unavailable: kind={:?}; retry before preparation",
                error.kind()
            );
        }
    }
}

fn checkpoint(_session: &OperatorPackageGenerationSession, _stage: &str, _root: &Path) {
    #[cfg(test)]
    _session.abandoned_generations.hooks.run(_stage, _root);
}

fn run_worker(weak: Weak<OperatorPackageGenerationSession>) {
    loop {
        std::thread::sleep(Duration::from_millis(INTERVAL_MS));
        let Some(session) = weak.upgrade() else {
            return;
        };
        session.abandoned_generations.retry(&session);
        let mut state = session.abandoned_generations.state();
        if state.known.is_empty() {
            state.worker_running = false;
            return;
        }
        // Release locks and the strong session reference before sleeping.
    }
}

#[cfg(test)]
pub(super) mod test_hooks;
#[cfg(test)]
mod tests;
