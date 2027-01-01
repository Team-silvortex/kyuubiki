//! Validate the fixed, synthetic field-transfer receipt before a save dialog.
//! This verifies continuity and grants, not the FEM solution.
use super::lese_evidence::{allowed_agents, archive_matches, identifier, programs};
use serde_json::Value;
use std::collections::HashSet;

const CARDS: [&str; 8] = [
    "inspect",
    "read",
    "entry",
    "project",
    "save",
    "solve",
    "electric_transfer",
    "heat_transfer",
];
const METRICS: [&str; 3] = ["max_electric_field", "max_temperature", "max_stress"];
const PREFIXES: [&str; 3] = ["electrostatic", "heat", "thermal"];

pub(super) fn valid(data: &Value) -> bool {
    data["format"] == "kyuubiki.field-lese/v1" && check(data) == Some(true)
}

fn check(data: &Value) -> Option<bool> {
    let (shape, jobs) = match data["goal"].as_str()? {
        "prescribed_potentials" => ("quad", 2),
        "free_potential" => ("triangle", 3),
        _ => return None,
    };
    let rows = data["rows"].as_array()?;
    let lese = &data["lese"];
    if data["sample"] != "single-cell-transfer"
        || data["progress"]["phase"] != "done"
        || data["held"] != (jobs == 2)
        || rows.len() != jobs
        || data["progress"]["jobs"] != jobs
        || !programs(data, &CARDS)?
        || !archive_matches(lese, rows.last()?, true)?
    {
        return None;
    }
    let project = identifier(&data["jobGroup"])?;
    let allowed = allowed_agents(lese)?;
    let mut ids = HashSet::new();
    for (i, row) in rows.iter().enumerate() {
        let worker = row["workerId"].as_str()?.strip_prefix("rust-agent-rpc@")?;
        let reading = &row["reading"];
        let peak = reading["peak"].as_f64()?;
        if !allowed.contains(worker)
            || row["projectId"] != project
            || row["kind"] != format!("{}_plane_{shape}_2d", PREFIXES[i])
            || reading["metric"] != METRICS[i]
            || !peak.is_finite()
            || (i != 1 && peak < 0.)
        {
            return None;
        }
        for key in ["modelId", "versionId", "jobId"] {
            if !ids.insert((key, identifier(&row[key])?)) {
                return None;
            }
        }
    }
    Some(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fixture(held: bool) -> Value {
        let n = if held { 2 } else { 3 };
        let shape = if held { "quad" } else { "triangle" };
        let rows=(0..n).map(|i|json!({
          "projectId":"x","modelId":format!("m{i}"),"versionId":format!("v{i}"),"jobId":format!("j{i}"),
          "kind":format!("{}_plane_{shape}_2d",PREFIXES[i]),"workerId":"rust-agent-rpc@a",
          "reading":{"metric":METRICS[i],"peak":1.0}
        })).collect::<Vec<_>>();
        let calls = CARDS
            .iter()
            .enumerate()
            .map(|(i, s)| json!({"round":i+1,"stage":s,"status":200,"ms":4}))
            .collect::<Vec<_>>();
        let scripts = CARDS
            .iter()
            .enumerate()
            .map(|(i, s)| json!({"round":i+1,"stage":s,"source":"fn main() = 1"}))
            .collect::<Vec<_>>();
        json!({"format":"kyuubiki.field-lese/v1","jobGroup":"x","sample":"single-cell-transfer",
          "goal":if held {"prescribed_potentials"} else {"free_potential"},
          "held":held,"progress":{"phase":"done","jobs":n},"rows":rows,
          "lese":{"model":"author","version":crate::lese_evidence::LESE_VERSION,"agents":["a"],"programs":scripts},"modelCalls":calls})
    }

    #[test]
    fn held_and_projected_receipts_are_not_interchangeable() {
        for held in [true, false] {
            let original = fixture(held);
            assert!(valid(&original));
            for (ptr, value) in [
                ("/held", json!(!held)),
                ("/rows/1/projectId", json!("y")),
                ("/rows/1/versionId", json!("v0")),
                ("/rows/1/jobId", json!("j0")),
                ("/rows/1/reading/metric", json!("max_stress")),
                ("/rows/1/workerId", json!("rust-agent-rpc@other")),
                ("/modelCalls/1/stage", json!("solve")),
                ("/lese/programs/2/round", json!(2)),
            ] {
                let mut changed = original.clone();
                *changed.pointer_mut(ptr).unwrap() = value;
                assert!(!valid(&changed), "{ptr}");
            }
            let mut extra = original.clone();
            extra["rows"]
                .as_array_mut()
                .unwrap()
                .push(original["rows"][0].clone());
            assert!(!valid(&extra));
        }
    }
}
