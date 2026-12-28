use kyuubiki_desktop_runtime::{
    ServiceMode, ServiceStatusSummary, append_desktop_provenance_record,
    prepare_desktop_provenance_ledger,
    read_global_language_preference as desktop_read_global_language_preference,
    read_runtime_log as read_shared_runtime_log,
    report_packaged_boot_ready as desktop_report_packaged_boot_ready,
    service_restart as desktop_service_restart, service_start as desktop_service_start,
    service_status as desktop_service_status, service_stop as desktop_service_stop,
    summarize_service_status as desktop_summarize_service_status,
    write_global_language_preference as desktop_write_global_language_preference,
};
use serde::Serialize;
use serde_json::json;
use std::time::{SystemTime, UNIX_EPOCH};
mod first_research;
#[path = "../../../desktop-shared/native/lese.rs"]
mod lese;
#[path = "../../../desktop-shared/native/study_pipe.rs"]
mod study_pipe;
mod study_window;

#[derive(Serialize)]
struct ServiceStatusPayload {
    rendered: String,
    summary: ServiceStatusSummary,
}

#[derive(Serialize)]
struct WorkbenchEnvironmentPayload {
    workbench_url: String,
    orchestrator_url: String,
    deployment_mode: String,
}

#[derive(Serialize)]
struct RuntimeLogPayload {
    service: String,
    rendered: String,
}

#[derive(Serialize)]
struct DesktopPreferencesPayload {
    language: String,
}

#[tauri::command]
async fn project_operator(
    request: kyuubiki_desktop_runtime::ProjectOperatorRequest,
) -> Result<kyuubiki_desktop_runtime::ProjectOperatorStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        kyuubiki_desktop_runtime::project_operator(request)
    })
    .await
    .map_err(|_| "project_operator_unavailable".to_string())?
}

#[tauri::command]
async fn store_catalog(
    request: kyuubiki_desktop_runtime::store_download::CatalogRequest,
    identity: tauri::State<'_, kyuubiki_desktop_runtime::store_identity::StoreIdentity>,
) -> Result<kyuubiki_desktop_runtime::store_download::CatalogPage, String> {
    let identity = identity.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        kyuubiki_desktop_runtime::store_download::catalog(&identity, request).map_err(str::to_owned)
    })
    .await
    .map_err(|_| "catalog_unavailable".to_string())?
}

#[tauri::command]
async fn store_download(
    request: kyuubiki_desktop_runtime::store_download::DownloadRequest,
    downloads: tauri::State<'_, kyuubiki_desktop_runtime::store_download::StoreDownloads>,
    identity: tauri::State<'_, kyuubiki_desktop_runtime::store_identity::StoreIdentity>,
) -> Result<Vec<kyuubiki_desktop_runtime::store_download::DownloadView>, String> {
    let downloads = downloads.inner().clone();
    let identity = identity.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        downloads.handle(&identity, request).map_err(str::to_owned)
    })
    .await
    .map_err(|_| "download_operation_failed".to_string())?
}

#[tauri::command]
async fn store_identity(
    request: kyuubiki_desktop_runtime::store_identity::IdentityRequest,
    identity: tauri::State<'_, kyuubiki_desktop_runtime::store_identity::StoreIdentity>,
) -> Result<kyuubiki_desktop_runtime::store_identity::IdentityStatus, String> {
    let identity = identity.inner().clone();
    tauri::async_runtime::spawn_blocking(move || identity.handle(request).map_err(str::to_owned))
        .await
        .map_err(|_| "identity_unavailable".to_string())?
}

#[tauri::command]
async fn open_store_account_portal(origin: String, language: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        kyuubiki_desktop_runtime::open_store_account_portal(&origin, &language)
    })
    .await
    .map_err(|_| "System browser request failed".to_string())?
}

#[tauri::command]
fn get_workbench_panel_layout()
-> Result<Option<kyuubiki_desktop_runtime::WorkbenchPanelLayout>, String> {
    kyuubiki_desktop_runtime::read_workbench_panel_layout()
}

#[tauri::command]
fn direct_execution_journal(
    payload: kyuubiki_desktop_runtime::DirectExecutionJournalRequest,
) -> Result<serde_json::Value, String> {
    kyuubiki_desktop_runtime::direct_execution_journal(payload)
}

#[tauri::command]
fn list_checkpoint_intents() -> Result<Vec<kyuubiki_desktop_runtime::CheckpointIntent>, String> {
    kyuubiki_desktop_runtime::list_checkpoint_intents()
}

#[tauri::command]
fn reserve_checkpoint_intent(
    payload: kyuubiki_desktop_runtime::CheckpointIntent,
) -> Result<kyuubiki_desktop_runtime::CheckpointReservation, String> {
    kyuubiki_desktop_runtime::reserve_checkpoint_intent(payload)
}

#[tauri::command]
fn bind_checkpoint_receipt(
    payload: kyuubiki_desktop_runtime::CheckpointIntent,
    digest: String,
) -> Result<(), String> {
    kyuubiki_desktop_runtime::bind_checkpoint_receipt(payload, digest)
}

#[tauri::command]
fn remove_checkpoint_intent(key: String, request_id: String) -> Result<(), String> {
    kyuubiki_desktop_runtime::remove_checkpoint_intent(key, request_id)
}

#[tauri::command]
fn set_workbench_panel_layout(
    payload: kyuubiki_desktop_runtime::WorkbenchPanelLayout,
) -> Result<kyuubiki_desktop_runtime::WorkbenchPanelLayout, String> {
    kyuubiki_desktop_runtime::write_workbench_panel_layout(payload)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkbenchGuardedMutationPayload {
    action: String,
    mode: Option<String>,
}

#[tauri::command]
fn service_status() -> Result<ServiceStatusPayload, String> {
    let rendered = desktop_service_status()?;
    Ok(ServiceStatusPayload {
        summary: desktop_summarize_service_status(&rendered),
        rendered,
    })
}

#[tauri::command]
fn packaged_boot_ready() -> Result<String, String> {
    desktop_report_packaged_boot_ready("workbench")
}

fn parse_service_mode(mode: Option<&str>) -> ServiceMode {
    match mode {
        Some("cloud") => ServiceMode::Cloud,
        Some("distributed") => ServiceMode::Distributed,
        Some("default") => ServiceMode::Default,
        _ => ServiceMode::Local,
    }
}

const WORKBENCH_GUARDED_MUTATION_AUDIT_FILE: &str = "workbench-guarded-mutations.jsonl";

fn audit_timestamp() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn append_workbench_guarded_mutation_audit(
    payload: &WorkbenchGuardedMutationPayload,
    status: &str,
    detail: &str,
) -> Result<(), String> {
    let record = json!({
        "schema_version": "kyuubiki.workbench-guarded-mutation-provenance/v1",
        "ts": audit_timestamp(),
        "action": payload.action,
        "mode": payload.mode,
        "status": status,
        "detail": detail,
    });
    append_desktop_provenance_record(WORKBENCH_GUARDED_MUTATION_AUDIT_FILE, &record).map(|_| ())
}

#[tauri::command]
fn guarded_mutation_action(payload: WorkbenchGuardedMutationPayload) -> Result<String, String> {
    prepare_desktop_provenance_ledger(WORKBENCH_GUARDED_MUTATION_AUDIT_FILE).map_err(|error| {
        format!("guarded Workbench action blocked by invalid provenance ledger: {error}")
    })?;
    let result = match payload.action.as_str() {
        "service_start" => desktop_service_start(parse_service_mode(payload.mode.as_deref())),
        "service_restart" => desktop_service_restart(parse_service_mode(payload.mode.as_deref())),
        "service_stop" => desktop_service_stop(),
        other => Err(format!("unsupported guarded workbench action: {other}")),
    };

    let audit_result = match &result {
        Ok(detail) => append_workbench_guarded_mutation_audit(&payload, "ok", detail),
        Err(detail) => append_workbench_guarded_mutation_audit(&payload, "failed", detail),
    };
    match (result, audit_result) {
        (Ok(detail), Ok(())) => Ok(detail),
        (Err(detail), Ok(())) => Err(detail),
        (Ok(detail), Err(audit_error)) => Err(format!(
            "Workbench action completed but provenance persistence failed; inspect state before retry: {audit_error}; action detail: {detail}"
        )),
        (Err(detail), Err(audit_error)) => Err(format!(
            "{detail}; failed action provenance could not be persisted: {audit_error}"
        )),
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LogPayload {
    service: String,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopPreferencesInputPayload {
    language: String,
}

#[tauri::command]
fn read_runtime_log(payload: LogPayload) -> Result<RuntimeLogPayload, String> {
    Ok(RuntimeLogPayload {
        service: payload.service.clone(),
        rendered: read_shared_runtime_log(&payload.service, 180)?,
    })
}

#[derive(Serialize)]
#[serde(untagged)]
enum WorkbenchVisit {
    Project(kyuubiki_desktop_runtime::project_handoff::Ticket),
    Research(kyuubiki_desktop_runtime::project_handoff::first_research::Visit),
}

#[tauri::command]
fn claim_project_handoff(research_only: Option<bool>) -> Result<Option<WorkbenchVisit>, String> {
    use kyuubiki_desktop_runtime::project_handoff;
    if !research_only.unwrap_or(false) {
        if let Some(ticket) = project_handoff::claim()? {
            return Ok(Some(WorkbenchVisit::Project(ticket)));
        }
    }
    Ok(project_handoff::first_research::claim()?.map(WorkbenchVisit::Research))
}

#[tauri::command]
fn finish_first_research(id: String, visible: bool, agent: Option<String>) -> Result<(), String> {
    kyuubiki_desktop_runtime::project_handoff::first_research::finish(&id, visible, agent)
}

#[tauri::command]
fn finish_project_handoff(
    id: String,
    selected: Option<String>,
    reason: Option<kyuubiki_desktop_runtime::project_handoff::FailureReason>,
) -> Result<(), String> {
    kyuubiki_desktop_runtime::project_handoff::finish(&id, selected.as_deref(), reason)
}

#[tauri::command]
fn workbench_environment() -> WorkbenchEnvironmentPayload {
    WorkbenchEnvironmentPayload {
        workbench_url: "http://127.0.0.1:3000".to_string(),
        orchestrator_url: "http://127.0.0.1:4000".to_string(),
        deployment_mode: std::env::var("KYUUBIKI_DEPLOYMENT_MODE")
            .unwrap_or_else(|_| "local".to_string()),
    }
}

#[tauri::command]
fn get_global_language_preference() -> DesktopPreferencesPayload {
    DesktopPreferencesPayload {
        language: desktop_read_global_language_preference().unwrap_or_else(|| "en".to_string()),
    }
}

#[tauri::command]
fn set_global_language_preference(
    payload: DesktopPreferencesInputPayload,
) -> Result<DesktopPreferencesPayload, String> {
    Ok(DesktopPreferencesPayload {
        language: desktop_write_global_language_preference(&payload.language)?,
    })
}

#[cfg(feature = "lab-candidate")]
mod lab_candidate;

fn main() {
    let mut context = tauri::generate_context!();
    if study_window::visit_id().is_some() {
        let window = &mut context.config_mut().app.windows[0];
        window.label = "study".into();
        window.url = tauri::WebviewUrl::App("study.html".into());
        window.title = "Kyuubiki Workbench · Lese".into();
    }
    let builder = tauri::Builder::default();
    #[cfg(feature = "lab-candidate")]
    let builder = builder.setup(lab_candidate::setup);
    builder
        .plugin(tauri_plugin_dialog::init())
        .manage(study_pipe::Link::default())
        .manage(kyuubiki_desktop_runtime::StudyCheckpoints::default())
        .manage(first_research::Session::default())
        .manage(first_research::sweep::sequence::ActiveLog::default())
        .manage(kyuubiki_desktop_runtime::store_identity::StoreIdentity::default())
        .manage(kyuubiki_desktop_runtime::store_download::StoreDownloads::default())
        .invoke_handler(tauri::generate_handler![
            study_window::attach_study_visit,
            study_window::write_study_visit,
            study_window::focus_study_visit,
            study_window::study_checkpoint,
            lese::lese_execute,
            lese::lese_reply,
            open_store_account_portal,
            store_identity,
            store_download,
            project_operator,
            store_catalog,
            service_status,
            packaged_boot_ready,
            read_runtime_log,
            workbench_environment,
            claim_project_handoff,
            finish_project_handoff,
            finish_first_research,
            first_research::study_agent,
            first_research::history::study_history,
            first_research::history::screen_studies,
            first_research::sweep::run_study_sweep,
            first_research::sweep::open_study_sweep,
            first_research::sweep::study_design_budget,
            first_research::sweep::study_infill_plan,
            first_research::sweep::study_manufacturing_screen,
            first_research::sweep::study_manufacturing_optimum,
            first_research::sweep::study_observation,
            first_research::sweep::study_calibration,
            first_research::sweep::joint::study_joint,
            first_research::sweep::joint::study_joint_setup,
            first_research::sweep::joint::plan_study_precision,
            first_research::sweep::joint::plan_study_resources,
            first_research::sweep::joint::plan_study_sequence,
            first_research::sweep::sequence::create_study_log,
            first_research::sweep::sequence::open_study_log,
            first_research::sweep::sequence::append_study_log,
            first_research::sweep::sequence::plan_study_supplement,
            first_research::sweep::joint::plan_study_joint,
            first_research::sweep::joint::open_study_joint,
            first_research::sweep::joint::save_study_joint,
            first_research::sweep::study_repeats,
            first_research::sweep::open_study_repeats,
            first_research::sweep::save_study_repeats,
            first_research::run_study,
            first_research::stop_study,
            get_global_language_preference,
            set_global_language_preference,
            get_workbench_panel_layout,
            list_checkpoint_intents,
            direct_execution_journal,
            reserve_checkpoint_intent,
            bind_checkpoint_receipt,
            remove_checkpoint_intent,
            set_workbench_panel_layout,
            guarded_mutation_action
        ])
        .run(context)
        .expect("failed to run kyuubiki workbench gui");
}
