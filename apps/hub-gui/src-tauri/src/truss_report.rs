//! Gate for the native save dialog. The Workbench checks the mechanics and
//! the saved input; this layer checks the structure and scope of the receipt.
use serde_json::Value;
use std::collections::HashSet;

fn id(value: &Value) -> Option<&str> {
    value.as_str().filter(|s| {
        (1..=160).contains(&s.len())
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    })
}

pub(super) fn complete(data: &Value) -> bool {
    data["format"] == "kyuubiki.truss-editor/v1"
        && data["progress"]["phase"] == "done"
        && check(data) == Some(true)
}

fn check(data: &Value) -> Option<bool> {
    let loads = data["brief"]["forcesN"].as_array()?;
    let calls = data["modelCalls"].as_array()?;
    let limit = data["brief"]["calls"].as_u64()?;
    let designs = data["designs"].as_array()?;
    let project = id(&data["jobGroup"])?;
    if !(2..=4).contains(&loads.len())
        || !(1..=8).contains(&limit)
        || calls.len() > limit as usize
        || designs.is_empty()
        || designs.len() > calls.len()
        || loads.iter().any(|load| !matches!(load.as_array().map(Vec::as_slice), Some([x, y]) if x.is_number() && y.is_number()))
        || calls.iter().enumerate().any(|(i, call)| call["round"] != i + 1 || !matches!(call["status"].as_u64(), Some(200..=299)))
    {
        return None;
    }
    let mut jobs = HashSet::new();
    let mut versions = HashSet::new();
    let model = id(&designs[0]["results"][0]["modelId"])?;
    let mut best: Option<(usize, f64)> = None;
    for (i, design) in designs.iter().enumerate() {
        let rows = design["results"].as_array()?;
        let bars = design["design"]["bars"].as_array()?.len();
        let volume = design["volumeCm3"].as_f64()?;
        if design["number"] != i + 1
            || rows.len() != loads.len()
            || !(3..=32).contains(&bars)
            || volume <= 0.0
        {
            return None;
        }
        if design["pass"].as_bool()? && best.is_none_or(|(_, v)| volume < v) {
            best = Some((i + 1, volume));
        }
        for row in rows {
            if id(&row["projectId"])? != project
                || id(&row["modelId"])? != model
                || !jobs.insert(id(&row["jobId"])?)
                || !versions.insert(id(&row["versionId"])?)
                || row["version"] != jobs.len()
                || row["workerId"].as_str()?.is_empty()
                || row["energyJ"].as_f64()? <= 0.0
                || row["maxMm"].as_f64()? <= 0.0
                || row["peakMPa"].as_f64()? <= 0.0
                || row["stressesMPa"].as_array()?.len() != bars
            {
                return None;
            }
        }
    }
    Some(
        data["progress"]["jobs"] == jobs.len()
            && data.get("best")? == &Value::from(best.map(|(number, _)| number)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn receipt() -> Value {
        let results = [1, 2].map(|n| json!({
            "projectId":"p", "modelId":"m", "jobId":format!("j{n}"), "versionId":format!("v{n}"),
            "workerId":"rust-agent-rpc@one", "version":n, "maxMm":0.1, "energyJ":0.02,
            "peakMPa":20, "stressesMPa":[-20,15,0]
        }));
        json!({
            "format":"kyuubiki.truss-editor/v1","jobGroup":"p","progress":{"phase":"done","jobs":2},
            "brief":{"calls":2,"forcesN":[[0,-300],[10,-200]]},"modelCalls":[{"round":1,"status":200}],
            "best":1, "designs":[{"design":{"bars":[[0,1,10],[1,2,10],[0,2,10]]},"pass":true,"volumeCm3":2,
                "results":results,"number":1}]
        })
    }

    #[test]
    fn admits_complete_reports_not_partial_mixed_or_replayed_jobs() {
        assert!(complete(&receipt()));
        for (path, bad) in [
            ("/designs/0/results/1/jobId", json!("j1")),
            ("/designs/0/results/1/versionId", json!("v1")),
            ("/designs/0/results/1/modelId", json!("other")),
            ("/designs/0/results/0/projectId", json!("other")),
            ("/designs/0/results/1/version", json!(1)),
            ("/designs/0/results/0/energyJ", Value::Null),
            ("/designs/0/results/0/stressesMPa", json!([1])),
            ("/brief/forcesN", json!([[0, -1], [1, -1], [2, -1]])),
            ("/progress/jobs", json!(3)),
            ("/progress/phase", json!("stopped")),
            ("/modelCalls/0/status", json!(404)),
            ("/best", Value::Null),
        ] {
            let mut value = receipt();
            *value.pointer_mut(path).unwrap() = bad;
            assert!(!complete(&value), "{path}");
        }
        let mut value = receipt();
        value["designs"][0]["pass"] = false.into();
        value["best"] = Value::Null;
        assert!(complete(&value));
    }
}
