mod support;

use kyuubiki_project_bundle::{
    ProjectMigrationLimits, diff_project_bundles, inspect_project_bundle, migrate_project_bundle,
    normalize_project_bundle, pack_project_bundle, plan_project_migration, read_project_bundle,
    unpack_project_bundle, validate_project_bundle, verify_project_migration,
};
use serde_json::{Value, json};
use std::fs;
use support::{Fixture, manifest, read_entry};

const GUID: &str = "d477d7ff-e653-475b-a8a6-a6f281c758cb";
const SOURCE: &str = "// study\nfn main() = 1\n";
const FILE: &str = "Assets/Scripts/Study.lese";
const META: &str = "Assets/Scripts/Study.lese.meta";

fn study() -> Value {
    let mut project = manifest();
    project["lese"] = json!({
        "schema_version":"kyuubiki.project-lese/v1",
        "scripts":[{"guid":GUID,"name":"Study.lese","source":SOURCE}],
        "bindings":[{"script_guid":GUID,"model_id":null},{"script_guid":GUID,"model_id":"model-1"}]
    });
    project
}

#[test]
fn native_package_allows_editing_the_only_copy_and_preserves_identity() {
    let tmp = Fixture::new();
    let input = tmp.json(&study());
    let zip = tmp.0.join("first.kyuubiki");
    let original = zip.to_str().unwrap();
    normalize_project_bundle(input.to_str().unwrap(), original).unwrap();
    let root: Value = serde_json::from_slice(&read_entry(&zip, "project.json")).unwrap();
    assert!(root["lese"]["scripts"][0].get("source").is_none());
    assert_eq!(read_entry(&zip, FILE), SOURCE.as_bytes());
    let meta: Value = serde_json::from_slice(&read_entry(&zip, META)).unwrap();
    assert_eq!(meta["guid"], GUID);
    assert_eq!(meta["path"], FILE);
    let refs = root["asset_references"].as_array().unwrap();
    assert_eq!(
        refs.iter()
            .filter(|r| r["relation"] == "lese_binding" && r["to_guid"] == GUID)
            .count(),
        2
    );
    let summary: Value = serde_json::from_str(&inspect_project_bundle(original).unwrap()).unwrap();
    assert_eq!(summary["lese_script_count"], 1);
    assert_eq!(summary["lese_binding_count"], 2);
    assert_eq!(
        summary["lese_scripts"],
        json!([{
            "path":FILE,"guid":GUID,"bytes":SOURCE.len(),"project":true,"model_ids":["model-1"]
        }])
    );
    assert!(!summary.to_string().contains("fn main"));
    let validation: Value =
        serde_json::from_str(&validate_project_bundle(original).unwrap()).unwrap();
    assert_eq!(validation["ok"], true, "{validation}");
    let dir = tmp.0.join("moved");
    unpack_project_bundle(original, dir.to_str().unwrap()).unwrap();
    let edited = "// simulation\r\nfn main() = 2\r\n";
    fs::write(dir.join(FILE), edited).unwrap();
    let updated = tmp.0.join("packed.kyuubiki");
    let path = updated.to_str().unwrap();
    pack_project_bundle(dir.to_str().unwrap(), path).unwrap();
    let hydrated = read_project_bundle(path).unwrap();
    assert_eq!(hydrated["lese"]["scripts"][0]["source"], edited);
    assert_eq!(hydrated["lese"]["bindings"], study()["lese"]["bindings"]);
    let diff = diff_project_bundles(original, path).unwrap();
    assert!(!diff.contains("fn main"));
    let diff: Value = serde_json::from_str(&diff).unwrap();
    assert_eq!(diff["lese_changed_guids"], json!([GUID]));
    assert_eq!(diff["lese_bindings_changed"], false);
    let rewritten = tmp.0.join("normalized.kyuubiki");
    normalize_project_bundle(path, rewritten.to_str().unwrap()).unwrap();
    assert_eq!(
        read_project_bundle(rewritten.to_str().unwrap()).unwrap(),
        hydrated
    );
    let json = tmp.0.join("portable.json");
    normalize_project_bundle(path, json.to_str().unwrap()).unwrap();
    assert_eq!(
        read_project_bundle(json.to_str().unwrap()).unwrap(),
        hydrated
    );
}

#[test]
fn migrating_json_and_archive_preserves_source_bytes_and_rechecks_bindings() {
    let tmp = Fixture::new();
    let source = tmp.json(&study());
    let archive = tmp.0.join("first.kyuubiki");
    let updated = tmp.0.join("updated.kyuubiki");
    for (input, output) in [(&source, &archive), (&archive, &updated)] {
        let limits = ProjectMigrationLimits::default();
        let plan = plan_project_migration(input.to_str().unwrap(), &limits).unwrap();
        let receipt = migrate_project_bundle(
            input.to_str().unwrap(),
            output.to_str().unwrap(),
            &plan.source_sha256,
            &limits,
        )
        .unwrap();
        verify_project_migration(output.to_str().unwrap(), &receipt, &limits).unwrap();
        assert_eq!(read_entry(output, FILE), SOURCE.as_bytes());
        assert_eq!(
            read_project_bundle(output.to_str().unwrap()).unwrap()["lese"],
            study()["lese"]
        );
    }
}

#[test]
fn ambiguous_paths_and_targets_fail_before_creating_output() {
    let tmp = Fixture::new();
    let destination = tmp.0.join("bad.kyuubiki");
    for name in [
        "../other.lese",
        "dir/foo.lese",
        "COM9.lese",
        "a.py",
        "a.Lese",
    ] {
        let mut raw = study();
        raw["lese"]["scripts"][0]["name"] = json!(name);
        assert!(
            normalize_project_bundle(
                tmp.json(&raw).to_str().unwrap(),
                destination.to_str().unwrap()
            )
            .is_err()
        );
        assert!(!destination.exists());
    }
    for binding in [
        json!({"script_guid":GUID,"model_id":"missing"}),
        json!({"script_guid":GUID,"model_id":null}),
        json!({"script_guid":"missing","model_id":"model-1"}),
        json!({"script_guid":GUID}),
    ] {
        let mut raw = study();
        raw["lese"]["bindings"]
            .as_array_mut()
            .unwrap()
            .push(binding);
        assert!(read_project_bundle(tmp.json(&raw).to_str().unwrap()).is_err());
    }
    let source = tmp.json(&study());
    let zip = tmp.0.join("good.kyuubiki");
    normalize_project_bundle(source.to_str().unwrap(), zip.to_str().unwrap()).unwrap();
    let dir = tmp.0.join("working");
    unpack_project_bundle(zip.to_str().unwrap(), dir.to_str().unwrap()).unwrap();
    for (name, data) in [
        (META, "{}".to_string()),
        (FILE, "a".repeat(65537)),
        (FILE, "// api_key = 'fixture'".into()),
        ("Assets/Scripts/extra.lese", "a".into()),
    ] {
        fs::write(dir.join(name), data).unwrap();
        assert!(pack_project_bundle(dir.to_str().unwrap(), destination.to_str().unwrap()).is_err());
        assert!(!destination.exists());
        if name.ends_with("extra.lese") {
            fs::remove_file(dir.join(name)).unwrap();
        } else {
            fs::write(dir.join(name), read_entry(&zip, name)).unwrap();
        }
    }
}

#[test]
fn inspection_and_diff_distinguish_owner_changes_from_binding_order() {
    let tmp = Fixture::new();
    let mut before = study();
    let original = tmp.0.join("original.json");
    fs::write(&original, before.to_string()).unwrap();
    before["lese"]["bindings"].as_array_mut().unwrap().reverse();
    let compare = |right: &Value| -> Value {
        serde_json::from_str(
            &diff_project_bundles(
                original.to_str().unwrap(),
                tmp.json(right).to_str().unwrap(),
            )
            .unwrap(),
        )
        .unwrap()
    };
    assert_eq!(compare(&before)["lese_bindings_changed"], false);
    before["lese"]["bindings"] = json!([]);
    let changed = compare(&before);
    assert_eq!(changed["lese_bindings_changed"], true);
    assert_eq!(changed["lese_changed_guids"], json!([]));
    assert_eq!(changed["right"]["lese_scripts"][0]["project"], false);
    assert_eq!(changed["right"]["lese_scripts"][0]["model_ids"], json!([]));
}

#[test]
fn inconsistent_guid_graph_is_rejected_before_packing_or_rebinding() {
    let tmp = Fixture::new();
    let zip = tmp.0.join("good.kyuubiki");
    normalize_project_bundle(tmp.json(&study()).to_str().unwrap(), zip.to_str().unwrap()).unwrap();
    let dir = tmp.0.join("working");
    unpack_project_bundle(zip.to_str().unwrap(), dir.to_str().unwrap()).unwrap();
    let destination = tmp.0.join("bad.kyuubiki");
    for path in [
        "project.json",
        "ProjectSettings/asset-references.json",
        "ProjectSettings/asset-catalog.json",
    ] {
        let original = read_entry(&zip, path);
        let mut value: Value = serde_json::from_slice(&original).unwrap();
        if path == "project.json" {
            value["lese"]["bindings"].as_array_mut().unwrap().pop();
        } else if path.ends_with("catalog.json") {
            let file = value
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|f| f["kind"] == "lese_script")
                .unwrap();
            file["source_id"] = json!("wrong");
        } else {
            let link = value
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|r| r["relation"] == "lese_binding")
                .unwrap();
            link["from_guid"] = json!("different");
        }
        fs::write(dir.join(path), value.to_string()).unwrap();
        assert!(pack_project_bundle(dir.to_str().unwrap(), destination.to_str().unwrap()).is_err());
        assert!(!destination.exists());
        fs::write(dir.join(path), original).unwrap();
    }
    let mut stale = read_project_bundle(zip.to_str().unwrap()).unwrap();
    stale.as_object_mut().unwrap().remove("lese");
    assert!(read_project_bundle(tmp.json(&stale).to_str().unwrap()).is_err());
}

#[test]
fn attached_files_reject_wrong_authority_and_accidental_credential_pastes() {
    let tmp = Fixture::new();
    let mut raw = study();
    raw["models"][0]["project_id"] = json!("other");
    assert!(read_project_bundle(tmp.json(&raw).to_str().unwrap()).is_err());
    raw["models"][0]["project_id"] = raw["project"]["project_id"].clone();
    for source in [
        "API-Key = 'fixture'",
        "\"access_token\": \"fixture\"",
        "Bearer fixture",
        "password='fixture'",
        "Authorization: 'fixture'",
        "sk-0123456789abcdef",
    ] {
        raw["lese"]["scripts"][0]["source"] = json!(source);
        let err = read_project_bundle(tmp.json(&raw).to_str().unwrap()).unwrap_err();
        assert!(err.contains("credentials"));
        assert!(!err.contains(source));
    }
    raw["lese"]["scripts"][0]["source"] =
        json!("// bearer\n// api_key = variable, password_hint='ok'\nfn main() = 0");
    read_project_bundle(tmp.json(&raw).to_str().unwrap()).unwrap();
}
