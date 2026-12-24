fn spawn_background_command(mut command: Command, failure_context: &str) -> Result<(), String> {
    command
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .stdin(Stdio::null());

    command
        .spawn()
        .map_err(|error| format!("failed to {failure_context}: {error}"))?;

    Ok(())
}

fn current_platform_binary_name(crate_name: &str) -> String {
    if cfg!(target_os = "windows") {
        format!("{crate_name}.exe")
    } else {
        crate_name.to_string()
    }
}

fn installed_app_candidates(product_name: &str) -> Vec<PathBuf> {
    if !cfg!(target_os = "macos") {
        return Vec::new();
    }

    let app_name = format!("{product_name}.app");
    let mut candidates = vec![PathBuf::from("/Applications").join(&app_name)];
    if let Some(home) = std::env::var_os("HOME") {
        candidates.push(PathBuf::from(home).join("Applications").join(app_name));
    }
    candidates
}

// Reorder known locations only: an arbitrary .app next to a downloaded Hub isn't a candidate.
#[cfg(target_os = "macos")]
fn prefer_paired_macos_bundle(candidates: &mut [PathBuf], hub_exe: &Path) {
    let Some(macos) = hub_exe.parent().filter(|p| p.ends_with("Contents/MacOS")) else {
        return;
    };
    let Some(hub) = macos.parent().and_then(Path::parent) else {
        return;
    };
    if !hub.ends_with("Kyuubiki Hub.app") {
        return;
    }
    if let Some(index) = candidates.iter().position(|p| {
        p.extension().is_some_and(|ext| ext == "app") && p.parent() == hub.parent()
    }) {
        candidates[..=index].rotate_right(1);
    }
}

#[cfg(target_os = "macos")]
fn macos_open(path: &Path) -> Result<(), String> {
    // Wait for Launch Services' answer, not for the opened application to exit.
    let output = Command::new("/usr/bin/open")
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("failed to open {}: {e}", path.display()))?;
    if !output.status.success() {
        return Err(format!(
            "failed to open {} ({}): {}",
            path.display(),
            output.status,
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(())
}

fn built_app_candidates(app_dir: &str, product_name: &str, crate_name: &str) -> Vec<PathBuf> {
    let root = workspace_root();
    let shared_tauri_target = root
        .join("target")
        .join("desktop-cache")
        .join(current_desktop_platform());
    let legacy_tauri_target = root.join("apps").join(app_dir).join("src-tauri").join("target");
    let binary_name = current_platform_binary_name(crate_name);

    if cfg!(target_os = "macos") {
        let mut candidates = installed_app_candidates(product_name);
        for tauri_target in [shared_tauri_target, legacy_tauri_target] {
            candidates.extend([
                tauri_target
                    .join("release")
                    .join("bundle")
                    .join("macos")
                    .join(format!("{product_name}.app")),
                tauri_target
                    .join("debug")
                    .join("bundle")
                    .join("macos")
                    .join(format!("{product_name}.app")),
                tauri_target.join("release").join(&binary_name),
                tauri_target.join("debug").join(&binary_name),
            ]);
        }
        #[cfg(target_os = "macos")]
        if let Ok(exe) = std::env::current_exe() {
            prefer_paired_macos_bundle(&mut candidates, &exe);
        }
        candidates
    } else if cfg!(target_os = "windows") {
        [shared_tauri_target, legacy_tauri_target]
            .into_iter()
            .flat_map(|tauri_target| {
                [
                    tauri_target.join("release").join(&binary_name),
                    tauri_target.join("debug").join(&binary_name),
                ]
            })
            .collect()
    } else {
        [shared_tauri_target, legacy_tauri_target]
            .into_iter()
            .flat_map(|tauri_target| {
                [
                    tauri_target
                        .join("release")
                        .join("bundle")
                        .join("appimage")
                        .join(format!("{product_name}.AppImage")),
                    tauri_target
                        .join("debug")
                        .join("bundle")
                        .join("appimage")
                        .join(format!("{product_name}.AppImage")),
                    tauri_target.join("release").join(&binary_name),
                    tauri_target.join("debug").join(&binary_name),
                ]
            })
            .collect()
    }
}

fn current_desktop_platform() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(target_os = "windows") {
        "windows"
    } else {
        "linux"
    }
}

fn desktop_app_path(
    app_dir: &str,
    product_name: &str,
    crate_name: &str,
    installed: Option<&[kyuubiki_installer::DesktopBundleEntrypoint]>,
) -> Option<PathBuf> {
    if let Some(entries) = installed {
        let component = app_dir.strip_suffix("-gui")?;
        let entry = entries.iter().find(|e| e.component_id == component)?;
        return Some(if cfg!(target_os = "macos") {
            entry.bundle_path.clone()
        } else {
            entry.executable_path.clone()
        });
    }
    built_app_candidates(app_dir, product_name, crate_name)
        .into_iter()
        .find(|path| path.exists())
}

fn launch_built_desktop_app(app_dir: &str, product_name: &str, crate_name: &str) -> Result<String, String> {
    let installed = kyuubiki_installer::managed_desktop_set("hub")?;
    let candidate = desktop_app_path(app_dir, product_name, crate_name, installed.as_deref())
        .ok_or_else(|| format!("no built desktop app found for {product_name}"))?;

    #[cfg(target_os = "macos")]
    if candidate.extension().is_some_and(|ext| ext == "app") {
        macos_open(&candidate)?;
    } else {
        spawn_background_command(Command::new(&candidate), &format!("launch {}", candidate.display()))?;
    }
    #[cfg(not(target_os = "macos"))]
    if cfg!(target_os = "windows") {
        let mut command = Command::new("cmd");
        command.arg("/C").arg("start").arg("").arg(&candidate);
        spawn_background_command(command, &format!("open {}", candidate.display()))?;
    } else {
        let command = Command::new(&candidate);
        spawn_background_command(command, &format!("launch {}", candidate.display()))?;
    }

    Ok(format!("launched built {} from {}", product_name, candidate.display()))
}

fn launch_desktop_app_with_fallback(
    app_dir: &str,
    label: &str,
    product_name: &str,
    crate_name: &str,
) -> Result<String, String> {
    match launch_built_desktop_app(app_dir, product_name, crate_name) {
        Ok(message) => Ok(message),
        Err(error) => Err(format!(
            "{error}. Install {product_name} or build its desktop bundle first; Hub no longer falls back to the {label} dev shell."
        )),
    }
}

fn open_host_path(path: &Path) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    macos_open(path)?;
    #[cfg(not(target_os = "macos"))]
    if cfg!(target_os = "windows") {
        let mut command = Command::new("cmd");
        command.arg("/C").arg("start").arg("").arg(path);
        spawn_background_command(command, &format!("open {}", path.display()))?;
    } else {
        let mut command = Command::new("xdg-open");
        command.arg(path);
        spawn_background_command(command, &format!("open {}", path.display()))?;
    }

    Ok(format!("opened {}", path.display()))
}

#[cfg(all(test, target_os = "macos"))]
mod macos_launch_tests {
    use super::*;

    #[test]
    fn paired_bundle_wins_only_within_the_existing_search_list() {
        let installed = PathBuf::from("/Applications/Kyuubiki Workbench.app");
        let built = PathBuf::from("/build/Kyuubiki Workbench.app");
        let original = [installed.clone(), built.clone()];
        for unrelated in ["/Downloads/Kyuubiki Hub.app/Contents/MacOS/hub", "/build/hub"] {
            let mut candidates = original.clone();
            prefer_paired_macos_bundle(&mut candidates, Path::new(unrelated));
            assert_eq!(candidates, original);
        }
        let mut candidates = original;
        prefer_paired_macos_bundle(&mut candidates, Path::new("/build/Kyuubiki Hub.app/Contents/MacOS/hub"));
        assert_eq!(candidates, [built, installed]);
    }

    #[test]
    fn launch_services_rejection_is_not_a_successful_open() {
        let absent = std::env::temp_dir().join(format!("kyuubiki-absent-{}.app", std::process::id()));
        assert!(!absent.exists());
        assert!(macos_open(&absent).unwrap_err().contains("failed to open"));
    }
}
