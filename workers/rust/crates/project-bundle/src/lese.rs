use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use uuid::Uuid;

pub(super) const ROOT: &str = "Assets/Scripts/";
pub(super) const FILE_LIMIT: usize = 64 * 1024;
pub(super) const TOTAL_LIMIT: usize = 256 * 1024;

fn valid_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".lese") else {
        return false;
    };
    if stem.is_empty()
        || stem.len() > 64
        || !stem.as_bytes()[0].is_ascii_alphanumeric()
        || !stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return false;
    }
    let stem = stem.to_ascii_lowercase();
    let device = stem.len() == 4
        && matches!(&stem[..3], "com" | "lpt")
        && matches!(stem.as_bytes()[3], b'1'..=b'9');
    !(device || matches!(stem.as_str(), "con" | "prn" | "aux" | "nul"))
}

// Match the editor's common paste mistakes without evaluating or echoing source.
fn looks_like_pasted_credential(source: &str) -> bool {
    fn word(c: char) -> bool {
        c.is_ascii_alphanumeric() || c == '_'
    }
    let lower = source.to_ascii_lowercase();
    let mut previous_word = false;
    for (i, c) in lower.char_indices() {
        let start = word(c) && !previous_word;
        previous_word = word(c);
        if !start {
            continue;
        }
        let token = &lower[i..];
        if let Some(rest) = token.strip_prefix("sk-") {
            if rest
                .chars()
                .take_while(|&c| word(c) || c == '-')
                .take(16)
                .count()
                == 16
            {
                return true;
            }
        }
        if let Some(rest) = token.strip_prefix("bearer") {
            if rest.starts_with([' ', '\t'])
                && rest
                    .trim_start_matches([' ', '\t'])
                    .chars()
                    .next()
                    .is_some_and(|c| !c.is_whitespace())
            {
                return true;
            }
        }
        if !matches!(c, 'a' | 'p') {
            continue;
        }
        for label in [
            "apikey",
            "api_key",
            "api-key",
            "accesstoken",
            "access_token",
            "access-token",
            "password",
            "authorization",
        ] {
            let Some(rest) = token.strip_prefix(label) else {
                continue;
            };
            let field = rest.strip_prefix(['"', '\'']).unwrap_or(rest).trim_start();
            if field
                .strip_prefix([':', '='])
                .and_then(|value| value.trim_start().strip_prefix(['"', '\'']))
                .and_then(|literal| literal.chars().next())
                .is_some_and(|c| !c.is_whitespace())
            {
                return true;
            }
        }
    }
    false
}

pub(super) fn links(bundle: &Value) -> BTreeSet<(&str, Option<&str>)> {
    bundle["lese"]["bindings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| Some((item["script_guid"].as_str()?, item["model_id"].as_str())))
        .collect()
}

pub(super) fn inventory(bundle: &Value) -> Vec<Value> {
    let bindings = links(bundle);
    bundle["lese"]["scripts"].as_array().into_iter().flatten().map(|file| {
        let guid = file["guid"].as_str().unwrap_or_default();
        let model_ids = bindings.iter().filter(|(id, _)| *id == guid)
            .filter_map(|(_, model)| *model).collect::<Vec<_>>();
        json!({
            "guid": guid, "path": meta(file)["path"], "project": bindings.contains(&(guid, None)),
            "model_ids": model_ids, "bytes": file["source"].as_str().map(str::len).unwrap_or(0)
        })
    }).collect()
}

pub(super) fn meta(script: &Value) -> Value {
    let name = script["name"].as_str().unwrap_or_default();
    json!({
        "guid": script["guid"], "meta_version": "kyuubiki.asset-meta/v1", "kind": "lese_script",
        "source_id": script["guid"], "name": name, "path": format!("{ROOT}{name}")
    })
}

fn exact(value: &Value, keys: &[&str]) -> bool {
    value
        .as_object()
        .is_some_and(|map| map.len() == keys.len() && keys.iter().all(|k| map.contains_key(*k)))
}

pub(super) fn check(bundle: &Value, external: bool) -> Result<(), String> {
    let Some(lese) = bundle.get("lese") else {
        return Ok(());
    };
    if !exact(lese, &["schema_version", "scripts", "bindings"])
        || lese["schema_version"] != "kyuubiki.project-lese/v1"
    {
        return Err("invalid project Lese section".into());
    }
    let scripts = lese["scripts"].as_array().ok_or("invalid Lese scripts")?;
    let bindings = lese["bindings"].as_array().ok_or("invalid Lese bindings")?;
    if scripts.len() > 32 || bindings.len() > 256 {
        return Err("too many project Lese scripts or bindings".into());
    }
    let project_id = bundle["project"]["project_id"]
        .as_str()
        .filter(|id| !id.trim().is_empty())
        .ok_or("missing Lese project id")?;
    let mut models = BTreeSet::new();
    for item in bundle["models"]
        .as_array()
        .ok_or("missing Lese owner list")?
    {
        if item
            .get("project_id")
            .is_some_and(|owner| owner.as_str() != Some(project_id))
        {
            return Err("foreign Lese model owner".into());
        }
        let id = item["model_id"].as_str().ok_or("invalid Lese model id")?;
        if id.trim().is_empty() || !models.insert(id) {
            return Err("ambiguous Lese model id".into());
        }
    }
    let mut guids = BTreeSet::new();
    let mut names = BTreeSet::new();
    let mut total = 0;
    for script in scripts {
        let fields: &[&str] = if external {
            &["guid", "name"]
        } else {
            &["guid", "name", "source"]
        };
        if !exact(script, fields) {
            return Err("invalid Lese script fields".into());
        }
        let id = script["guid"].as_str().ok_or("invalid Lese guid")?;
        let name = script["name"].as_str().ok_or("invalid Lese name")?;
        if !valid_name(name) || !Uuid::parse_str(id).is_ok_and(|uuid| uuid.to_string() == id) {
            return Err("invalid Lese filename or guid".into());
        }
        if !guids.insert(id) || !names.insert(name.to_ascii_lowercase()) {
            return Err("duplicate Lese asset".into());
        }
        if !external {
            let source = script["source"].as_str().ok_or("missing Lese source")?;
            total += source.len();
            if source.trim().is_empty()
                || source.contains('\0')
                || source.len() > FILE_LIMIT
                || total > TOTAL_LIMIT
            {
                return Err("invalid or oversized Lese source".into());
            }
            if looks_like_pasted_credential(source) {
                return Err("remove credentials from Lese source before saving".into());
            }
        }
    }
    let mut seen = BTreeSet::new();
    for binding in bindings {
        if !exact(binding, &["script_guid", "model_id"]) {
            return Err("invalid Lese binding".into());
        }
        let script = binding["script_guid"]
            .as_str()
            .ok_or("invalid Lese binding guid")?;
        let owner = &binding["model_id"];
        if !guids.contains(script)
            || !(owner.is_null() || owner.as_str().is_some_and(|id| models.contains(id)))
            || !seen.insert((script, owner.as_str()))
        {
            return Err("duplicate or unresolved Lese binding".into());
        }
    }
    Ok(())
}

fn reserved(item: &Value) -> bool {
    item["path"].as_str().is_some_and(|p| {
        p.eq_ignore_ascii_case("Assets/Scripts")
            || p.get(..ROOT.len())
                .is_some_and(|prefix| prefix.eq_ignore_ascii_case(ROOT))
    })
}

pub(super) fn matches_meta(actual: &Value, expected: &Value) -> bool {
    expected
        .as_object()
        .unwrap()
        .iter()
        .all(|(key, value)| actual.get(key) == Some(value))
}

#[derive(Default)]
pub(super) struct Graph {
    files: Vec<Value>,
    references: Vec<Value>,
}

// No extra geometry copies: compute only the part of the graph owned by Lese.
fn expected_graph(bundle: &Value, catalog: &[Value], files: &[Value]) -> Result<Graph, String> {
    let mut ids = BTreeSet::new();
    let mut owners = BTreeMap::new();
    for item in catalog {
        if item["kind"] == "lese_script" {
            continue;
        }
        let id = item["guid"]
            .as_str()
            .filter(|id| !id.is_empty())
            .ok_or("invalid catalog guid")?;
        if !ids.insert(id) {
            return Err("duplicate catalog guid".into());
        }
        if reserved(item) {
            return Err("non-script asset uses reserved Lese path".into());
        }
        if item["kind"] == "project" && item["source_id"] == bundle["project"]["project_id"] {
            if owners.insert(None, id).is_some() {
                return Err("duplicate project asset".into());
            }
        } else if item["kind"] == "model" {
            let model = item["source_id"].as_str().ok_or("invalid model asset")?;
            if owners.insert(Some(model), id).is_some() {
                return Err("duplicate model asset".into());
            }
        }
    }
    let owner = owners.get(&None).ok_or("missing project asset")?;
    let mut graph = Graph::default();
    for file in files {
        let id = file["guid"].as_str().ok_or("missing Lese guid")?;
        if ids.contains(id) {
            return Err("Lese guid already used by another asset".into());
        }
        graph.files.push(meta(file));
        graph
            .references
            .push(json!({"from_guid":owner,"relation":"contains","to_guid":id}));
    }
    for item in bundle["lese"]["bindings"].as_array().into_iter().flatten() {
        let from = owners
            .get(&item["model_id"].as_str())
            .ok_or("missing Lese binding owner")?;
        graph.references.push(
            json!({"from_guid": from,"relation":"lese_binding","to_guid":item["script_guid"]}),
        );
    }
    Ok(graph)
}

// A standalone JSON bundle may omit the derived indexes. If present, they
// must agree with the bindings; never silently repair a conflicting owner.
pub(super) fn verify_graph(
    bundle: &Value,
    catalog: &Value,
    references: &Value,
    required: bool,
) -> Result<Option<Graph>, String> {
    let files = bundle["lese"]["scripts"]
        .as_array()
        .map_or(&[][..], Vec::as_slice);
    let assets = catalog.as_array().ok_or("invalid asset catalog")?;
    let refs = references.as_array().ok_or("invalid asset references")?;
    let declared: BTreeSet<_> = files.iter().filter_map(|s| s["guid"].as_str()).collect();
    let script_files = assets.iter().filter(|a| a["kind"] == "lese_script");
    let mut script_refs = refs.iter().filter(|r| {
        r["relation"] == "lese_binding"
            || ["from_guid", "to_guid"]
                .iter()
                .any(|key| r[*key].as_str().is_some_and(|id| declared.contains(id)))
    });
    let present = script_files.clone().next().is_some() || script_refs.clone().next().is_some();
    if files.is_empty() {
        if present || assets.iter().any(reserved) {
            return Err("missing Lese script declarations".into());
        }
        return Ok(None);
    }
    let expected = expected_graph(bundle, assets, files)?;
    if !required && !present {
        return Ok(Some(expected));
    }
    let mut wanted: BTreeMap<_, _> = expected
        .files
        .iter()
        .map(|s| (s["guid"].as_str().unwrap(), s))
        .collect();
    for file in script_files {
        let id = file["guid"].as_str().ok_or("missing Lese asset guid")?;
        if !wanted
            .remove(id)
            .is_some_and(|value| matches_meta(file, value))
        {
            return Err("mismatched Lese asset record".into());
        }
    }
    let mut links: BTreeSet<_> = expected.references.iter().map(key).collect();
    if !wanted.is_empty() || script_refs.any(|r| !links.remove(&key(r))) || !links.is_empty() {
        return Err("mismatched Lese references".into());
    }
    Ok(None)
}

fn key(item: &Value) -> (Option<&str>, Option<&str>, Option<&str>) {
    (
        item["from_guid"].as_str(),
        item["relation"].as_str(),
        item["to_guid"].as_str(),
    )
}

pub(super) fn index(bundle: &mut Value) -> Result<(), String> {
    check(bundle, false)?;
    if let Some(graph) = verify_graph(
        bundle,
        &bundle["asset_catalog"],
        &bundle["asset_references"],
        false,
    )? {
        bundle["asset_catalog"]
            .as_array_mut()
            .unwrap()
            .extend(graph.files);
        bundle["asset_references"]
            .as_array_mut()
            .unwrap()
            .extend(graph.references);
    }
    Ok(())
}

pub(super) fn changed(left: &Value, right: &Value) -> Vec<String> {
    fn scripts(bundle: &Value) -> BTreeMap<&str, &Value> {
        bundle["lese"]["scripts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| Some((s["guid"].as_str()?, s)))
            .collect()
    }
    let before = scripts(left);
    let after = scripts(right);
    before
        .keys()
        .filter(|id| after.get(*id).is_some_and(|s| before[*id] != *s))
        .map(|id| (*id).to_owned())
        .collect()
}
