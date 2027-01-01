//! Admission checks for the bounded 3D study. Rebuild the comparison from the
//! ordered receipts here; the separate lab check solves the mechanics again.
use super::lese_evidence::{allowed_agents, archive_matches, identifier, programs};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::HashSet;

const CARDS: [&str; 9] = [
    "inspect", "read", "design", "project", "geometry", "save", "solve", "design", "design",
];
const STOCK: [u64; 7] = [8, 12, 16, 20, 24, 32, 40];
const LIMIT_MM: f64 = 0.045;

pub(super) fn valid(data: &Value) -> bool {
    data["format"] == "kyuubiki.stand-lese/v1" && check(data) == Some(true)
}

fn brief() -> Value {
    json!({"widthMm":240,"depthMm":180,"heightMm":200,"modulusGPa":69,
        "stockMm2":STOCK,"loadsN":[[0,0,-180],[65,-30,-150],[-45,50,-160]],
        "limitMm":LIMIT_MM,"limitMPa":9,"designs":3})
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Brief {
    width_mm: f64,
    depth_mm: f64,
    height_mm: f64,
    #[serde(rename = "modulusGPa")]
    modulus_gpa: f64,
    stock_mm2: Vec<u64>,
    loads_n: Vec<[f64; 3]>,
    limit_mm: f64,
    #[serde(rename = "limitMPa")]
    limit_mpa: f64,
    designs: u64,
}

fn approved(data: &Value) -> Option<Brief> {
    let goal = &data["goal"];
    if goal == "minimum_volume" {
        if data["brief"] != brief() {
            return None;
        }
    } else if goal.as_object()?.len() != 2
        || goal["objective"] != "minimum_volume"
        || goal["brief"] != data["brief"]
    {
        return None;
    }
    let b: Brief = serde_json::from_value(data["brief"].clone()).ok()?;
    if b.designs != 3
        || ![b.width_mm, b.depth_mm, b.height_mm]
            .iter()
            .all(|v| (50.0..=1000.0).contains(v))
        || !(1.0..=500.0).contains(&b.modulus_gpa)
        || !(0.0001..=10.0).contains(&b.limit_mm)
        || !(0.01..=500.0).contains(&b.limit_mpa)
        || !(2..=12).contains(&b.stock_mm2.len())
        || !b.stock_mm2.iter().all(|n| (1..=1000).contains(n))
        || !b.stock_mm2.windows(2).all(|p| p[0] < p[1])
        || !(1..=4).contains(&b.loads_n.len())
    {
        return None;
    }
    for (i, f) in b.loads_n.iter().enumerate() {
        if f.iter().any(|n| n.abs() > 5000.)
            || f[0] * f[0] + f[1] * f[1] + f[2] * f[2] < 1.
            || b.loads_n[..i].contains(f)
        {
            return None;
        }
    }
    Some(b)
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
    let b = approved(data)?;
    let loads = b.loads_n.len();
    let length = (b.width_mm / 2.).hypot(b.depth_mm / 2.).hypot(b.height_mm);
    let rows = data["rows"].as_array()?;
    let designs = data["designs"].as_array()?;
    let bases = data["bases"].as_array()?;
    let lese = &data["lese"];
    if data["sample"] != "instrument-stand"
        || data["progress"]["phase"] != "done"
        || data["progress"]["jobs"] != 3 * loads
        || rows.len() != 3 * loads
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
        if areas.iter().any(|a| *a != 0 && !b.stock_mm2.contains(a)) {
            return None;
        }
        // The legs have equal length. Rank by exact total area, not by the
        // displayed volume or the last bit of two platforms' hypot results.
        let area = areas.iter().sum::<u64>();
        let volume_cm3 = length * area as f64 / 1000.;
        let cases = d["cases"].as_array()?;
        if bases[i] != winner.unwrap_or(i)
            || d["index"] != i + 1
            || cases.len() != loads
            || areas.iter().filter(|a| **a != 0).count() < 3
            || !seen.insert(areas)
            || (d["volumeCm3"].as_f64()? - volume_cm3).abs() > 16. * f64::EPSILON * volume_cm3
        {
            return None;
        }
        let (mut mm, mut mpa) = (0.0_f64, 0.0_f64);
        for (j, case) in cases.iter().enumerate() {
            let index = loads * i + j;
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
        let passes = mm <= b.limit_mm && mpa <= b.limit_mpa;
        if d["passes"] != passes || d["maxMm"].as_f64()? != mm || d["peakMPa"].as_f64()? != mpa {
            return None;
        }
        if passes && area < min {
            winner = Some(i + 1);
            min = area;
        }
    }
    Some(data.get("best")? == &json!(winner))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(b: Value) -> Value {
        let loads = b["loadsN"].as_array().unwrap().len();
        let x = b["widthMm"].as_f64().unwrap() / 2.;
        let length = (x * x + 90. * 90. + 200. * 200.).sqrt();
        let goal = if b == brief() {
            json!("minimum_volume")
        } else {
            json!({"objective":"minimum_volume","brief":b})
        };
        let mut rows = vec![];
        let mut designs = vec![];
        for (i, area) in [16, 8, 12].into_iter().enumerate() {
            let u = if area == 8 { 0.05 } else { 0.04 };
            let mut cases = vec![];
            for j in 1..=loads {
                let v = i * loads + j;
                rows.push(json!({"projectId":"p","modelId":"m","versionId":format!("v{v}"),"version":v,
                    "workerId":"rust-agent-rpc@agent-1","jobId":format!("j{v}"),"maxMm":u,"energyJ":0.001,
                    "stressesMPa":[-6,5,-3,2],"peakMPa":6,"criticalBar":0}));
                cases.push(json!({"load":j,"maxMm":u,"energyJ":0.001,"peakMPa":6,"stressBySocketMPa":[-6,5,-3,2]}));
            }
            designs.push(
                json!({"areas":vec![area;4],"index":i+1,"passes":area!=8,"volumeCm3":length*area as f64/250.,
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
        json!({"format":"kyuubiki.stand-lese/v1","jobGroup":"p","sample":"instrument-stand","goal":goal,
            "rows":rows,"designs":designs,"brief":b,"progress":{"phase":"done","jobs":3*loads},"best":3,"bases":[0,1,1],
            "lese":{"version":crate::lese_evidence::LESE_VERSION,"model":"test","agents":["agent-1"],"programs":scripts},"modelCalls":calls})
    }

    #[test]
    fn one_newton_boundary_uses_the_same_squared_force_as_the_authoring_form() {
        let mut b = brief();
        b["loadsN"] = json!([[0.0073, 0.39708000000000004, 0.9177549692592244]]);
        assert!(valid(&fixture(b.clone())));
        b["loadsN"] = json!([[0., 0., -0.9999999999999999]]);
        assert!(!valid(&fixture(b)));
    }

    #[test]
    fn admits_one_to_four_independent_loads_and_recomputes_volume_and_passes() {
        let mut b = brief();
        b["widthMm"] = json!(327.5);
        b["loadsN"] = json!([]);
        b["stockMm2"] = json!([8, 12, 16]);
        for i in 1..=4 {
            b["loadsN"]
                .as_array_mut()
                .unwrap()
                .push(json!([i, 0, -100]));
            let report = fixture(b.clone());
            assert!(valid(&report));
            let mut bad = report.clone();
            bad["rows"].as_array_mut().unwrap().pop();
            assert!(!valid(&bad));
            for (pointer, wrong) in [
                ("/goal/objective", json!("other")),
                ("/goal/brief/heightMm", json!(201)),
                ("/goal/brief/loadsN/0/1", json!(2)),
                ("/designs/1/volumeCm3", json!(8)),
                ("/progress/jobs", json!(3 * i - 1)),
            ] {
                let mut bad = report.clone();
                *bad.pointer_mut(pointer).unwrap() = wrong;
                assert!(!valid(&bad), "unexpected acceptance: {pointer}");
            }
        }
        for (field, wrong) in [
            ("stockMm2", json!([8, 16])),
            ("stockMm2", json!([8, 12, 16, 16])),
            ("designs", json!(4)),
            ("modulusGPa", json!(0)),
            ("limitMm", json!(0.01)),
            ("limitMPa", json!(5.9)),
            ("extra", json!("unapproved")),
        ] {
            let mut bad = fixture(b.clone());
            bad["brief"][field] = wrong;
            bad["goal"]["brief"] = bad["brief"].clone();
            assert!(!valid(&bad), "unexpected acceptance: {field}");
        }
        for f in [
            json!([0, 0, 0]),
            json!([1, 0, -100]),
            json!([0, -5001, 0]),
            json!([0, 1]),
        ] {
            let mut bad = b.clone();
            bad["loadsN"][3] = f;
            assert!(!valid(&fixture(bad)));
        }
    }

    #[test]
    fn rejects_wrong_winner_mixed_scopes_and_replayed_receipts() {
        let original = fixture(brief());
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
