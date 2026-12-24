use crate::study_pipe;
use serde_json::Value;
use std::{
    io::IsTerminal,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{State, WebviewWindow, ipc::Channel};

static CLAIMED: AtomicBool = AtomicBool::new(false);

pub(super) fn visit_id() -> Option<String> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != "--study-visit"
        || std::io::stdin().is_terminal()
        || std::io::stdout().is_terminal()
    {
        return None;
    }
    let id = args.next()?.into_string().ok()?;
    (study_pipe::valid_id(&id) && args.next().is_none()).then_some(id)
}

#[tauri::command]
pub(crate) fn attach_study_visit(
    window: WebviewWindow,
    state: State<'_, study_pipe::Link>,
    events: Channel<Value>,
) -> Result<String, &'static str> {
    let id = visit_id().ok_or("study:missing")?;
    if window.label() != "study" || CLAIMED.swap(true, Ordering::AcqRel) {
        return Err("study:claimed");
    }
    state.connect(id.clone(), false, events, || {
        Ok((std::io::stdin(), std::io::stdout(), id))
    })
}

#[tauri::command]
pub(crate) fn write_study_visit(
    state: State<'_, study_pipe::Link>,
    id: String,
    data: Value,
) -> Result<(), &'static str> {
    state.send(&id, data)
}

#[tauri::command]
pub(crate) fn study_checkpoint(
    window: WebviewWindow,
    state: State<'_, kyuubiki_desktop_runtime::StudyCheckpoints>,
    request: kyuubiki_desktop_runtime::StudyCheckpointRequest,
) -> Result<Value, String> {
    if window.label() != "study" || !CLAIMED.load(Ordering::Acquire) || visit_id().is_none() {
        return Err("study:missing".into());
    }
    state.execute(request)
}

#[tauri::command]
pub(crate) fn focus_study_visit(window: WebviewWindow) -> Result<(), &'static str> {
    if window.label() != "study" || !CLAIMED.load(Ordering::Acquire) {
        return Err("study:missing");
    }
    window
        .show()
        .and_then(|_| window.set_focus())
        .map_err(|_| "study:focus")
}
