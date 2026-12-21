use super::{TOPOLOGY_PATH, read_json, string_array, value_array};
use serde_json::Value;
use std::{fs, path::Path, process::Command};

#[test]
fn native_workspace_has_one_owner_per_crate_and_an_independent_maintenance_path() {
    // Use Cargo's actual membership, including implicit path members, without
    // resolving dependencies or making the installed topology check require Cargo.
    let output = Command::new(env!("CARGO"))
        .current_dir(env!("CARGO_MANIFEST_DIR"))
        .args([
            "metadata",
            "--no-deps",
            "--locked",
            "--offline",
            "--format-version",
            "1",
        ])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let metadata: Value = serde_json::from_slice(&output.stdout).unwrap();
    let workspace = Path::new(metadata["workspace_root"].as_str().unwrap());
    let root = workspace.ancestors().nth(2).unwrap();
    let topology = read_json(root, TOPOLOGY_PATH).unwrap();
    let modules = value_array(&topology, "modules");
    let map = fs::read_to_string(root.join("docs/current-architecture-map.md")).unwrap();
    let mut consumers = Vec::new();
    for package in value_array(&metadata, "packages") {
        let name = package["name"].as_str().unwrap();
        let directory = Path::new(package["manifest_path"].as_str().unwrap())
            .parent()
            .unwrap()
            .strip_prefix(root)
            .unwrap();
        let owners: Vec<_> = modules
            .iter()
            .filter(|module| {
                string_array(module, "owned_paths")
                    .iter()
                    .any(|p| directory.starts_with(p))
            })
            .map(|module| &module["id"])
            .collect();
        assert_eq!(owners.len(), 1, "{name} has owners {owners:?}");
        let row = format!("| `{}` |", directory.file_name().unwrap().to_string_lossy());
        assert_eq!(
            map.lines().filter(|l| l.starts_with(&row)).count(),
            1,
            "record {name} once in the current architecture map"
        );
        for dep in value_array(package, "dependencies") {
            if dep["kind"] == "dev" {
                continue;
            }
            if name == "kyuubiki-dev-disk" {
                assert!(
                    dep["path"].is_null()
                        && !dep["name"].as_str().unwrap().starts_with("kyuubiki-"),
                    "maintenance must not need a product build: {}",
                    dep["name"]
                );
            }
            if dep["name"] == "kyuubiki-dev-disk" {
                consumers.push(name);
            }
        }
    }
    assert_eq!(consumers, ["kyuubiki-script-runner"]);
}
