use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::desktop::host_platform;

type RunnerResult<T> = Result<T, String>;

struct IconVariant {
    app_key: &'static str,
    label: &'static str,
    color: &'static str,
}

const ICON_VARIANTS: &[IconVariant] = &[
    IconVariant {
        app_key: "hub",
        label: "H",
        color: "#15C4D8",
    },
    IconVariant {
        app_key: "installer",
        label: "I",
        color: "#F5A623",
    },
    IconVariant {
        app_key: "workbench",
        label: "W",
        color: "#FF6B57",
    },
];

pub(crate) fn run_generate_desktop_icon_variants(
    root: &Path,
    args: Vec<OsString>,
) -> RunnerResult<u8> {
    if args.iter().any(|arg| arg == "--help" || arg == "-h") {
        print_help();
        return Ok(0);
    }
    let linux_only = args.len() == 1 && args[0] == "--linux-sizes";
    if !args.is_empty() && !linux_only {
        return Err("expected no arguments or --linux-sizes".to_string());
    }
    if host_platform().as_str() != "macos" {
        return Err("desktop icon variant generation requires macOS sips/iconutil/AppKit".into());
    }

    let base_png = root.join("assets/icons/app/kyuubiki.png");
    let swift_script = root.join("scripts/generate_desktop_icon_badge.swift");
    for variant in ICON_VARIANTS {
        let app = root.join(format!("apps/{}-gui", variant.app_key));
        let target_dir = app.join("src-tauri/icons");
        if !linux_only {
            generate_variant(root, &target_dir, &base_png, &swift_script, variant)?;
        }
        let source = target_dir.join("kyuubiki-app.png");
        let icons = target_dir.join("linux");
        std::fs::create_dir_all(&icons).map_err(|e| e.to_string())?;
        for size in ["32", "48", "128", "256"] {
            run_status(
                root,
                "sips",
                [
                    "-z".into(),
                    size.into(),
                    size.into(),
                    source.as_os_str().into(),
                    "--out".into(),
                    icons.join(format!("{size}.png")).into_os_string(),
                ],
            )?;
        }
    }
    if !linux_only {
        crate::desktop_shared_sync::sync_icon_mirrors(root, &mut Default::default())?;
    }
    println!(
        "generated {} for Hub, Installer and Workbench",
        if linux_only {
            "Linux menu sizes"
        } else {
            "desktop icons and Linux menu sizes"
        }
    );
    Ok(0)
}

fn generate_variant(
    root: &Path,
    target_dir: &Path,
    base_png: &Path,
    swift_script: &Path,
    variant: &IconVariant,
) -> RunnerResult<()> {
    std::fs::create_dir_all(target_dir)
        .map_err(|error| format!("failed to create {}: {error}", target_dir.display()))?;
    let png_path = target_dir.join("kyuubiki-app.png");
    let icns_path = target_dir.join("kyuubiki-app.icns");
    let ico_path = target_dir.join("kyuubiki-app.ico");

    run_status(
        root,
        "swift",
        vec![
            swift_script.as_os_str().to_os_string(),
            base_png.as_os_str().to_os_string(),
            png_path.as_os_str().to_os_string(),
            OsString::from(variant.label),
            OsString::from(variant.color),
        ],
    )?;
    generate_iconset(root, &png_path, &icns_path)?;
    generate_ico(root, &png_path, &ico_path, variant.app_key)
}

fn generate_iconset(root: &Path, png_path: &Path, icns_path: &Path) -> RunnerResult<()> {
    let iconset_dir = unique_temp_iconset_dir()?;
    for (size, name) in [
        (16, "icon_16x16.png"),
        (32, "icon_16x16@2x.png"),
        (32, "icon_32x32.png"),
        (64, "icon_32x32@2x.png"),
        (128, "icon_128x128.png"),
        (256, "icon_128x128@2x.png"),
        (256, "icon_256x256.png"),
        (512, "icon_256x256@2x.png"),
        (512, "icon_512x512.png"),
    ] {
        run_status(
            root,
            "sips",
            vec![
                OsString::from("-z"),
                OsString::from(size.to_string()),
                OsString::from(size.to_string()),
                png_path.as_os_str().to_os_string(),
                OsString::from("--out"),
                iconset_dir.join(name).into_os_string(),
            ],
        )?;
    }
    std::fs::copy(png_path, iconset_dir.join("icon_512x512@2x.png"))
        .map_err(|error| format!("failed to copy iconset source: {error}"))?;
    remove_file_if_exists(icns_path)?;
    run_status(
        root,
        "iconutil",
        vec![
            OsString::from("--convert"),
            OsString::from("icns"),
            OsString::from("--output"),
            icns_path.as_os_str().to_os_string(),
            iconset_dir.as_os_str().to_os_string(),
        ],
    )?;
    std::fs::remove_dir_all(&iconset_dir)
        .map_err(|error| format!("failed to remove {}: {error}", iconset_dir.display()))?;
    Ok(())
}

fn generate_ico(root: &Path, png_path: &Path, ico_path: &Path, app_key: &str) -> RunnerResult<()> {
    let source_png = std::env::temp_dir().join(format!("kyuubiki-{app_key}-ico.png"));
    run_status(
        root,
        "sips",
        vec![
            OsString::from("-z"),
            OsString::from("256"),
            OsString::from("256"),
            png_path.as_os_str().to_os_string(),
            OsString::from("--out"),
            source_png.as_os_str().to_os_string(),
        ],
    )?;
    run_status(
        root,
        "sips",
        vec![
            OsString::from("-s"),
            OsString::from("format"),
            OsString::from("ico"),
            source_png.as_os_str().to_os_string(),
            OsString::from("--out"),
            ico_path.as_os_str().to_os_string(),
        ],
    )?;
    remove_file_if_exists(&source_png)?;
    Ok(())
}

fn run_status<I>(root: &Path, program: &str, args: I) -> RunnerResult<()>
where
    I: IntoIterator<Item = OsString>,
{
    let status = Command::new(program)
        .args(args)
        .current_dir(root)
        .stdout(Stdio::null())
        .status()
        .map_err(|error| format!("failed to run {program}: {error}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("{program} failed"))
    }
}

fn unique_temp_iconset_dir() -> RunnerResult<PathBuf> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let path = std::env::temp_dir().join(format!(
        "kyuubiki-iconset-{}-{nanos}.iconset",
        std::process::id()
    ));
    std::fs::create_dir_all(&path)
        .map_err(|error| format!("failed to create {}: {error}", path.display()))?;
    Ok(path)
}

fn remove_file_if_exists(path: &Path) -> RunnerResult<()> {
    if path.exists() {
        std::fs::remove_file(path)
            .map_err(|error| format!("failed to remove {}: {error}", path.display()))?;
    }
    Ok(())
}

fn print_help() {
    println!(
        "generate-desktop-icon-variants\n\n\
Usage:\n  ./scripts/kyuubiki generate-desktop-icon-variants [--linux-sizes]\n\n\
Generates Hub, Installer, and Workbench desktop icon variants from \
assets/icons/app/kyuubiki.png, directly into the Tauri icon directories; syncs runtime UI, dock, and \
frontend public icon copies. Requires macOS swift, sips, and iconutil."
    );
}
