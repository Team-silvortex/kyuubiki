use crate::archive::{PROJECT_MANIFEST, write_json_entry, zip_options};
use crate::lese::{FILE_LIMIT, ROOT, TOTAL_LIMIT, check, matches_meta, meta, verify_graph};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use zip::{ZipArchive, ZipWriter};

pub(super) fn write_manifest(writer: &mut ZipWriter<File>, manifest: &Value) -> Result<(), String> {
    let Some(mut descriptor) = manifest.get("lese").cloned() else {
        return write_json_entry(writer, PROJECT_MANIFEST, manifest);
    };
    for asset in descriptor["scripts"]
        .as_array_mut()
        .ok_or("invalid Lese descriptors")?
    {
        asset
            .as_object_mut()
            .ok_or("invalid Lese script")?
            .remove("source");
    }
    // Borrow all other sections: meshes and saved results may be much larger than the scripts.
    let mut root: BTreeMap<_, _> = manifest
        .as_object()
        .ok_or("invalid project")?
        .iter()
        .map(|(k, v)| (k.as_str(), v))
        .collect();
    root.insert("lese", &descriptor);
    write_json_entry(writer, PROJECT_MANIFEST, &root)
}

pub(super) fn write_files(writer: &mut ZipWriter<File>, manifest: &Value) -> Result<(), String> {
    for script in manifest["lese"]["scripts"].as_array().into_iter().flatten() {
        let metadata = meta(script);
        let path = metadata["path"].as_str().ok_or("invalid Lese path")?;
        writer
            .start_file(path, zip_options())
            .map_err(|e| e.to_string())?;
        writer
            .write_all(
                script["source"]
                    .as_str()
                    .ok_or("missing Lese source")?
                    .as_bytes(),
            )
            .map_err(|e| e.to_string())?;
        write_json_entry(writer, &format!("{path}.meta"), &metadata)?;
    }
    Ok(())
}

fn text(reader: impl Read, limit: usize) -> Result<String, String> {
    let mut value = String::new();
    reader
        .take(limit as u64 + 1)
        .read_to_string(&mut value)
        .map_err(|_| "invalid Lese project file encoding")?;
    if value.len() > limit {
        return Err("Lese file exceeds project limits".into());
    }
    Ok(value)
}

fn hydrate(
    mut raw: Value,
    mut paths: BTreeSet<String>,
    mut read: impl FnMut(&str, usize) -> Result<String, String>,
) -> Result<Value, String> {
    check(&raw, true)?;
    if raw["lese"]["scripts"]
        .as_array()
        .is_some_and(|list| !list.is_empty())
    {
        verify_graph(&raw, &raw["asset_catalog"], &raw["asset_references"], true)?;
        let mut index = |key: &str| -> Result<Value, String> {
            let path = raw["project_file_manifest"][key]
                .as_str()
                .ok_or("missing asset index path")?;
            if path.contains([':', '\\'])
                || path.split('/').any(|part| matches!(part, "" | "." | ".."))
            {
                return Err("invalid project index path".into());
            }
            serde_json::from_str(&read(path, 64 * 1024 * 1024)?)
                .map_err(|_| "invalid project index".into())
        };
        verify_graph(
            &raw,
            &index("asset_catalog_path")?,
            &index("asset_references_path")?,
            true,
        )?;
    }
    let mut remaining = TOTAL_LIMIT;
    if let Some(lese) = raw.get_mut("lese") {
        for script in lese["scripts"].as_array_mut().unwrap() {
            let expected = meta(script);
            let path = expected["path"].as_str().unwrap();
            let sidecar = format!("{path}.meta");
            if !paths.remove(path) || !paths.remove(&sidecar) {
                return Err(format!("missing Lese file or metadata: {path}"));
            }
            let actual: Value = serde_json::from_str(&read(&sidecar, 2048)?)
                .map_err(|_| "invalid Lese metadata")?;
            if !matches_meta(&actual, &expected) {
                return Err(format!("mismatched Lese metadata: {path}"));
            }
            let source = read(path, FILE_LIMIT.min(remaining))?;
            remaining -= source.len();
            script["source"] = Value::String(source);
        }
    }
    if !paths.is_empty() {
        return Err("unregistered file in Assets/Scripts".into());
    }
    Ok(raw)
}

pub(super) fn from_archive(archive: &mut ZipArchive<File>, raw: Value) -> Result<Value, String> {
    let mut paths = BTreeSet::new();
    for name in archive.file_names() {
        let name = name.map_err(|_| "invalid project entry name")?;
        if !name.ends_with('/') && name.to_ascii_lowercase().starts_with("assets/scripts/") {
            paths.insert(name.into_owned());
        }
    }
    hydrate(raw, paths, |name, limit| {
        let file = archive.by_name(name).map_err(|_| "missing Lese file")?;
        if !file.is_file() || file.is_symlink() {
            return Err("expected a regular Lese file".into());
        }
        text(file, limit)
    })
}

pub(super) fn from_directory(directory: &Path, raw: Value) -> Result<Value, String> {
    let mut paths = BTreeSet::new();
    for folder in ["Assets", "Assets/Scripts"] {
        let path = directory.join(folder);
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            if path.try_exists().is_ok_and(|exists| !exists) {
                break;
            }
            return Err("cannot inspect Lese asset folders".into());
        };
        if !metadata.is_dir() {
            return Err("expected physical Lese asset folders".into());
        }
        if folder == "Assets" {
            continue;
        }
        for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
                return Err("expected regular files in Assets/Scripts".into());
            }
            let name = entry
                .file_name()
                .into_string()
                .map_err(|_| "invalid Lese filename")?;
            if name != ".DS_Store" {
                paths.insert(format!("{ROOT}{name}"));
            }
        }
    }
    hydrate(raw, paths, |name, limit| {
        let mut path = directory.to_owned();
        for part in name.split('/') {
            path.push(part);
            if fs::symlink_metadata(&path)
                .map_err(|_| "missing project asset")?
                .is_symlink()
            {
                return Err("expected a physical project asset".into());
            }
        }
        if !path.is_file() {
            return Err("expected a regular project asset".into());
        }
        let file = File::open(path).map_err(|_| "missing project asset")?;
        text(file, limit)
    })
}
