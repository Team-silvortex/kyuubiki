//! A sweep owns the same exclusive study lease as a manual six-case run.
use super::{LOCAL, Session};
use kyuubiki_headless_sdk::cantilever::sweep::{self, Search, Summary, Variation};
use serde::Serialize;
use std::{
    net::SocketAddr,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
pub struct Report {
    state: &'static str,
    directory: String,
    completed: usize,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    sensitivity: Vec<sweep::Sensitivity>,
    summary: Option<Summary>,
    error: Option<String>,
}

fn execute(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    search: Search,
    variation: Variation,
    stop: &AtomicBool,
    mut progress: impl FnMut(usize, Option<usize>),
) -> Result<Report, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "clock_unavailable")?
        .as_nanos();
    let root = parent.join(format!("Kyuubiki-sweep-{stamp}"));
    let directory = root.to_str().ok_or("invalid_directory")?.to_owned();
    let mut completed = 0;
    let mut stopped = false;
    let result = sweep::run_bounded(
        addr,
        agent,
        &root,
        search,
        variation,
        || {
            stopped = stop.load(Ordering::Acquire);
            stopped
        },
        |n, total| {
            completed = n;
            progress(n, total);
        },
    );
    let (state, summary, error) = match result {
        Ok(summary) => ("complete", Some(summary), None),
        Err(_) if stopped => ("stopped", None, None),
        Err(e) => ("failed", None, Some(e.to_string())),
    };
    Ok(Report {
        state,
        directory: if root.is_dir() {
            directory
        } else {
            String::new()
        },
        completed,
        sensitivity: summary
            .as_ref()
            .map(Summary::sensitivities)
            .unwrap_or_default(),
        summary,
        error,
    })
}

#[tauri::command]
pub async fn run_study_sweep(
    window: tauri::WebviewWindow,
    session: tauri::State<'_, Session>,
    id: u32,
    agent: String,
    search: Search,
    variation: Option<Variation>,
    progress: tauri::ipc::Channel<(usize, Option<usize>)>,
) -> Result<Option<Report>, String> {
    let variation = variation.unwrap_or_default();
    search.validate_with(variation).map_err(|e| e.to_string())?;
    let (lease, stop) = session.acquire(id)?;
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let _lease = lease;
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = folder.into_path().map_err(|e| e.to_string())?;
        execute(
            LOCAL,
            &agent,
            &parent,
            search,
            variation,
            &stop,
            |count, total| {
                if progress.send((count, total)).is_err() {
                    stop.store(true, Ordering::Release);
                }
            },
        )
        .map(Some)
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn open_study_sweep(window: tauri::WebviewWindow) -> Result<Option<Report>, String> {
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let root = folder.into_path().map_err(|e| e.to_string())?;
        let summary = sweep::reopen(&root).map_err(|e| e.to_string())?;
        Ok(Some(Report {
            state: "complete",
            directory: root.to_string_lossy().into_owned(),
            completed: summary.run_sha256.len() * 6,
            sensitivity: summary.sensitivities(),
            summary: Some(summary),
            error: None,
        }))
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[cfg(test)]
pub(super) fn live_check(addr: SocketAddr, agent: &str, parent: &Path) {
    use std::fs;
    let plan = sweep::Plan {
        span_mm: 250.,
        width_mm: 25.,
        min_mm: 3.,
        max_mm: 4.,
        step_mm: 0.25,
        youngs_gpa: [69., 200.],
        density_kg_m3: [2700., 7800.],
        loads_n: [0.75, 1.5, 3.],
        max_tip_mm: 1.,
        max_stress_mpa: 15.,
    };
    let plain = Search {
        plan,
        adaptive: false,
        tolerance_mm: 0.,
    };
    let adaptive = Search {
        adaptive: true,
        ..plain
    };
    let stop = AtomicBool::new(false);
    let fixed = Variation::default();
    let partial = execute(addr, agent, parent, plain, fixed, &stop, |n, _| {
        if n == 7 {
            stop.store(true, Ordering::Release);
        }
    })
    .unwrap();
    assert_eq!(partial.state, "stopped");
    assert_eq!(partial.completed, 7);
    assert!(partial.sensitivity.is_empty());
    assert!(partial.summary.is_none());
    let dir = Path::new(&partial.directory);
    assert!(dir.join("Kyuubiki-beam-02/A-F1-receipt.json").is_file());
    assert!(!dir.join("Kyuubiki-beam-02/A-F2-input.json").exists());
    assert!(!dir.join("sweep-result.json").exists());
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());

    stop.store(false, Ordering::Release);
    let mut events = Vec::new();
    let report = execute(addr, agent, parent, plain, fixed, &stop, |n, total| {
        assert_eq!(total, Some(30));
        events.push(n)
    })
    .unwrap();
    assert_eq!(report.state, "complete", "{:?}", report.error);
    assert!(events.into_iter().eq(1..=30));
    assert!(report.sensitivity.is_empty());
    let dir = Path::new(&report.directory);
    let summary = sweep::reopen(dir).unwrap();
    assert_eq!(super::history::read(dir).unwrap().runs.len(), 5);
    assert_eq!(
        serde_json::to_value(&summary).unwrap(),
        serde_json::to_value(&report.summary).unwrap()
    );
    let winners: Vec<_> = summary.candidates.iter().filter(|v| v.lightest).collect();
    assert_eq!(winners.len(), 1);
    assert_eq!((winners[0].material, winners[0].thickness_mm), ("B", 3.5));
    assert!((winners[0].mass_g - 170.625).abs() < 1e-10);
    fs::write(
        parent.join("sweep.json"),
        serde_json::to_vec(&report).unwrap(),
    )
    .unwrap();

    let interrupted = execute(addr, agent, parent, adaptive, fixed, &stop, |n, _| {
        if n == 31 {
            stop.store(true, Ordering::Release);
        }
    })
    .unwrap();
    assert_eq!(interrupted.state, "stopped");
    assert_eq!(interrupted.completed, 31);
    let dir = Path::new(&interrupted.directory);
    assert!(dir.join("refinement-intent.json").is_file());
    assert!(!dir.join("Kyuubiki-beam-06/A-F2-input.json").exists());
    assert!(!dir.join("sweep-result.json").exists());
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());

    stop.store(false, Ordering::Release);
    let mut events = Vec::new();
    let report = execute(addr, agent, parent, adaptive, fixed, &stop, |n, total| {
        assert_eq!(total, (n > 30).then_some(84));
        events.push(n);
    })
    .unwrap();
    assert_eq!(report.state, "complete", "{:?}", report.error);
    assert!(events.into_iter().eq(1..=84));
    let dir = Path::new(&report.directory);
    let summary = sweep::reopen(dir).unwrap();
    assert_eq!(summary.refinement_um.as_ref().unwrap().len(), 9);
    assert_eq!(summary.candidates.len(), 28);
    assert_eq!(super::history::read(dir).unwrap().runs.len(), 14);
    let best: Vec<_> = summary.candidates.iter().filter(|c| c.lightest).collect();
    assert_eq!(best.len(), 1);
    assert_eq!((best[0].material, best[0].thickness_mm), ("B", 3.475));
    assert!((best[0].mass_g - 169.40625).abs() < 1e-9);
    fs::write(
        parent.join("adaptive.json"),
        serde_json::to_vec(&report).unwrap(),
    )
    .unwrap();

    // Even a valid JSON record with one different interior point must not be accepted.
    let path = dir.join("refinement-intent.json");
    let original = fs::read(&path).unwrap();
    let mut altered: serde_json::Value = serde_json::from_slice(&original).unwrap();
    altered["refinement_um"][0] = 3276.into();
    fs::write(&path, serde_json::to_vec(&altered).unwrap()).unwrap();
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());
    fs::write(path, original).unwrap();
    assert!(sweep::reopen(dir).is_ok());

    let robust = Search {
        tolerance_mm: 0.025,
        ..adaptive
    };
    let interrupted = execute(addr, agent, parent, robust, fixed, &stop, |n, _| {
        if n == 6 {
            stop.store(true, Ordering::Release);
        }
    })
    .unwrap();
    assert_eq!(interrupted.state, "stopped");
    let dir = Path::new(&interrupted.directory);
    assert!(!dir.join("Kyuubiki-beam-02").exists());
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());

    stop.store(false, Ordering::Release);
    let mut events = Vec::new();
    let report = execute(addr, agent, parent, robust, fixed, &stop, |n, total| {
        assert_eq!(total, (n > 60).then_some(108));
        events.push(n);
    })
    .unwrap();
    assert_eq!(report.state, "complete", "{:?}", report.error);
    assert!(events.into_iter().eq(1..=108));
    let thickness_only = &report.sensitivity;
    let dir = Path::new(&report.directory);
    let summary = sweep::reopen(dir).unwrap();
    assert_eq!(summary.run_sha256.len(), 18);
    let winners: Vec<_> = summary.candidates.iter().filter(|v| v.lightest).collect();
    assert_eq!(winners.len(), 1);
    assert_eq!((winners[0].material, winners[0].thickness_mm), ("B", 3.5));
    let envelope = winners[0].envelope.as_ref().unwrap();
    assert!((envelope.max_mass_g - 171.84375).abs() < 1e-9);
    let old_best = summary.candidates.last().unwrap();
    assert_eq!(old_best.run_id, envelope.lower_run_id);
    assert!(old_best.over_stress && old_best.envelope.as_ref().unwrap().nominal_stress_mpa < 15.);
    let history = super::history::read(dir).unwrap();
    assert_eq!(history.runs.len(), 14);
    assert_eq!(history.runs[0].study.run_id, old_best.run_id);
    fs::write(
        parent.join("tolerance.json"),
        serde_json::to_vec(&report).unwrap(),
    )
    .unwrap();
    fs::write(
        parent.join("tolerance-history.json"),
        serde_json::to_vec(&history).unwrap(),
    )
    .unwrap();

    // Damage to auxiliary evidence must also block the nominal-only history.
    let path = dir.join("Kyuubiki-beam-02/A-F1-receipt.json");
    let original = fs::read(&path).unwrap();
    fs::write(&path, b"{}").unwrap();
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());
    fs::write(path, original).unwrap();
    assert!(sweep::reopen(dir).is_ok());

    let bands = Variation {
        youngs_pct: [3., 5.],
        density_pct: [1., 2.],
        load_pct: 10.,
    };
    let mut isolated = Vec::new();
    for (variation, expected, tip_ratio, stress_ratio, mass_ratio) in [
        (
            Variation {
                youngs_pct: bands.youngs_pct,
                ..fixed
            },
            60,
            1. / 0.95,
            1.,
            1.,
        ),
        (
            Variation {
                load_pct: bands.load_pct,
                ..fixed
            },
            60,
            1.1,
            1.1,
            1.,
        ),
        (
            Variation {
                density_pct: bands.density_pct,
                ..fixed
            },
            30,
            1.,
            1.,
            1.02,
        ),
    ] {
        let report = execute(addr, agent, parent, plain, variation, &stop, |_, _| {}).unwrap();
        assert_eq!(report.state, "complete", "{:?}", report.error);
        assert_eq!(report.completed, expected);
        let summary = sweep::reopen(Path::new(&report.directory)).unwrap();
        let b = &summary.candidates[1];
        let e = b.envelope.as_ref().unwrap();
        assert!((b.peak_tip_mm / e.nominal_tip_mm - tip_ratio).abs() < 1e-9);
        assert!((b.peak_stress_mpa / e.nominal_stress_mpa - stress_ratio).abs() < 1e-9);
        assert!((e.max_mass_g / b.mass_g - mass_ratio).abs() < 1e-12);
        isolated.push(summary.sensitivities());
    }

    let mut events = Vec::new();
    let report = execute(addr, agent, parent, robust, bands, &stop, |n, total| {
        assert_eq!(total, (n > 60).then_some(168));
        events.push(n);
    })
    .unwrap();
    assert_eq!(report.state, "complete", "{:?}", report.error);
    assert!(events.into_iter().eq(1..=168));
    let dir = Path::new(&report.directory);
    let summary = sweep::reopen(dir).unwrap();
    let best: Vec<_> = summary.candidates.iter().filter(|c| c.lightest).collect();
    assert_eq!(best.len(), 1);
    assert_eq!((best[0].material, best[0].thickness_mm), ("B", 3.675));
    let e = best[0].envelope.as_ref().unwrap();
    assert!((e.max_mass_g - 183.9825).abs() < 1e-9);
    assert!((best[0].peak_tip_mm - 0.8929389231).abs() < 1e-8);
    assert!((best[0].peak_stress_mpa - 14.8620754363).abs() < 1e-8);
    let history = super::history::read(dir).unwrap();
    assert_eq!(history.runs.len(), 14);
    let effects = summary.sensitivities();
    assert_eq!(effects.len(), 28);
    assert_eq!(
        serde_json::to_value(&report.sensitivity).unwrap(),
        serde_json::to_value(&effects).unwrap()
    );
    // Coarse points share a nominal grid with four separate Agent studies.
    for (i, row) in effects.iter().take(10).enumerate() {
        for (factor, runs) in [
            (row.thickness, thickness_only),
            (row.youngs, &isolated[0]),
            (row.load, &isolated[1]),
            (row.density, &isolated[2]),
        ] {
            let other = &runs[i];
            assert_eq!(
                (row.material, row.thickness_mm),
                (other.material, other.thickness_mm)
            );
            let actual = other.combined;
            assert!((factor.tip_pct - actual.tip_pct).abs() < 1e-8);
            assert!((factor.stress_pct - actual.stress_pct).abs() < 1e-8);
            assert!((factor.mass_pct - actual.mass_pct).abs() < 1e-8);
        }
    }
    assert!(
        history
            .runs
            .iter()
            .all(|r| r.study.parameters.loads_n == plan.loads_n
                && r.study.parameters.youngs_gpa == plan.youngs_gpa)
    );
    fs::write(
        parent.join("bounded.json"),
        serde_json::to_vec(&report).unwrap(),
    )
    .unwrap();
    fs::write(
        parent.join("bounded-history.json"),
        serde_json::to_vec(&history).unwrap(),
    )
    .unwrap();
    let path = dir.join("sweep-intent.json");
    let original = fs::read(&path).unwrap();
    let mut edited: serde_json::Value = serde_json::from_slice(&original).unwrap();
    edited["variation"]["load_pct"] = 0.into();
    fs::write(&path, serde_json::to_vec(&edited).unwrap()).unwrap();
    assert!(sweep::reopen(dir).is_err());
    assert!(super::history::read(dir).is_err());
    fs::write(path, original).unwrap();
    assert!(sweep::reopen(dir).is_ok());
}
