use super::{desktop_app_path, study_pipe};
use serde_json::Value;
use std::{
    path::PathBuf,
    process::{Command, Stdio},
};
use tauri::{State, WebviewWindow, ipc::Channel};

fn workbench() -> Option<PathBuf> {
    let binary = "kyuubiki-workbench-gui";
    let installed = kyuubiki_installer::managed_desktop_set("hub").ok()?;
    desktop_app_path(
        "workbench-gui",
        "Kyuubiki Workbench",
        binary,
        installed.as_deref(),
    )
    .map(|path| {
        if cfg!(target_os = "macos") && path.extension().is_some_and(|v| v == "app") {
            path.join("Contents/MacOS").join(binary)
        } else {
            path
        }
    })
    .filter(|path| path.is_file())
}

#[tauri::command]
pub(crate) fn open_study_window(
    window: WebviewWindow,
    state: State<'_, study_pipe::Link>,
    id: String,
    events: Channel<Value>,
) -> Result<u32, &'static str> {
    if window.label() != "main" || !study_pipe::valid_id(&id) {
        return Err("study:visit");
    }
    let executable = workbench().ok_or("study:missing_workbench")?;
    // This process owns a new, blank study. Never navigate an existing user's
    // document, pass a user-supplied command or inherit provider environment.
    let mut command = Command::new(executable);
    command.env_clear();
    for key in [
        "HOME",
        "PATH",
        "LANG",
        "LC_ALL",
        "TMPDIR",
        "XDG_RUNTIME_DIR",
        "XDG_DATA_HOME",
        "XDG_STATE_HOME",
        "XDG_CONFIG_HOME",
        "XDG_CACHE_HOME",
        "XDG_SESSION_TYPE",
        "WAYLAND_DISPLAY",
        "DISPLAY",
        "XAUTHORITY",
        "DBUS_SESSION_BUS_ADDRESS",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "KYUUBIKI_RUNTIME_STATE_ROOT",
        "KYUUBIKI_DESKTOP_SOURCE_MODE",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // no extra console
    }
    state.connect(id.clone(), true, events, || {
        let mut child = command
            .arg("--study-visit")
            .arg(id)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "study:launch")?;
        let pid = child.id();
        let input = child.stdout.take();
        let output = child.stdin.take();
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok((input.ok_or("study:pipe")?, output.ok_or("study:pipe")?, pid))
    })
}

#[tauri::command]
pub(crate) fn write_study_window(
    state: State<'_, study_pipe::Link>,
    id: String,
    data: Value,
) -> Result<(), &'static str> {
    state.send(&id, data)
}

#[tauri::command]
pub(crate) fn close_study_visit(state: State<'_, study_pipe::Link>, id: String) {
    state.close(&id, None);
}
