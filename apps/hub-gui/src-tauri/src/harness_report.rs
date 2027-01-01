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
    decision_recovery: Option<DecisionRecovery>,
    readout: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct DecisionRecovery {
    digest: String,
    prior_attempts: usize,
    ceiling: usize,
    model: String,
}

impl DecisionRecovery {
    fn valid(&self, first: usize) -> bool {
        (4..=8).contains(&first)
            && (first + 4..=11).contains(&self.prior_attempts)
            && self.ceiling == self.prior_attempts + 1
            && self.digest.len() == 64
            && self
                .digest
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && public_model_id(&self.model)
    }
}

// Match the Hub's publicModelId for the newly authorized decision maker.
fn public_model_id(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    (1..=128).contains(&name.len())
        && !name.contains("://")
        && name.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_alphanumeric() || b == b'_' || (i > 0 && b"./:@+-".contains(&b))
        })
        && !(name.len() >= 32 && name.bytes().all(|b| b.is_ascii_hexdigit()))
        && !lower.starts_with("sk-")
        && !lower.starts_with("bearer")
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

const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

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
    if data["format"] != "kyuubiki.harness-lese/v1"
        || data
            .get("decisionRecovery")
            .is_some_and(|v| !v.is_object() || data.get("planner").is_some())
    {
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
    // Only the last receipt can jump over missing attempts, and only after
    // all six trials. The ordinary report still needs every call in order.
    let count = report.model_calls.len();
    let last_round = match &report.decision_recovery {
        Some(recovery) if n == 6 && count > 0 && recovery.valid(count - 1) => recovery.ceiling,
        None if (n + 1..=10).contains(&count) => count,
        _ => return false,
    };
    for (i, call) in report.model_calls.iter().enumerate() {
        let expected = if i + 1 == count { last_round } else { i + 1 };
        let raw = &data["modelCalls"][i];
        if report.decision_recovery.is_some()
            && (!raw.is_object()
                || raw.get("tokens").is_some_and(|v| !v.is_object())
                || call
                    .tokens
                    .as_ref()
                    .is_some_and(|t| t.input.max(t.output) > MAX_SAFE_INTEGER))
        {
            return false;
        }
        if call.round != expected
            || !(200..300).contains(&call.status)
            || call.ms > MAX_SAFE_INTEGER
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

    fn recovered(first: usize, prior: usize) -> Value {
        let trials: Vec<_> = (1..=6)
            .map(|i| {
                json!({
                    "trial":i, "base":0, "projectId":"p", "workerId":"rust-agent-rpc@local",
                    "modelId":format!("m{i}"), "versionId":format!("v{i}"), "jobId":format!("j{i}"),
                    "input":{"tool":"solve_spring_1d", "nodes":[[0,true,0],[1,false,i]],
                             "members":[[0,1,100]]},
                    "metrics":{"max_force":i,"max_displacement":i as f64 / 100.0},
                    "readings":[[0],[i as f64 / 100.0]]
                })
            })
            .collect();
        let calls: Vec<_> = (1..=first)
            .chain([prior + 1])
            .map(|round| json!({"round":round,"ms":round*10,"status":200}))
            .collect();
        json!({
            "format":"kyuubiki.harness-lese/v1", "jobGroup":"p",
            "progress":{"phase":"done","jobs":6}, "selection":1, "trials":trials,
            "modelCalls":calls, "readout":{"facts":vec![["label","value"];6]},
            "decisionRecovery":{"digest":"ab01".repeat(16),"priorAttempts":prior,
                "ceiling":prior+1,"model":"team/final-2.1:small@v1+"},
            "tools":[{"tool":"solve_spring_1d","minNodes":2,"nodes":["x","fixed:bool","f"],
                "members":["i","j","k"],"results":{"max_force":"N","max_displacement":"m"},
                "nodal":{"ux":"m"}}]
        })
    }

    #[test]
    fn only_one_reauthorized_decision_can_follow_the_checkpoint_gap() {
        for first in 3..=9 {
            for prior in 7..=12 {
                assert_eq!(
                    valid(&recovered(first, prior)),
                    (4..=8).contains(&first) && prior >= first + 4 && prior <= 11,
                    "first={first}, prior={prior}"
                );
            }
        }
        let mut report = recovered(5, 11);
        report["modelCalls"][5]["status"] = json!(299);
        report["modelCalls"][5]["tokens"] = json!({"input":12,"output":2});
        assert!(valid(&report));
        for (path, value) in [
            ("/decisionRecovery/digest", json!("A".repeat(64))),
            ("/decisionRecovery/digest", json!("g".repeat(64))),
            ("/decisionRecovery/digest", json!("0".repeat(63))),
            ("/decisionRecovery/priorAttempts", json!(10)),
            ("/decisionRecovery/ceiling", json!(11)),
            ("/decisionRecovery/model", json!("Sk-example")),
            ("/decisionRecovery/model", json!("BEARER-example")),
            ("/decisionRecovery/model", json!("a".repeat(32))),
            ("/decisionRecovery/model", json!("https://example.invalid")),
            ("/decisionRecovery/model", json!("/leading-slash")),
            ("/decisionRecovery/model", json!("x".repeat(129))),
            ("/modelCalls/1/round", json!(3)),
            ("/modelCalls/4/round", json!(11)),
            ("/modelCalls/5/round", json!(6)),
            ("/modelCalls/5/round", json!(13)),
            ("/modelCalls/0/status", json!(199)),
            ("/modelCalls/5/status", json!(300)),
            ("/modelCalls/5/ms", json!(MAX_SAFE_INTEGER + 1)),
            ("/modelCalls/5/tokens/input", json!(MAX_SAFE_INTEGER + 1)),
            ("/modelCalls/5/tokens", Value::Null),
            ("/modelCalls/5/tokens", json!([12, 2])),
            ("/modelCalls/5", json!([12, 299, 120, null])),
            ("/trials/5/jobId", json!("j1")),
            ("/selection", json!(7)),
            ("/progress/phase", json!("stopped")),
        ] {
            let mut bad = report.clone();
            *bad.pointer_mut(path).unwrap() = value;
            assert!(!valid(&bad), "{path}");
        }
        for path in ["/decisionRecovery", "/modelCalls/5"] {
            let mut bad = report.clone();
            bad.pointer_mut(path).unwrap()["extra"] = json!("not public");
            assert!(!valid(&bad), "{path}");
        }
        report["planner"] = json!("another");
        assert!(!valid(&report));
    }

    #[test]
    fn recovery_cannot_relabel_a_partial_study_or_extend_an_ordinary_ledger() {
        let mut partial = recovered(5, 11);
        partial["progress"]["jobs"] = json!(5);
        partial["trials"].as_array_mut().unwrap().pop();
        partial["readout"]["facts"].as_array_mut().unwrap().pop();
        assert!(!valid(&partial));

        let mut ordinary = recovered(6, 11);
        ordinary.as_object_mut().unwrap().remove("decisionRecovery");
        assert!(!valid(&ordinary));
        ordinary["modelCalls"][6]["round"] = json!(7);
        assert!(valid(&ordinary));
        for round in 8..=11 {
            ordinary["modelCalls"]
                .as_array_mut()
                .unwrap()
                .push(json!({"round":round,"ms":1,"status":200}));
            assert_eq!(valid(&ordinary), round <= 10);
        }
    }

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
