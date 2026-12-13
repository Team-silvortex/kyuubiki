use super::sweep::{
    ExperimentDesign, ExperimentRequest, JointReport, JointRequest, ObservationRequest,
    PrecisionReport, PrecisionRequest, ResourceReport, ResourceRequest, SequenceReport,
    SetupBudget, SetupReport,
};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
pub async fn plan_study_joint(input: ExperimentRequest) -> Result<ExperimentDesign, String> {
    tauri::async_runtime::spawn_blocking(move || input.estimate().map_err(|e| e.to_string()))
        .await
        .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn study_joint_setup(
    input: JointRequest,
    budget: SetupBudget,
) -> Result<SetupReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        input.assess_setup(budget).map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn plan_study_sequence(
    input: ResourceRequest,
    sensor_nm: u32,
    steps: usize,
) -> Result<SequenceReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        input
            .replay_sequence(sensor_nm, steps)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn plan_study_resources(input: ResourceRequest) -> Result<ResourceReport, String> {
    tauri::async_runtime::spawn_blocking(move || input.estimate().map_err(|e| e.to_string()))
        .await
        .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn plan_study_precision(input: PrecisionRequest) -> Result<PrecisionReport, String> {
    tauri::async_runtime::spawn_blocking(move || input.estimate().map_err(|e| e.to_string()))
        .await
        .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub fn study_joint(input: JointRequest) -> Result<JointReport, String> {
    input.estimate().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_study_joint(
    window: tauri::WebviewWindow,
    observation: ObservationRequest,
) -> Result<Option<JointReport>, String> {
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
        JointRequest::reopen(&path, observation)
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|_| "study_unavailable".to_owned())?
}

#[tauri::command]
pub async fn save_study_joint(
    window: tauri::WebviewWindow,
    input: JointRequest,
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
