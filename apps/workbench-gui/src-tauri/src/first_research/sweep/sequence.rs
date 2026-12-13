//! A renderer can advance only the journal chosen in a native folder picker.
use super::sweep::{
    ManualSetup, ResourceRequest, SensorQuote, SequenceCheckpoint, SequenceEvent, SequenceWriter,
    SupplementPlan, SupplementStress,
};
use serde::Serialize;
use std::{
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
pub struct ActiveLog(Arc<Mutex<Option<SequenceWriter>>>);

#[derive(Serialize)]
pub struct Opened {
    directory: String,
    log: SequenceCheckpoint,
}

async fn choose(
    window: tauri::WebviewWindow,
    active: tauri::State<'_, ActiveLog>,
    create: Option<(ResourceRequest, u32, Option<ManualSetup>)>,
) -> Result<Option<Opened>, String> {
    let picker = window.dialog().file().set_parent(&window);
    let Some((folder, opened)) = tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = picker.blocking_pick_folder() else {
            return Ok::<_, String>(None);
        };
        let mut dir = selected.into_path().map_err(|e| e.to_string())?;
        let result = if let Some((input, sensor, manual)) = create {
            let stamp = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_nanos();
            dir.push(format!("Kyuubiki-sequence-{stamp}"));
            SequenceCheckpoint::create(&dir, input, sensor, manual)
        } else {
            SequenceCheckpoint::reopen(&dir)
        };
        let log = result.map_err(|e| e.to_string())?;
        let directory = dir.to_string_lossy().into_owned();
        Ok(Some((dir, Opened { directory, log })))
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())??
    else {
        return Ok(None);
    };
    *active
        .0
        .lock()
        .map_err(|_| "study_unavailable".to_owned())? = Some(SequenceWriter::new(&folder));
    Ok(Some(opened))
}

#[tauri::command]
pub async fn create_study_log(
    window: tauri::WebviewWindow,
    active: tauri::State<'_, ActiveLog>,
    input: ResourceRequest,
    sensor_nm: u32,
    manual: Option<ManualSetup>,
) -> Result<Option<Opened>, String> {
    choose(window, active, Some((input, sensor_nm, manual))).await
}

#[tauri::command]
pub async fn open_study_log(
    window: tauri::WebviewWindow,
    active: tauri::State<'_, ActiveLog>,
) -> Result<Option<Opened>, String> {
    choose(window, active, None).await
}

#[tauri::command]
pub async fn plan_study_supplement(
    active: tauri::State<'_, ActiveLog>,
    revision: String,
    upgrade: Option<SensorQuote>,
    stress: Option<SupplementStress>,
) -> Result<SupplementPlan, String> {
    let writers = Arc::clone(&active.0);
    tauri::async_runtime::spawn_blocking(move || {
        let lock = writers.lock().map_err(|_| "study_unavailable".to_owned())?;
        let writer = lock.as_ref().ok_or("open a sequence first")?;
        match stress {
            Some(bounds) => writer.plan_robust_supplement(&revision, upgrade, bounds),
            None => writer.plan_supplement(&revision, upgrade),
        }
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn append_study_log(
    active: tauri::State<'_, ActiveLog>,
    entry: SequenceEvent,
) -> Result<SequenceCheckpoint, String> {
    let writers = Arc::clone(&active.0);
    tauri::async_runtime::spawn_blocking(move || {
        writers
            .lock()
            .map_err(|_| "study_unavailable".to_owned())?
            .as_mut()
            .ok_or("open a sequence first")?
            .submit(entry)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}
