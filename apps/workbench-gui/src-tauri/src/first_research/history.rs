//! Read-only comparison of direct children of an explicitly selected study folder.
use kyuubiki_headless_sdk::cantilever::screening::{self, Limits, Pair, Verdict};
use kyuubiki_headless_sdk::cantilever::{VerifiedRun, verified_run};
use serde::Serialize;
use std::{
    collections::{BTreeSet, HashMap},
    fs,
    path::Path,
};
use tauri_plugin_dialog::DialogExt;

const RECENT: usize = kyuubiki_headless_sdk::cantilever::sweep::MAX_STEPS;

#[derive(Serialize)]
pub struct Entry {
    directory: String,
    #[serde(flatten)]
    pub(super) study: VerifiedRun,
}

#[derive(Serialize)]
pub struct History {
    sweep: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    tolerance_mm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    variation: Option<kyuubiki_headless_sdk::cantilever::sweep::Variation>,
    pub(super) total: usize,
    pub(super) skipped: usize,
    pub(super) runs: Vec<Entry>,
}

fn timestamp(name: &str) -> Option<u128> {
    let suffix = name.strip_prefix("Kyuubiki-beam-")?;
    if !suffix.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    suffix.parse().ok()
}

#[derive(Default)]
struct Candidates {
    total: usize,
    recent: BTreeSet<(u128, String)>,
}

impl Candidates {
    fn include(&mut self, stamp: u128, name: String) {
        self.total += 1;
        self.recent.insert((stamp, name));
        if self.recent.len() > RECENT {
            self.recent.pop_first();
        }
    }
}

pub(super) fn read(parent: &Path) -> Result<History, String> {
    if let Some(collection) = kyuubiki_headless_sdk::cantilever::sweep::nominal_collection(parent)
        .map_err(|e| e.to_string())?
    {
        return Ok(History {
            sweep: true,
            tolerance_mm: collection.tolerance_mm,
            variation: collection.variation,
            total: collection.entries.len(),
            skipped: 0,
            runs: collection
                .entries
                .into_iter()
                .rev()
                .map(|(directory, study)| Entry { directory, study })
                .collect(),
        });
    }
    let mut candidates = Candidates::default();
    for item in fs::read_dir(parent).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let Some(name) = item.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if let Some(stamp) = timestamp(&name)
            && item.file_type().map_err(|e| e.to_string())?.is_dir()
        {
            candidates.include(stamp, name);
        }
    }
    let Candidates { total, recent } = candidates;
    let mut runs = Vec::new();
    let mut counts = HashMap::new();
    for (_, directory) in recent.into_iter().rev() {
        if let Ok(study) = verified_run(&parent.join(&directory)) {
            *counts.entry(study.run_id.clone()).or_insert(0) += 1;
            runs.push(Entry { directory, study });
        }
    }
    // Ambiguous identifiers are not independent evidence. Never pick a winner.
    runs.retain(|entry| counts[&entry.study.run_id] == 1);
    Ok(History {
        sweep: false,
        tolerance_mm: None,
        variation: None,
        total,
        skipped: total.min(RECENT) - runs.len(),
        runs,
    })
}

#[tauri::command]
pub async fn study_history(window: tauri::WebviewWindow) -> Result<Option<History>, String> {
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = folder.into_path().map_err(|e| e.to_string())?;
        read(&parent).map(Some)
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

// Pure post-processing: no file paths, Agent address or solver dispatch.
#[tauri::command]
pub fn screen_studies(limits: Limits, pairs: Vec<Pair>) -> Result<Vec<Verdict>, String> {
    if pairs.len() > kyuubiki_headless_sdk::cantilever::sweep::MAX_STUDIES {
        return Err("too many studies".into());
    }
    screening::screen(limits, &pairs).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_keep_the_twelve_newest_numeric_timestamps_in_any_listing_order() {
        let mut dirs = Candidates::default();
        for n in (1..=30).rev().step_by(2).chain((1..=30).step_by(2)) {
            let name = format!("Kyuubiki-beam-{n}");
            dirs.include(timestamp(&name).unwrap(), name);
            assert!(dirs.recent.len() <= 12);
        }
        assert_eq!(dirs.total, 30);
        assert!(dirs.recent.iter().map(|entry| entry.0).eq(19..=30));
    }

    #[test]
    fn only_native_run_directories_are_candidates() {
        assert_eq!(timestamp("Kyuubiki-beam-100"), Some(100));
        for name in [
            "Kyuubiki-beam-",
            "Kyuubiki-beam-+12",
            "Kyuubiki-beam-123.bak",
            "beam-123",
        ] {
            assert_eq!(timestamp(name), None);
        }
    }
}
