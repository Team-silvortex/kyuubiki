//! Common model-call and project-binding lineage for fixed Lese card sequences.
use serde_json::Value;
use std::collections::HashSet;

pub(super) const LESE_VERSION: &str = "0.5.2";

pub(super) fn identifier(value: &Value) -> Option<&str> {
    value.as_str().filter(|v| {
        (1..=160).contains(&v.len())
            && v.bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
    })
}

pub(super) fn allowed_agents(lese: &Value) -> Option<HashSet<&str>> {
    let agents = lese["agents"].as_array()?;
    let mut allowed = HashSet::new();
    if !(1..=8).contains(&agents.len()) {
        return None;
    }
    for agent in agents {
        let id = agent.as_str()?;
        if !(1..=128).contains(&id.len())
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
            || !allowed.insert(id)
        {
            return None;
        }
    }
    Some(allowed)
}

fn public_model(value: &Value) -> Option<&str> {
    let name = value.as_str()?;
    if !(1..=128).contains(&name.len())
        || name.contains("://")
        || !name.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_alphanumeric() || b == b'_' || (i > 0 && b"./:@+-".contains(&b))
        })
        || (name.len() >= 32 && name.bytes().all(|b| b.is_ascii_hexdigit()))
        || name.to_ascii_lowercase().starts_with("sk-")
        || name.to_ascii_lowercase().starts_with("bearer")
    {
        return None;
    }
    Some(name)
}

// A model request is not a transfer of ownership. Only the call matching
// the accepted script's round can select the author of the following card.
pub(super) fn planner_lineage(data: &Value) -> Option<bool> {
    let calls = data["modelCalls"].as_array()?;
    let lese = &data["lese"];
    let scripts = lese["programs"].as_array()?;
    // Routing belongs to a live reply, never to reusable project source.
    for script in scripts {
        let source = script["source"].as_str()?;
        if source
            .split(['\n', '\r', '\u{2028}', '\u{2029}'])
            .any(|line| {
                line.trim_start()
                    .strip_prefix("//")
                    .and_then(|s| s.trim_start().get(.."@next-model".len()))
                    .is_some_and(|prefix| prefix.eq_ignore_ascii_case("@next-model"))
            })
        {
            return None;
        }
    }
    let Some(partner) = lese.get("partner") else {
        return Some(
            calls
                .iter()
                .all(|c| c.get("model").is_none() && c.get("requestedNext").is_none()),
        );
    };
    let primary = public_model(&lese["model"])?;
    let partner = public_model(partner)?;
    if primary == partner || data.get("planner").is_some_and(|p| p["model"] != primary) {
        return None;
    }
    let mut owner = primary;
    let mut accepted = 0;
    for (i, call) in calls.iter().enumerate() {
        let script = scripts.get(accepted)?;
        if call["model"] != owner || call["stage"] != script["stage"] || call["round"] != i + 1 {
            return None;
        }
        let next = match call.get("requestedNext") {
            Some(value) => {
                let name = value.as_str()?;
                if ![primary, partner].contains(&name) || accepted + 1 >= scripts.len() {
                    return None;
                }
                name
            }
            None => owner,
        };
        if call["round"] == script["round"] {
            owner = next;
            accepted += 1;
        }
    }
    Some(accepted == scripts.len())
}

pub(super) fn programs(data: &Value, cards: &[&str]) -> Option<bool> {
    let calls = data["modelCalls"].as_array()?;
    let lese = &data["lese"];
    let scripts = lese["programs"].as_array()?;
    if scripts.len() != cards.len()
        || !(cards.len()..=cards.len() + 3).contains(&calls.len())
        || lese["version"] != LESE_VERSION
        || lese["model"].as_str()?.trim().is_empty()
        || !planner_lineage(data)?
    {
        return None;
    }
    let mut offset = 0;
    for (script, expected) in scripts.iter().zip(cards.iter().copied()) {
        let end = usize::try_from(script["round"].as_u64()?).ok()?;
        let source = script["source"].as_str()?;
        if end <= offset
            || script["stage"] != expected
            || source.trim().is_empty()
            || source.len() > 8192
        {
            return None;
        }
        for call in calls.get(offset..end)? {
            offset += 1;
            if call["stage"] != expected
                || call["round"].as_u64()? != offset as u64
                || !(200..300).contains(&call["status"].as_u64()?)
                || call["ms"].as_u64().is_none()
            {
                return None;
            }
        }
    }
    Some(offset == calls.len())
}

pub(super) fn archive_matches(lese: &Value, head: &Value, project_scope: bool) -> Option<bool> {
    let Some(saved) = lese.get("archive") else {
        return Some(true);
    };
    let files = saved["scripts"].as_array()?;
    if saved["revision"] != 1
        || files.len() != lese["programs"].as_array()?.len()
        || ["projectId", "modelId", "versionId"]
            .iter()
            .any(|key| saved[key] != head[key])
    {
        return None;
    }
    let mut ids = HashSet::new();
    for (file, program) in files.iter().zip(lese["programs"].as_array()?) {
        let stage = program["stage"].as_str()?;
        let attached = file["model_ids"].as_array()?;
        let project = project_scope || stage == "inspect";
        let round = program["round"].as_u64()?;
        let guid = file["guid"].as_str()?;
        if guid.len() != 36
            || !guid.bytes().enumerate().all(|(i, c)| match i {
                8 | 13 | 18 | 23 => c == b'-',
                _ => c.is_ascii_digit() || (b'a'..=b'f').contains(&c),
            })
            || !ids.insert(guid)
            || file["path"] != format!("Assets/Scripts/{round:02}-{stage}.lese")
            || file["bytes"].as_u64()? != program["source"].as_str()?.len() as u64
            || file["project"].as_bool()? != project
            || (project && !attached.is_empty())
            || (!project && (attached.len() != 1 || attached[0] != head["modelId"]))
        {
            return None;
        }
    }
    Some(true)
}
