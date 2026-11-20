//! Per-session, one-shot test hooks. No environment-controlled production faults.
use super::*;

struct Hook {
    stage: &'static str,
    root: PathBuf,
    action: Box<dyn FnOnce() + Send>,
}

#[derive(Default)]
pub(super) struct Hooks(Mutex<Option<Hook>>);

impl std::fmt::Debug for Hooks {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Hooks(..)")
    }
}

impl Hooks {
    pub(super) fn set(
        &self,
        stage: &'static str,
        root: &Path,
        action: impl FnOnce() + Send + 'static,
    ) {
        let mut hook = self.0.lock().unwrap();
        assert!(hook.is_none(), "test hook was not consumed");
        *hook = Some(Hook {
            stage,
            root: root.into(),
            action: Box::new(action),
        });
    }

    pub(super) fn run(&self, stage: &str, root: &Path) {
        let action = {
            let mut hook = self.0.lock().unwrap();
            if hook
                .as_ref()
                .is_some_and(|h| h.stage == stage && h.root == root)
            {
                hook.take().map(|h| h.action)
            } else {
                None
            }
        };
        if let Some(action) = action {
            action();
        }
    }
}

pub(crate) fn checkpoint(session: &OperatorPackageGenerationSession, stage: &str, root: &Path) {
    session.abandoned_generations.hooks.run(stage, root);
}
