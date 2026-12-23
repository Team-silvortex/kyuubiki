//! Common model-call and project-binding lineage for fixed Lese card sequences.
use serde_json::Value;
use std::collections::HashSet;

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

pub(super) fn programs(data: &Value, cards: &[&str]) -> Option<bool> {
    let calls = data["modelCalls"].as_array()?;
    let lese = &data["lese"];
    let scripts = lese["programs"].as_array()?;
    if scripts.len() != cards.len()
        || !(cards.len()..=cards.len() + 3).contains(&calls.len())
        || lese["version"] != "0.5.1"
        || lese["model"].as_str()?.trim().is_empty()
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
