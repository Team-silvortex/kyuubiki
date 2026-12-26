//! Gate for the native save dialog. Physics and pool membership are checked
//! during the live study, not reconstructed here from a second tool registry.
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Report {
    format: String,
    job_group: String,
    progress: Progress,
    selection: usize,
    trials: Vec<Trial>,
    tools: Vec<Card>,
    model_calls: Vec<Call>,
    planner: Option<String>,
    readout: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Progress {
    phase: String,
    jobs: usize,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call {
    round: usize,
    status: u16,
    ms: u64,
    tokens: Option<Counts>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Counts {
    input: u64,
    output: u64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Trial {
    trial: usize,
    base: usize,
    project_id: String,
    model_id: String,
    version_id: String,
    job_id: String,
    worker_id: String,
    input: Input,
    metrics: BTreeMap<String, f64>,
    readings: Vec<Vec<f64>>,
    temperature_from: Option<TemperatureFrom>,
}

#[derive(Deserialize, PartialEq)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct TemperatureFrom {
    trial: usize,
    reference_c: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Input {
    tool: String,
    nodes: Vec<Vec<Value>>,
    members: Vec<Vec<Value>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Card {
    tool: String,
    min_nodes: usize,
    nodes: Vec<String>,
    members: Vec<String>,
    results: BTreeMap<String, String>,
    nodal: BTreeMap<String, String>,
}

fn id(s: &str) -> bool {
    (1..=128).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn matches_card(row: &Trial, card: &Card) -> bool {
    let input = &row.input;
    let n = input.nodes.len();
    (2..=24).contains(&card.min_nodes)
        && (card.min_nodes..=24).contains(&n)
        && (1..=48).contains(&input.members.len())
        && (1..=16).contains(&card.nodes.len())
        && (3..=16).contains(&card.members.len())
        && input.nodes.iter().all(|node| {
            node.len() == card.nodes.len()
                && node.iter().zip(&card.nodes).all(|(x, col)| {
                    if col.ends_with(":bool") {
                        x.is_boolean()
                    } else {
                        x.is_number()
                    }
                })
        })
        && input.members.iter().all(|m| {
            m.len() == card.members.len()
                && m.iter().all(Value::is_number)
                && m[0] != m[1]
                && m[..2]
                    .iter()
                    .all(|v| v.as_u64().is_some_and(|i| i < n as u64))
        })
        && !card.results.is_empty()
        && row.metrics.keys().eq(card.results.keys())
        && !card.nodal.is_empty()
        && row.readings.len() == n
        && row.readings.iter().all(|r| r.len() == card.nodal.len())
}

const HEAT: &str = "solve_heat_bar_1d";
const EXPANSION: &str = "solve_thermal_bar_1d";

fn thermal_lineage(row: &Trial, previous: &[Trial]) -> bool {
    let link = row.temperature_from.as_ref();
    let input = &row.input;
    if input.tool != EXPANSION {
        return link.is_none();
    }
    if row.base > 0 && previous[row.base - 1].temperature_from.as_ref() != link {
        return false;
    }
    let Some(link) = link else {
        return !previous.iter().any(|r| r.input.tool == HEAT);
    };
    if !(1..=previous.len()).contains(&link.trial) || !(-273.15..=1e5).contains(&link.reference_c) {
        return false;
    }
    let source = &previous[link.trial - 1];
    let mesh = &source.input;
    if mesh.tool != HEAT
        || mesh.nodes.len() != input.nodes.len()
        || mesh.members.len() != input.members.len()
    {
        return false;
    }
    // These rows have already passed the card and index checks. Match by
    // physical coordinate so reordering nodes cannot swap their readings.
    let mut seen = BTreeSet::new();
    for node in &input.nodes {
        let Some(x) = node.first().and_then(Value::as_f64) else {
            return false;
        };
        let Some(i) = mesh.nodes.iter().position(|n| n[0].as_f64() == Some(x)) else {
            return false;
        };
        let t = source.readings[i][0];
        let delta = t - link.reference_c;
        let scale = t.abs().max(link.reference_c.abs()).max(delta.abs());
        if !seen.insert(i)
            || !delta.is_finite()
            || !node
                .get(3)
                .and_then(Value::as_f64)
                .is_some_and(|v| (v - delta).abs() <= 4.0 * f64::EPSILON * scale)
        {
            return false;
        }
    }
    let section = |model: &Input, m: &[Value]| {
        let x = |j: usize| model.nodes.get(m[j].as_u64()? as usize)?.first()?.as_f64();
        Some((x(0)?, x(1)?, m[2].as_f64()?))
    };
    let mut sections: Vec<_> = mesh.members.iter().map(|m| section(mesh, m)).collect();
    for member in &input.members {
        let Some(key) = section(input, member) else {
            return false;
        };
        let Some(i) = sections.iter().position(|s| *s == Some(key)) else {
            return false;
        };
        sections.swap_remove(i);
    }
    true
}

pub(super) fn valid(data: &Value) -> bool {
    if data["format"] != "kyuubiki.harness-lese/v1" {
        return false;
    }
    let Ok(report) = Report::deserialize(data) else {
        return false;
    };
    let n = report.trials.len();
    if report.format != "kyuubiki.harness-lese/v1"
        || !id(&report.job_group)
        || report.progress.phase != "done"
        || report.progress.jobs != n
        || !(1..=6).contains(&n)
        || !(1..=n).contains(&report.selection)
        || !(1..=n).contains(&report.tools.len())
        || !(n + 1..=10).contains(&report.model_calls.len())
        || report
            .planner
            .as_ref()
            .is_some_and(|s| s.is_empty() || s.len() > 128)
        || !report.readout["facts"]
            .as_array()
            .is_some_and(|facts| facts.len() == n)
    {
        return false;
    }
    for (i, call) in report.model_calls.iter().enumerate() {
        if call.round != i + 1
            || !(200..300).contains(&call.status)
            || call.ms > 9_007_199_254_740_991
            || call
                .tokens
                .as_ref()
                .is_some_and(|t| t.input.checked_add(t.output).is_none())
        {
            return false;
        }
    }
    let mut jobs = BTreeSet::new();
    let mut models = BTreeSet::new();
    let mut versions = BTreeSet::new();
    let mut used = BTreeSet::new();
    for (i, row) in report.trials.iter().enumerate() {
        let Some(card) = report.tools.iter().find(|t| t.tool == row.input.tool) else {
            return false;
        };
        if !id(&card.tool)
            || !card.tool.starts_with("solve_")
            || row.trial != i + 1
            || row.base > i
            || (row.base > 0 && report.trials[row.base - 1].input.tool != card.tool)
            || row.project_id != report.job_group
            || !row
                .worker_id
                .strip_prefix("rust-agent-rpc@")
                .is_some_and(|s| !s.is_empty() && s.len() <= 160)
            || !id(&row.job_id)
            || !jobs.insert(&row.job_id)
            || !id(&row.model_id)
            || !models.insert(&row.model_id)
            || !id(&row.version_id)
            || !versions.insert(&row.version_id)
            || !matches_card(row, card)
            || !thermal_lineage(row, &report.trials[..i])
        {
            return false;
        }
        used.insert(&card.tool);
    }
    used.len() == report.tools.len()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn thermal_export_rechecks_the_receipt_not_the_caption() {
        let heat = json!({
            "trial":1, "base":0, "projectId":"p", "workerId":"rust-agent-rpc@w",
            "modelId":"m1", "versionId":"v1", "jobId":"j1",
            "input":{"tool":HEAT, "nodes":[[0,true,22,0],[0.16,false,0,1.8]],
                     "members":[[0,1,0.00008,150]]},
            "metrics":{"temperature":46}, "readings":[[22],[46]]
        });
        let next = json!({
            "trial":2, "base":0, "projectId":"p", "workerId":"rust-agent-rpc@w",
            "modelId":"m2", "versionId":"v2", "jobId":"j2",
            "input":{"tool":EXPANSION, "nodes":[[0.16,false,0,24],[0,true,0,0]],
                     "members":[[1,0,0.00008,71e9,0.000021]]},
            "metrics":{"displacement":0.00004032}, "readings":[[0.00004032],[0]],
            "temperatureFrom":{"trial":1,"referenceC":22}
        });
        let calls: Vec<_> = (1..=3)
            .map(|i| json!({"round":i,"status":200,"ms":10}))
            .collect();
        let record = json!({
            "format":"kyuubiki.harness-lese/v1", "jobGroup":"p",
            "progress":{"phase":"done","jobs":2}, "selection":2, "trials":[heat,next],
            "modelCalls":calls, "readout":{"facts":[["heat","46"],["bar","0.00004032"]]},
            "tools":[
                {"tool":HEAT,"minNodes":2,"nodes":["x","fixed:bool","t","q"],
                 "members":["i","j","area","k"],"results":{"temperature":"°C"},"nodal":{"t":"°C"}},
                {"tool":EXPANSION,"minNodes":2,"nodes":["x","fixed:bool","load","delta"],
                 "members":["i","j","area","E","alpha"],"results":{"displacement":"m"},"nodal":{"ux":"m"}}
            ]
        });
        assert!(valid(&record));
        for (pointer, value) in [
            ("/trials/1/temperatureFrom", Value::Null),
            ("/trials/1/temperatureFrom/trial", json!(2)),
            ("/trials/1/temperatureFrom/referenceC", json!(0)),
            ("/trials/1/input/nodes/0/3", json!(2)),
            ("/trials/1/input/nodes/0/0", json!(0.15)),
            ("/trials/1/input/members/0/2", json!(0.00009)),
            ("/trials/0/readings/1/0", json!(45)),
        ] {
            let mut bad = record.clone();
            *bad.pointer_mut(pointer).unwrap() = value;
            assert!(!valid(&bad), "{pointer}");
        }
    }
}
