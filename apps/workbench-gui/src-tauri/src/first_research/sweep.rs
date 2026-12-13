//! A sweep owns the same exclusive study lease as a manual six-case run.
use super::{LOCAL, Session};
use kyuubiki_headless_sdk::cantilever::sweep::{self, Search, Summary, SweepJob, Variation};
use serde::{Deserialize, Serialize};
use std::{
    net::SocketAddr,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_dialog::DialogExt;

pub mod joint;
#[cfg(test)]
mod observation_check;
#[cfg(test)]
mod optimization_check;
pub mod sequence;

#[derive(Serialize)]
pub struct Report {
    state: &'static str,
    directory: String,
    completed: usize,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    sensitivity: Vec<sweep::Sensitivity>,
    #[serde(skip_serializing_if = "Option::is_none")]
    nondominated: Option<Vec<usize>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    margins: Option<sweep::DesignMargins>,
    summary: Option<Summary>,
    error: Option<String>,
}

fn execute_job(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    job: &SweepJob,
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
    let result = sweep::run_job(
        addr,
        agent,
        &root,
        job,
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
        nondominated: summary.as_ref().map(Summary::nondominated_indices),
        margins: summary.as_ref().map(Summary::design_margins),
        summary,
        error,
    })
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum SweepInput {
    Regular(Search),
    Supplemental { infill: sweep::InfillPlan },
}

#[tauri::command]
pub fn study_repeats(input: sweep::RepeatRequest) -> Result<sweep::RepeatReport, String> {
    input.estimate().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_study_repeats(
    window: tauri::WebviewWindow,
    input: sweep::RepeatRequest,
) -> Result<Option<String>, String> {
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let path = folder.into_path().map_err(|e| e.to_string())?;
        input.save_new(&path).map(Some).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn open_study_repeats(
    window: tauri::WebviewWindow,
    observation: sweep::ObservationRequest,
) -> Result<Option<sweep::RepeatReport>, String> {
    let picker = window
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("JSON", &["json"]);
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = picker.blocking_pick_file() else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        sweep::RepeatRequest::reopen(&path, observation)
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub fn study_calibration(input: sweep::CalibrationRequest) -> Result<sweep::Calibration, String> {
    input.estimate().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn study_observation(
    input: sweep::ObservationRequest,
) -> Result<sweep::ObservationPlan, String> {
    input.estimate().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn study_manufacturing_optimum(
    input: sweep::OptimizationRequest,
) -> Result<sweep::ManufacturingOptimum, String> {
    input.optimize().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn study_manufacturing_screen(
    input: sweep::ManufacturingRequest,
) -> Result<sweep::ManufacturingScreen, String> {
    input.screen().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn study_infill_plan(input: sweep::InfillRequest) -> Result<sweep::InfillPlan, String> {
    input.preview().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn run_study_sweep(
    window: tauri::WebviewWindow,
    session: tauri::State<'_, Session>,
    id: u32,
    agent: String,
    search: SweepInput,
    variation: Option<Variation>,
    progress: tauri::ipc::Channel<(usize, Option<usize>)>,
) -> Result<Option<Report>, String> {
    let job = match (search, variation) {
        (SweepInput::Regular(search), bands) => SweepJob::Scan(search, bands.unwrap_or_default()),
        (SweepInput::Supplemental { infill }, None) => SweepJob::Infill(infill),
        _ => return Err("ambiguous_infill".into()),
    };
    job.validate().map_err(|e| e.to_string())?;
    let (lease, stop) = session.acquire(id)?;
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let _lease = lease;
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = folder.into_path().map_err(|e| e.to_string())?;
        execute_job(LOCAL, &agent, &parent, &job, &stop, |count, total| {
            if progress.send((count, total)).is_err() {
                stop.store(true, Ordering::Release);
            }
        })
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
            nondominated: Some(summary.nondominated_indices()),
            margins: Some(summary.design_margins()),
            summary: Some(summary),
            error: None,
        }))
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

// Analytical what-if only. No session, file access or Agent command.
#[tauri::command]
pub fn study_design_budget(input: sweep::BudgetRequest) -> Result<sweep::Budget, String> {
    input.estimate().map_err(|e| e.to_string())
}

#[cfg(test)]
fn execute(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    search: Search,
    variation: Variation,
    stop: &AtomicBool,
    progress: impl FnMut(usize, Option<usize>),
) -> Result<Report, String> {
    execute_job(
        addr,
        agent,
        parent,
        &SweepJob::Scan(search, variation),
        stop,
        progress,
    )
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
    assert!(partial.nondominated.is_none());
    assert!(partial.margins.is_none());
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
    assert_eq!(report.nondominated, Some(summary.nondominated_indices()));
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
    check_budget(addr, agent, parent, &summary);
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

#[cfg(test)]
fn check_infill(addr: SocketAddr, agent: &str, parent: &Path, summary: &Summary) {
    use std::fs;
    let mut limits = sweep::ParetoLimits {
        max_tip_mm: 0.88,
        max_stress_mpa: 14.5,
        max_mass_g: Some(186.),
    };
    assert!(summary.suggest_infill(limits).unwrap().is_none());
    limits.max_stress_mpa = 14.55;
    let plan = summary.suggest_infill(limits).unwrap().unwrap();
    assert_eq!(plan.points_um, [3714, 3715]);
    assert_eq!(plan.solves, 24);
    assert_eq!(study_infill_plan(plan.input.clone()).unwrap(), plan);
    let input: SweepInput = serde_json::from_value(serde_json::json!({"infill":plan})).unwrap();
    let SweepInput::Supplemental { infill } = input else {
        panic!("wrong sweep type")
    };
    let job = SweepJob::Infill(infill);
    let stop = AtomicBool::new(false);
    let partial = execute_job(addr, agent, parent, &job, &stop, |n, _| {
        if n == 7 {
            stop.store(true, Ordering::Release);
        }
    })
    .unwrap();
    assert_eq!(partial.state, "stopped");
    assert_eq!(partial.completed, 7);
    assert!(partial.summary.is_none());
    assert!(sweep::reopen(Path::new(&partial.directory)).is_err());
    stop.store(false, Ordering::Release);
    let report = execute_job(addr, agent, parent, &job, &stop, |n, total| {
        assert_eq!(total, Some(24));
        assert!(n <= 24);
    })
    .unwrap();
    assert_eq!(report.state, "complete", "{:?}", report.error);
    assert_eq!(report.completed, 24);
    let dir = Path::new(&report.directory);
    let loaded = sweep::reopen(dir).unwrap();
    assert_eq!(loaded.infill.as_ref(), Some(&plan));
    assert_eq!(loaded.limits().max_mass_g, Some(186.));
    assert_eq!(loaded.candidates.len(), 4);
    assert_eq!(super::history::read(dir).unwrap().runs.len(), 2);
    let front = loaded.pareto(loaded.limits()).unwrap();
    assert_eq!(front.feasible, 2);
    assert_eq!(front.points[0].material, "B");
    assert_eq!(front.points[0].thickness_mm, 3.714);
    assert_eq!(front.points[1].thickness_mm, 3.715);
    assert_eq!(serde_json::json!(loaded), serde_json::json!(report.summary));
    let margins = loaded.design_margins();
    assert_eq!(
        serde_json::json!(margins),
        serde_json::json!(report.margins)
    );
    check_widening(addr, agent, parent, &margins);
    check_manufacturing(&loaded, parent);
    optimization_check::check(addr, agent, parent, &loaded);
    observation_check::check(addr, agent, parent, &loaded);
    fs::write(
        parent.join("infill.json"),
        serde_json::to_vec(&report).unwrap(),
    )
    .unwrap();
}

#[cfg(test)]
fn check_manufacturing(loaded: &Summary, parent: &Path) {
    let mut screens = Vec::new();
    for (step, process, error, gaps) in [
        (1., 25., 1., Some((-49_000, -51_000))),
        (1., 25., 0., Some((-49_000, -49_000))),
        (5., 25., 1., None),
        (1., 26., 1., None),
        (1., 0.25, 0.25, Some((500, 0))),
        (1., 0.25, 0.249, Some((500, 2))),
    ] {
        let capability = sweep::Capability::from_um(step, process, error).unwrap();
        let report = loaded.manufacturing(capability).unwrap();
        let input = serde_json::from_value(serde_json::json!(report.input)).unwrap();
        let preview = study_manufacturing_screen(input).unwrap();
        assert_eq!(serde_json::json!(preview), serde_json::json!(report));
        assert_eq!(preview.covered, process <= 25.);
        assert_eq!(preview.rows.len(), 2);
        assert_eq!(preview.rows[0].on_grid, step == 1.);
        assert!(preview.rows[1].on_grid);
        assert_eq!(preview.pairs.len(), usize::from(gaps.is_some()));
        assert_eq!(
            preview
                .pairs
                .first()
                .map(|p| (p.part_gap_nm, p.reading_gap_nm)),
            gaps
        );
        screens.push(preview);
    }
    std::fs::write(
        parent.join("manufacturing.json"),
        serde_json::to_vec(&screens).unwrap(),
    )
    .unwrap();
}

#[cfg(test)]
fn check_widening(addr: SocketAddr, agent: &str, parent: &Path, margins: &sweep::DesignMargins) {
    use kyuubiki_headless_sdk::cantilever::{Parameters, run_with_parameters, verified_run};
    for (i, extra_pct, closest) in [
        (1, 0.033, sweep::Constraint::Stress),
        (3, 0.552, sweep::Constraint::Mass),
    ] {
        assert_eq!(margins.rows[i].tightest, [closest]);
        assert_eq!(
            margins.rows[i].widening,
            sweep::Widening::Limited {
                extra_pct,
                limited_by: vec![sweep::Constraint::Stress]
            }
        );
    }
    // Two B designs in each six-case run. Rebuild physical inputs directly
    // rather than using the SDK's response scaling to check itself.
    for (step, expected) in [
        (33, [true, true]),
        (34, [false, true]),
        (100, [false, true]),
        (552, [false, true]),
        (553, [false, false]),
    ] {
        let k = 1. + f64::from(step) / 100_000.;
        let thicknesses = [3.714, 3.715];
        let params = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm: thicknesses.map(|t| t - k * 0.025),
            youngs_gpa: [200. * (1. - k * 0.05); 2],
            loads_n: [0.75, 1.5, 3.].map(|f| f * (1. + k * 0.10)),
        };
        let dir = parent.join(format!("widen-{step}"));
        run_with_parameters(addr, agent, &dir, params, || false, |_| {}).unwrap();
        let study = verified_run(&dir).unwrap();
        let worst = study
            .at_load(params.loads_n[2], [None, None])
            .unwrap()
            .unwrap();
        for (i, sample) in worst.samples.iter().enumerate() {
            let mass = 250. * 25. * (thicknesses[i] + k * 0.025) * 1e-6 * 7800. * (1. + k * 0.02);
            assert!(sample.tip_m.abs() * 1000. <= 0.88);
            assert!(mass <= 186.);
            assert_eq!(sample.max_stress_pa <= 14.55e6, expected[i], "{step}/{i}");
        }
    }
}

#[cfg(test)]
fn check_budget(addr: SocketAddr, agent: &str, parent: &Path, summary: &Summary) {
    use kyuubiki_headless_sdk::cantilever::{Parameters, run_with_parameters, verified_run};
    let mut limits = sweep::ParetoLimits::from(summary.plan);
    check_infill(addr, agent, parent, summary);
    let front = summary.pareto(limits).unwrap();
    assert_eq!(
        (front.total, front.feasible, front.points.len()),
        (28, 5, 5)
    );
    limits.max_mass_g = Some(186.);
    limits.max_tip_mm = 0.88;
    let only = summary.pareto(limits).unwrap();
    assert_eq!(only.points.len(), 1);
    assert_eq!(
        (only.points[0].material, only.points[0].thickness_mm),
        ("B", 3.7)
    );
    let mut selected = summary.budget_request(only.points[0].index).unwrap();
    selected.plan.max_tip_mm = limits.max_tip_mm;
    selected.plan.max_stress_mpa = limits.max_stress_mpa;
    selected.max_mass_g = limits.max_mass_g;
    let selected = study_design_budget(selected).unwrap();
    assert!(selected.max_tolerance_mm.limit.unwrap() >= selected.request.tolerance_mm);
    limits.max_mass_g = Some(183.);
    assert!(summary.pareto(limits).unwrap().points.is_empty());
    let winner = summary.candidates.iter().position(|r| r.lightest).unwrap();
    let input = summary.budget_request(winner).unwrap();
    let limits = study_design_budget(input).unwrap();
    let d = limits.max_tolerance_mm.limit.unwrap();
    let f = limits.max_force_n.limit.unwrap();
    let e = limits.min_youngs_gpa.limit.unwrap();
    // Run both sides of each discrete boundary with the same adverse inputs.
    let rows = [
        (3.675 - d, 190., 3.3, true),
        (3.675 - d - 0.001, 190., 3.3, false),
        (3.65, e, 3.3, true),
        (3.65, e - 0.001, 3.3, false),
        (3.65, 190., f, true),
        (3.65, 190., f + 0.001, false),
    ];
    for (i, (t, modulus, force, expected)) in rows.into_iter().enumerate() {
        let p = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm: [t; 2],
            youngs_gpa: [66.93, modulus],
            loads_n: [0.825, 1.65, force],
        };
        let dir = parent.join(format!("budget-{i}"));
        run_with_parameters(addr, agent, &dir, p, || false, |_| {}).unwrap();
        let study = verified_run(&dir).unwrap();
        let pair = study.at_load(force, [None, None]).unwrap().unwrap();
        let b = &pair.samples[1];
        assert_eq!(
            b.tip_m.abs() * 1000. <= 1. && b.max_stress_pa <= 15e6,
            expected,
            "case {i}"
        );
    }
    let mut examples: Vec<_> = [(3.675, None), (3.675, Some(183.)), (3.65, None)]
        .into_iter()
        .map(|(t, cap)| {
            let idx = summary
                .candidates
                .iter()
                .position(|r| r.material == "B" && r.thickness_mm == t)
                .unwrap();
            let mut request = summary.budget_request(idx).unwrap();
            request.max_mass_g = cap;
            study_design_budget(request).unwrap()
        })
        .collect();
    examples.push(selected);
    std::fs::write(
        parent.join("budgets.json"),
        serde_json::to_vec(&examples).unwrap(),
    )
    .unwrap();
}
