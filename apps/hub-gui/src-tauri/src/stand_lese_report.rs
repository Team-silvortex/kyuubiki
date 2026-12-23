//! Admission checks for the fixed 3D study. Rebuild the comparison from the
//! ordered receipts here; the separate lab check solves the mechanics again.
use super::lese_evidence::{allowed_agents, archive_matches, identifier, programs};
use serde_json::{Value, json};
use std::collections::HashSet;

const CARDS: [&str; 9] = [
    "inspect", "read", "design", "project", "geometry", "save", "solve", "design", "design",
];
const STOCK: [u64; 7] = [8, 12, 16, 20, 24, 32, 40];
const LIMIT_MM: f64 = 0.045;
const LIMIT_MPA: f64 = 9.0;

pub(super) fn valid(data: &Value) -> bool {
    data["format"] == "kyuubiki.stand-lese/v1" && check(data) == Some(true)
}

fn brief() -> Value {
    json!({"widthMm":240,"depthMm":180,"heightMm":200,"modulusGPa":69,
        "stockMm2":STOCK,"loadsN":[[0,0,-180],[65,-30,-150],[-45,50,-160]],
        "limitMm":LIMIT_MM,"limitMPa":9,"designs":3})
}

fn positive(v: &Value, limit: f64) -> Option<f64> {
    v.as_f64().filter(|n| *n > 0. && *n <= limit)
}

fn check_case(row: &Value, case: &Value, legs: &[u64; 4], load: usize) -> Option<(f64, f64)> {
    let mm = positive(&row["maxMm"], 1e6)?;
    let mpa = positive(&row["peakMPa"], 1e9)?;
    positive(&row["energyJ"], 1e12)?;
    let axial = row["stressesMPa"].as_array()?;
    let critical = usize::try_from(row["criticalBar"].as_u64()?).ok()?;
    let socket = case["stressBySocketMPa"].as_array()?;
    if case["load"] != load
        || socket.len() != 4
        || axial.get(critical)?.as_f64()?.abs() != mpa
        || ["maxMm", "peakMPa", "energyJ"]
            .iter()
            .any(|k| case[k] != row[k])
    {
        return None;
    }
    let mut members = axial.iter();
    for (area, v) in legs.iter().zip(socket) {
        if *area == 0 {
            if !v.is_null() {
                return None;
            }
        } else if v != members.next()? || v.as_f64()?.abs() > mpa {
            return None;
        }
    }
    members.next().is_none().then_some((mm, mpa))
}

fn check(data: &Value) -> Option<bool> {
    let rows = data["rows"].as_array()?;
    let designs = data["designs"].as_array()?;
    let bases = data["bases"].as_array()?;
    let lese = &data["lese"];
    if data["sample"] != "instrument-stand"
        || data["goal"] != "minimum_volume"
        || data["brief"] != brief()
        || data["progress"]["phase"] != "done"
        || data["progress"]["jobs"] != 9
        || rows.len() != 9
        || designs.len() != 3
        || bases.len() != 3
        || !programs(data, &CARDS)?
        || !archive_matches(lese, rows.last()?, false)?
    {
        return None;
    }
    let agents = allowed_agents(lese)?;
    let project = identifier(&data["jobGroup"])?;
    let model = identifier(&rows.first()?["modelId"])?;
    let mut unique = HashSet::new();
    let mut seen = HashSet::new();
    let mut winner: Option<usize> = None;
    let mut min = u64::MAX;
    for (i, d) in designs.iter().enumerate() {
        let areas: [u64; 4] = serde_json::from_value(d["areas"].clone()).ok()?;
        if areas.iter().any(|a| *a != 0 && !STOCK.contains(a)) {
            return None;
        }
        // Each leg is 250 mm long for the fixed 240 x 180 x 200 mm envelope.
        let volume_cm3 = areas.iter().sum::<u64>() / 4;
        let cases = d["cases"].as_array()?;
        if bases[i] != winner.unwrap_or(i)
            || d["index"] != i + 1
            || cases.len() != 3
            || areas.iter().filter(|a| **a != 0).count() < 3
            || !seen.insert(areas)
            || d["volumeCm3"].as_f64()? != volume_cm3 as f64
        {
            return None;
        }
        let (mut mm, mut mpa) = (0.0_f64, 0.0_f64);
        for (j, case) in cases.iter().enumerate() {
            let index = 3 * i + j;
            let r = &rows[index];
            let worker = r["workerId"].as_str()?.strip_prefix("rust-agent-rpc@")?;
            if !agents.contains(worker)
                || r["projectId"] != project
                || r["modelId"] != model
                || r["version"] != index + 1
                || !unique.insert(("version", identifier(&r["versionId"])?))
                || !unique.insert(("job", identifier(&r["jobId"])?))
            {
                return None;
            }
            let (u, s) = check_case(r, case, &areas, j + 1)?;
            mm = mm.max(u);
            mpa = mpa.max(s);
        }
        let passes = mm <= LIMIT_MM && mpa <= LIMIT_MPA;
        if d["passes"] != passes || d["maxMm"].as_f64()? != mm || d["peakMPa"].as_f64()? != mpa {
            return None;
        }
        if passes && volume_cm3 < min {
            winner = Some(i + 1);
            min = volume_cm3;
        }
    }
    Some(data.get("best")? == &json!(winner))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> Value {
        let mut rows = vec![];
        let mut designs = vec![];
        for (i, area) in [16, 8, 12].into_iter().enumerate() {
            let u = if area == 8 { 0.05 } else { 0.04 };
            let mut cases = vec![];
            for j in 1..=3 {
                let v = i * 3 + j;
                rows.push(json!({"projectId":"p","modelId":"m","versionId":format!("v{v}"),"version":v,
                    "workerId":"rust-agent-rpc@agent-1","jobId":format!("j{v}"),"maxMm":u,"energyJ":0.001,
                    "stressesMPa":[-6,5,-3,2],"peakMPa":6,"criticalBar":0}));
                cases.push(json!({"load":j,"maxMm":u,"energyJ":0.001,"peakMPa":6,"stressBySocketMPa":[-6,5,-3,2]}));
            }
            designs.push(
                json!({"areas":vec![area;4],"index":i+1,"passes":area!=8,"volumeCm3":area,
                "maxMm":u,"peakMPa":6,"cases":cases}),
            );
        }
        let scripts = CARDS
            .iter()
            .enumerate()
            .map(|(i, s)| json!({"round":i+1,"stage":s,"source":"fn main() = 1"}))
            .collect::<Vec<_>>();
        let calls = CARDS
            .iter()
            .enumerate()
            .map(|(i, s)| json!({"round":i+1,"stage":s,"status":200,"ms":30}))
            .collect::<Vec<_>>();
        json!({"format":"kyuubiki.stand-lese/v1","jobGroup":"p","sample":"instrument-stand","goal":"minimum_volume",
            "rows":rows,"designs":designs,"brief":brief(),"progress":{"phase":"done","jobs":9},"best":3,"bases":[0,1,1],
            "lese":{"version":"0.5.1","model":"test","agents":["agent-1"],"programs":scripts},"modelCalls":calls})
    }

    #[test]
    fn rejects_wrong_winner_mixed_scopes_and_replayed_receipts() {
        let original = fixture();
        assert!(valid(&original));
        for (pointer, wrong) in [
            ("/best", json!(2)),
            ("/bases/2", json!(2)),
            ("/designs/1/passes", json!(true)),
            ("/rows/4/jobId", json!("j1")),
            ("/rows/5/versionId", json!("v4")),
            ("/rows/1/modelId", json!("other")),
            ("/rows/2/workerId", json!("rust-agent-rpc@agent-2")),
            ("/rows/3/criticalBar", json!(3)),
            ("/rows/8/version", json!(7)),
            ("/rows/1/energyJ", json!(0.002)),
            ("/designs/0/areas/0", json!(u64::MAX)),
            ("/designs/1/volumeCm3", json!(2)),
            ("/designs/2/cases/1/stressBySocketMPa/3", json!(-2)),
            ("/brief/loadsN/0/2", json!(-120)),
            ("/modelCalls/8/stage", json!("solve")),
            ("/lese/programs/2/round", json!(1)),
        ] {
            let mut bad = original.clone();
            *bad.pointer_mut(pointer).unwrap() = wrong;
            assert!(!valid(&bad), "unexpected acceptance: {pointer}");
        }
    }
}
