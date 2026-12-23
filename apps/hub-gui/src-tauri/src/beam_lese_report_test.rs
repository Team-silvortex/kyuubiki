use super::CARDS;
use crate::is_editor_report;
use serde_json::{Value, json};

const SOURCE: &str = "fn main() = \"示例\"";

fn version(n: u8, h: f64, load: f64) -> Value {
    // SI quantities, independent of the native report check in mm and MPa.
    let i = 0.012 * (h / 1000.).powi(3) / 12.;
    let tip = load * 0.2f64.powi(3) / (3. * 69e9 * i);
    let stress = load.abs() * 0.2 * (h / 2000.) / i;
    json!({
        "version": n, "versionId":format!("v{n}"), "projectId":"p", "modelId":"m",
        "jobId":format!("job{n}"), "workerId":format!("rust-agent-rpc@peer{n}"),
        "depthMm": h, "strainEnergyJ": tip*load/2., "peakStressMPa": stress/1e6, "tipMm": tip*1000.
    })
}

fn example(force: f64, best: f64) -> Value {
    let mut calls = Vec::new();
    let mut programs = Vec::new();
    let mut files = Vec::new();
    for stage in CARDS {
        for _ in 0..if stage == "load" { 2 } else { 1 } {
            calls.push(json!({"stage":stage,"round":calls.len()+1,"status":200,"ms":25}));
        }
        let round = calls.len();
        programs.push(json!({"round":round,"stage":stage,"source":SOURCE}));
        let root = stage == "inspect";
        files.push(json!({
            "guid":format!("00000000-0000-0000-0000-{round:012x}"),
            "project":root, "path":format!("Assets/Scripts/{round:02}-{stage}.lese"),
            "model_ids": if root { vec![] } else { vec!["m"] }, "bytes":SOURCE.len()
        }));
    }
    json!({
        "format":"kyuubiki.beam-lese/v1","sample":"cantilever-editor","jobGroup":"p",
        "progress":{"phase":"done","jobs":2},
        "input":{"clamp":"left","forceN":force,"modulusGPa":69,"widthMm":12,"spanMm":200},
        "limits":{"tipMm":1,"stressMPa":15},"modelCalls":calls,
        "versions":[version(1,4.,force),version(2,best,force)],
        "lese":{"version":"0.5.1","model":"model","protocol":"chat","agents":["peer1","peer2"],
            "programs":programs,"archive":{"projectId":"p","modelId":"m","versionId":"v2",
                "revision":1,"scripts":files}}
    })
}

#[test]
fn all_approved_loads_accept_repaired_plans_and_optional_bindings() {
    for (load, best) in [(-2., 4.3), (-3., 4.9), (-5., 5.8)] {
        let mut doc = example(load, best);
        assert!(is_editor_report(&doc), "load {load}");
        doc["lese"].as_object_mut().unwrap().remove("archive");
        assert!(is_editor_report(&doc));
        doc["versions"][1] = version(2, best + 0.1, load);
        assert!(
            !is_editor_report(&doc),
            "feasible is not necessarily minimal"
        );
    }
}

#[test]
fn mismatches_block_a_completed_label() {
    let doc = example(-3., 4.9);
    assert!(is_editor_report(&doc));
    for (pointer, value) in [
        ("/input/forceN", json!(-5)),
        ("/versions/1/tipMm", json!(0.985491)),
        ("/versions/1/strainEnergyJ", json!(1.478236)),
        ("/versions/0/peakStressMPa", json!(18750000)),
        ("/versions/1/workerId", json!("rust-agent-rpc@peer0")),
        ("/lese/agents/0", json!("peer2")),
        ("/versions/1/jobId", json!("job1")),
        ("/versions/1/versionId", json!("v1")),
        ("/versions/1/modelId", json!("other")),
        ("/lese/programs/5/round", json!(6)),
        ("/lese/programs/8/stage", json!("solve")),
        ("/modelCalls/5/stage", json!("solve")),
        ("/modelCalls/5/status", json!(403)),
        ("/lese/archive/versionId", json!("v1")),
        (
            "/lese/archive/scripts/1/guid",
            json!("------------------------------------"),
        ),
        (
            "/lese/archive/scripts/1/guid",
            doc["lese"]["archive"]["scripts"][0]["guid"].clone(),
        ),
        ("/lese/archive/scripts/0/model_ids", json!(["m"])),
        ("/lese/archive/scripts/1/model_ids", json!(["other"])),
        (
            "/lese/archive/scripts/1/bytes",
            json!(SOURCE.chars().count()),
        ),
        (
            "/lese/archive/scripts/5/path",
            json!("Assets/Scripts/06-load.lese"),
        ),
    ] {
        let mut modified = doc.clone();
        *modified.pointer_mut(pointer).unwrap() = value;
        assert!(!is_editor_report(&modified), "{pointer}");
    }
}
