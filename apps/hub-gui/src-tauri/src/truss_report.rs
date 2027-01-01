//! Gate for the native save dialog. The Workbench checks the mechanics and
//! the saved input; this layer checks the structure and scope of the receipt.
use super::lese_evidence::identifier as id;
use serde_json::Value;
use std::collections::HashSet;

pub(super) fn complete(data: &Value) -> bool {
    (data["format"] == "kyuubiki.truss-editor/v1" || data["format"] == "kyuubiki.truss-lese/v1")
        && data["progress"]["phase"] == "done"
        && check(data) == Some(true)
}

// The extended budget is specific to the two signs of the four declared
// tray loads. Missing, duplicated and reordered corners are not equivalent.
fn rack_sweep(brief: &Value) -> bool {
    let Some(extra) = brief["additionalLoadsN"].as_array() else {
        return false;
    };
    let trays = [(90, 90), (260, 260), (90, 260), (260, 90)];
    extra.len() == 8
        && brief["calls"] == 6
        && brief["displacementMm"] == 0.5
        && brief["stressMPa"] == 25
        && extra.iter().enumerate().all(|(i, row)| {
            let (l, r) = trays[i % 4];
            let fx = if matches!(i, 0 | 1 | 6 | 7) {
                -140
            } else {
                140
            };
            brief["forcesN"][i] == serde_json::json!([fx, -140])
                && row == &serde_json::json!([[8, 0, -l], [9, 0, -r]])
        })
}

fn check(data: &Value) -> Option<bool> {
    let loads = data["brief"]["forcesN"].as_array()?;
    let movement = data["brief"]["displacementMm"].as_f64()?;
    let stress = data["brief"]["stressMPa"].as_f64()?;
    let calls = data["modelCalls"].as_array()?;
    let limit = data["brief"]["calls"].as_u64()?;
    let designs = data["designs"].as_array()?;
    let project = id(&data["jobGroup"])?;
    let authored = data["format"] == "kyuubiki.truss-lese/v1";
    if authored {
        let programs = data["lese"]["programs"].as_array()?;
        let mut last = 0;
        if !(1..=8).contains(&limit)
            || designs.len() != limit as usize
            || programs.len() != designs.len() + 3
            || data["lese"]["version"] != super::lese_evidence::LESE_VERSION
            || !super::lese_evidence::planner_lineage(data)?
        {
            return None;
        }
        for (i, program) in programs.iter().enumerate() {
            let round = program["round"].as_u64()?;
            let expected = match i {
                0 => "inspect",
                1 => "build",
                2 => "read",
                n if n + 1 == programs.len() => "select",
                _ => "revise",
            };
            if round <= last
                || round > calls.len() as u64
                || program["stage"] != expected
                || calls[round as usize - 1]["stage"] != expected
                || !(1..=8192).contains(&program["source"].as_str()?.len())
            {
                return None;
            }
            last = round;
        }
        if last != calls.len() as u64 {
            return None;
        }
    }
    let cases_ok = (2..=4).contains(&loads.len())
        || (authored && loads.len() == 8 && rack_sweep(&data["brief"]));
    if !cases_ok
        || movement <= 0.0
        || stress <= 0.0
        || !(1..=8).contains(&limit)
        || calls.len() > limit as usize + if authored { 6 } else { 0 }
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
        let mut max_mm = 0_f64;
        let mut peak_mpa = 0_f64;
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
            max_mm = max_mm.max(row["maxMm"].as_f64()?);
            peak_mpa = peak_mpa.max(row["peakMPa"].as_f64()?);
        }
        let pass = max_mm <= movement && peak_mpa <= stress;
        if design["pass"].as_bool()? != pass
            || design["maxMm"].as_f64()? != max_mm
            || design["peakMPa"].as_f64()? != peak_mpa
        {
            return None;
        }
        if pass && best.is_none_or(|(_, v)| volume < v) {
            best = Some((i + 1, volume));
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
            "brief":{"calls":2,"forcesN":[[0,-300],[10,-200]],"displacementMm":0.1,"stressMPa":20},
            "modelCalls":[{"round":1,"status":200}],
            "best":1, "designs":[{"design":{"bars":[[0,1,10],[1,2,10],[0,2,10]]},"pass":true,"volumeCm3":2,
                "maxMm":0.1,"peakMPa":20,"results":results,"number":1}]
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
            ("/designs/0/results/1/maxMm", json!(0.10001)),
            ("/designs/0/peakMPa", json!(19.999)),
            ("/brief/stressMPa", json!(19.99)),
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
        assert!(!complete(&value));
        value["brief"]["displacementMm"] = json!(0.099);
        assert!(complete(&value));
    }

    #[test]
    fn extended_budget_requires_both_directions_and_complete_readback() {
        let mut data = receipt();
        let stages = [
            "inspect", "build", "read", "revise", "revise", "revise", "revise", "revise", "select",
        ];
        data["format"] = json!("kyuubiki.truss-lese/v1");
        data["modelCalls"] = json!(
            stages
                .iter()
                .enumerate()
                .map(|(i, stage)| json!({"stage":stage,"round":i+1,"status":200}))
                .collect::<Vec<_>>()
        );
        data["lese"] = json!({"version":crate::lese_evidence::LESE_VERSION,"programs":stages.iter().enumerate().map(|(i,stage)|
            json!({"stage":stage,"round":i+1,"source":"fn main() = 1"})).collect::<Vec<_>>()});
        let trays = json!([
            [[8, 0, -90], [9, 0, -90]],
            [[8, 0, -260], [9, 0, -260]],
            [[8, 0, -90], [9, 0, -260]],
            [[8, 0, -260], [9, 0, -90]]
        ]);
        data["brief"] = json!({"calls":6,"displacementMm":0.5,"stressMPa":25,
            "forcesN":[[-140,-140],[-140,-140],[140,-140],[140,-140],
                [140,-140],[140,-140],[-140,-140],[-140,-140]],
            "additionalLoadsN":(0..8).map(|i: usize| &trays[i%4]).collect::<Vec<_>>()
        });
        data["progress"]["jobs"] = json!(48);
        let template = data["designs"][0].clone();
        data["designs"] = json!(
            (0..6)
                .map(|i| {
                    let mut design = template.clone();
                    design["number"] = json!(i + 1);
                    design["results"] = json!(
                        (1..=8)
                            .map(|k| {
                                let n = i * 8 + k;
                                let mut row = template["results"][0].clone();
                                row["version"] = json!(n);
                                row["versionId"] = json!(format!("v{n}"));
                                row["jobId"] = json!(format!("j{n}"));
                                row
                            })
                            .collect::<Vec<_>>()
                    );
                    design
                })
                .collect::<Vec<_>>()
        );
        assert!(complete(&data));
        for (path, bad) in [
            ("/lese/version", json!("0.5.1")),
            ("/brief/forcesN/5/0", json!(-140)),
            ("/brief/additionalLoadsN/6/1/2", json!(-90)),
            ("/designs/0/results/5/maxMm", json!(0.506)),
            ("/designs/5/results/7/versionId", json!("v1")),
            ("/progress/jobs", json!(24)),
        ] {
            let mut bad_data = data.clone();
            *bad_data.pointer_mut(path).unwrap() = bad;
            assert!(!complete(&bad_data), "{path}");
        }
    }
}
