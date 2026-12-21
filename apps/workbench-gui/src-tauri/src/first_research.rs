//! Local study. Neither Hub nor the embedded editor supplies a path or endpoint.
pub mod history;
pub mod sweep;
use kyuubiki_desktop_runtime::project_handoff::first_research::{LOCAL, check_agent};
use kyuubiki_headless_sdk::cantilever::{self, Parameters};
use serde::Serialize;
use serde_json::Value;
use std::{
    net::SocketAddr,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Default)]
pub struct Session(Arc<Mutex<Option<Attempt>>>);

struct Attempt {
    id: u32,
    stop: Arc<AtomicBool>,
}

struct Lease(Session);

impl Drop for Lease {
    fn drop(&mut self) {
        if let Ok(mut slot) = self.0.0.lock() {
            *slot = None;
        }
    }
}

impl Session {
    fn acquire(&self, id: u32) -> Result<(Lease, Arc<AtomicBool>), String> {
        let mut slot = self.0.lock().map_err(|_| "study_unavailable")?;
        if slot.is_some() {
            return Err("study_busy".into());
        }
        let stop = Arc::new(AtomicBool::new(false));
        *slot = Some(Attempt {
            id,
            stop: stop.clone(),
        });
        Ok((Lease(self.clone()), stop))
    }

    fn stop(&self, id: u32) -> bool {
        let Ok(slot) = self.0.lock() else {
            return false;
        };
        let Some(active) = slot.as_ref().filter(|a| a.id == id) else {
            return false;
        };
        active.stop.store(true, Ordering::Release);
        true
    }
}

#[tauri::command]
pub async fn study_agent() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(check_agent)
        .await
        .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub fn stop_study(session: tauri::State<'_, Session>, id: u32) -> bool {
    session.stop(id)
}

#[derive(Serialize)]
pub struct Report {
    state: &'static str,
    parameters: Parameters,
    directory: Option<String>,
    rows: Vec<Value>,
    error: Option<String>,
}

fn execute(
    addr: SocketAddr,
    agent: &str,
    parent: &Path,
    parameters: Parameters,
    stop: &AtomicBool,
    mut progress: impl FnMut(usize),
) -> Result<Report, String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| "clock_unavailable")?
        .as_nanos();
    let root = parent.join(format!("Kyuubiki-beam-{timestamp}"));
    let directory = root.to_str().ok_or("invalid_directory")?.to_owned();
    let mut rows = Vec::with_capacity(6);
    let mut stopped = false;
    let result = cantilever::run_with_parameters(
        addr,
        agent,
        &root,
        parameters,
        || {
            stopped = stop.load(Ordering::Acquire);
            stopped
        },
        |row| {
            rows.push(row.clone());
            progress(rows.len());
        },
    );
    // A late stop cannot mask a lost reply, failed comparison or export failure.
    let state = match &result {
        Ok(()) => "complete",
        Err(_) if stopped => "stopped",
        Err(_) => "failed",
    };
    Ok(Report {
        state,
        parameters,
        directory: root.is_dir().then_some(directory),
        rows,
        error: result.err().map(|e| e.to_string()),
    })
}

#[tauri::command]
pub async fn run_study(
    window: tauri::WebviewWindow,
    session: tauri::State<'_, Session>,
    id: u32,
    agent: String,
    parameters: Parameters,
    progress: tauri::ipc::Channel<usize>,
) -> Result<Option<Report>, String> {
    parameters.validate().map_err(|e| e.to_string())?;
    let (lease, stop) = session.acquire(id)?;
    let picker = window.dialog().file().set_parent(&window);
    tauri::async_runtime::spawn_blocking(move || {
        let _lease = lease;
        let Some(folder) = picker.blocking_pick_folder() else {
            return Ok(None);
        };
        let parent = folder.into_path().map_err(|e| e.to_string())?;
        // The folder picker may have been open across a service restart.
        if check_agent()? != agent {
            return Err("study:changed".into());
        }
        execute(LOCAL, &agent, &parent, parameters, &stop, |count| {
            if progress.send(count).is_err() {
                stop.store(true, Ordering::Release);
            }
        })
        .map(Some)
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_pending_study_and_only_matching_stop() {
        let session = Session::default();
        let (lease, first) = session.acquire(1).unwrap();
        assert!(session.acquire(2).is_err());
        assert!(!session.stop(2));
        assert!(!first.load(Ordering::Acquire));
        assert!(session.stop(1));
        assert!(first.load(Ordering::Acquire));
        drop(lease);
        let (_lease, second) = session.acquire(2).unwrap();
        assert!(!session.stop(1));
        assert!(!second.load(Ordering::Acquire));
    }

    #[test]
    #[ignore = "requires an explicit isolated loopback Agent and an empty output directory"]
    fn live_agent_stop_and_new_run() {
        let addr: SocketAddr = std::env::var("KYUUBIKI_STUDY_TEST_ADDR")
            .unwrap()
            .parse()
            .unwrap();
        assert!(addr.ip().is_loopback() && ![5001, 5002].contains(&addr.port()));
        let parent = std::path::PathBuf::from(std::env::var_os("KYUUBIKI_STUDY_TEST_DIR").unwrap());
        std::fs::create_dir(&parent).unwrap();
        let agent = cantilever::local_agent(addr).unwrap();
        let stop = AtomicBool::new(false);
        let nominal = Parameters::default();
        let wrong = execute(addr, "wrong-id", &parent, nominal, &stop, |_| panic!()).unwrap();
        assert_eq!(wrong.state, "failed");
        assert!(wrong.directory.is_none());
        let partial = execute(addr, &agent, &parent, nominal, &stop, |n| {
            if n == 2 {
                stop.store(true, Ordering::Release);
            }
        })
        .unwrap();
        assert_eq!(partial.state, "stopped");
        assert_eq!(partial.rows.len(), 2);
        let first = Path::new(partial.directory.as_ref().unwrap());
        assert!(!first.join("T3-F3-input.json").exists());
        assert!(!first.join(cantilever::REVIEW_FILE).exists());
        stop.store(false, Ordering::Release);
        let complete = execute(addr, &agent, &parent, nominal, &stop, |_| {}).unwrap();
        assert_eq!(complete.state, "complete", "{:?}", complete.error);
        assert_eq!(complete.rows.len(), 6);
        let second = Path::new(complete.directory.as_ref().unwrap());
        assert!(second.join(cantilever::REVIEW_FILE).is_file());
        assert_eq!(cantilever::inspect(second).unwrap()["status"], "complete");
        assert_eq!(cantilever::inspect(first).unwrap()["status"], "incomplete");
        std::fs::write(
            parent.join("report.json"),
            serde_json::to_vec(&complete).unwrap(),
        )
        .unwrap();

        // Same section and loads: the tip displacement ratio must be E_B/E_A.
        let materials = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm: [3.5, 3.5],
            youngs_gpa: [69., 200.],
            loads_n: [0.75, 1.5, 3.],
        };
        let custom = execute(addr, &agent, &parent, materials, &stop, |_| {}).unwrap();
        assert_eq!(custom.state, "complete", "{:?}", custom.error);
        let tip = |i: usize| custom.rows[i]["check"]["tip_uy_m"].as_f64().unwrap();
        for i in 0..3 {
            assert!((tip(i) / tip(i + 3) - 200. / 69.).abs() < 1e-10);
        }
        let third = Path::new(custom.directory.as_ref().unwrap());
        assert_eq!(cantilever::inspect(third).unwrap()["status"], "complete");
        let copy = parent.join("copy.kyuubiki.json");
        cantilever::export(third, &copy).unwrap();
        assert_eq!(
            std::fs::read(copy).unwrap(),
            std::fs::read(third.join(cantilever::REVIEW_FILE)).unwrap()
        );
        std::fs::write(
            parent.join("custom.json"),
            serde_json::to_vec(&custom).unwrap(),
        )
        .unwrap();

        // Only the 1 N and 3 N settings overlap earlier runs, at different indices.
        let overlap = Parameters {
            thickness_mm: [4., 4.],
            loads_n: [1., 3., 4.5],
            ..materials
        };
        let last = execute(addr, &agent, &parent, overlap, &stop, |_| {}).unwrap();
        assert_eq!(last.state, "complete", "{:?}", last.error);
        let history = history::read(&parent).unwrap();
        assert_eq!(history.total, 4);
        assert_eq!(history.skipped, 1);
        assert_eq!(history.runs.len(), 3);
        assert_eq!(history.runs[0].study.rows, last.rows);
        assert_eq!(history.runs[1].study.rows, custom.rows);
        assert_eq!(history.runs[2].study.rows, complete.rows);
        let pairs = history
            .runs
            .iter()
            .filter_map(|entry| entry.study.at_load(3., [Some(2700.), Some(7800.)]).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(pairs.len(), 2);
        let limits = cantilever::screening::Limits {
            force_n: 3.,
            span_mm: 250.,
            max_tip_mm: 1.,
            max_stress_mpa: 15.,
        };
        let verdicts = history::screen_studies(limits, pairs).unwrap();
        assert_eq!(verdicts.len(), 4);
        assert!(verdicts[3].lightest && !verdicts[1].lightest);
        assert!((verdicts[3].mass_g.unwrap() - 170.625).abs() < 1e-10);
        std::fs::write(
            parent.join("screening.json"),
            serde_json::to_vec(&verdicts).unwrap(),
        )
        .unwrap();
        std::fs::write(
            parent.join("history.json"),
            serde_json::to_vec(&history).unwrap(),
        )
        .unwrap();
        let duplicate = parent.join("Kyuubiki-beam-1");
        std::fs::create_dir(&duplicate).unwrap();
        for item in std::fs::read_dir(third).unwrap() {
            let item = item.unwrap();
            std::fs::copy(item.path(), duplicate.join(item.file_name())).unwrap();
        }
        let duplicated = history::read(&parent).unwrap();
        assert_eq!(duplicated.skipped, 3);
        assert_eq!(duplicated.runs.len(), 2);
        std::fs::write(duplicate.join("predictions.json"), b"{}").unwrap();
        let corrupt = history::read(&parent).unwrap();
        assert_eq!(corrupt.skipped, 2);
        assert_eq!(corrupt.runs.len(), 3);
        sweep::live_check(addr, &agent, &parent);
    }
}
