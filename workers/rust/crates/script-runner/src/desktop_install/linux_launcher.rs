//! Validate the Linux menu entry against files in this package, not the host icon cache.
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

type Check<T> = Result<T, String>;

fn entry_fields(text: &str) -> Check<BTreeMap<&str, &str>> {
    let mut fields = BTreeMap::new();
    let mut inside = false;
    let mut seen = false;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            inside = line == "[Desktop Entry]";
            if inside && seen {
                return Err("duplicate Desktop Entry group".into());
            }
            seen |= inside;
        } else if inside && !line.is_empty() && !line.starts_with('#') {
            let (k, v) = line.split_once('=').ok_or("invalid desktop entry line")?;
            if fields.insert(k, v).is_some() {
                return Err(format!("duplicate desktop key: {k}"));
            }
        }
    }
    Ok(fields)
}

fn regular(root: &Path, relative: &Path) -> Check<std::path::PathBuf> {
    let path = root.join(relative);
    if !path.symlink_metadata().is_ok_and(|m| m.is_file())
        || path.canonicalize().map_err(|e| e.to_string())? != path
    {
        return Err(format!(
            "missing or redirected package file: {}",
            relative.display()
        ));
    }
    Ok(path)
}

pub(super) fn verify(
    repo: &Path,
    extracted: &Path,
    name: &str,
    exe: &str,
    role: &str,
) -> Check<()> {
    let root = extracted.canonicalize().map_err(|e| e.to_string())?;
    let menu = root.join("usr/share/applications");
    let entries = fs::read_dir(&menu).map_err(|e| format!("{}: {e}", menu.display()))?;
    let mut count = 0;
    for row in entries {
        if row
            .map_err(|e| e.to_string())?
            .path()
            .extension()
            .is_some_and(|ext| ext == "desktop")
        {
            count += 1;
        }
    }
    if count != 1 {
        return Err(format!(
            "{name}: expected one desktop launcher, found {count}"
        ));
    }
    let launcher = regular(
        &root,
        Path::new(&format!("usr/share/applications/{name}.desktop")),
    )?;
    let text = fs::read_to_string(launcher).map_err(|e| e.to_string())?;
    let fields = entry_fields(&text)?;
    for (key, value) in [
        ("Type", "Application"),
        ("Name", name),
        ("Exec", exe),
        ("Icon", exe),
        ("StartupWMClass", exe),
        ("Terminal", "false"),
    ] {
        if fields.get(key) != Some(&value) {
            return Err(format!("{name}: desktop {key} must be {value}"));
        }
    }
    let category = if role == "workbench" {
        "Education"
    } else {
        "Utility"
    };
    if !fields
        .get("Categories")
        .is_some_and(|s| s.split(';').any(|c| c == category))
        || ["Hidden", "NoDisplay", "DBusActivatable"]
            .iter()
            .any(|k| fields.get(k) == Some(&"true"))
    {
        return Err(format!("{name}: expected visible {category} menu entry"));
    }
    let _binary = regular(&root, Path::new(&format!("usr/bin/{exe}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(_binary)
            .map_err(|e| e.to_string())?
            .permissions()
            .mode()
            & 0o111
            == 0
        {
            return Err(format!("{exe}: not executable"));
        }
    }
    for size in [32u32, 48, 128, 256, 1024] {
        let path = regular(
            &root,
            Path::new(&format!(
                "usr/share/icons/hicolor/{size}x{size}/apps/{exe}.png"
            )),
        )?;
        let reference = if size == 1024 {
            repo.join(format!("apps/{role}-gui/src-tauri/icons/kyuubiki-app.png"))
        } else {
            repo.join(format!("apps/{role}-gui/src-tauri/icons/linux/{size}.png"))
        };
        let bytes = fs::read(&path).map_err(|e| e.to_string())?;
        if !bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
            || bytes.get(16..20) != Some(&size.to_be_bytes())
            || bytes.get(20..24) != Some(&size.to_be_bytes())
            || bytes != fs::read(&reference).map_err(|e| format!("{}: {e}", reference.display()))?
        {
            return Err(format!("{name}: wrong {size}px role icon"));
        }
    }
    Ok(())
}
