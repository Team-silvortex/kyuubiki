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
        "lese":{"version":crate::lese_evidence::LESE_VERSION,"model":"model","protocol":"chat","agents":["peer1","peer2"],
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
fn routing_never_becomes_reusable_lese_source() {
    let mut doc = example(-3., 4.9);
    doc["lese"].as_object_mut().unwrap().remove("archive");
    let source = &mut doc["lese"]["programs"][0]["source"];
    *source = json!(format!("// measurement note\n{SOURCE}"));
    assert!(is_editor_report(&doc));
    for line in ["// @next-model partner", "  //  @Next-Model primary"] {
        for sep in ["\r", "\n", "\r\n", "\u{2028}", "\u{2029}"] {
            doc["lese"]["programs"][0]["source"] = json!(format!("{SOURCE}{sep}{line}"));
            assert!(!is_editor_report(&doc));
        }
    }
}

#[test]
fn only_an_accepted_program_can_hand_the_next_call_to_an_approved_model() {
    let mut doc = example(-3., 4.9);
    doc["lese"]["partner"] = json!("specialist");
    for (i, call) in doc["modelCalls"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .enumerate()
    {
        call["model"] = json!(if i < 10 { "model" } else { "specialist" });
    }
    // The first load script was rejected; its correction stays with the primary.
    doc["modelCalls"][5]["requestedNext"] = json!("specialist");
    doc["modelCalls"][9]["requestedNext"] = json!("specialist");
    assert!(is_editor_report(&doc));
    let url = doc
        .to_string()
        .replace("specialist", "https://another.test");
    assert!(!is_editor_report(&serde_json::from_str(&url).unwrap()));
    for (pointer, value) in [
        ("/modelCalls/0/model", json!("specialist")),
        ("/modelCalls/6/model", json!("specialist")),
        ("/modelCalls/5/requestedNext", json!("external")),
        ("/modelCalls/9/requestedNext", Value::Null),
        ("/modelCalls/10/model", json!("model")),
        ("/modelCalls/10/model", json!("external")),
        ("/lese/partner", json!("model")),
        ("/lese/partner", json!("https://another.test")),
    ] {
        let mut changed = doc.clone();
        *changed.pointer_mut(pointer).unwrap() = value;
        assert!(!is_editor_report(&changed), "{pointer}");
    }
    doc["modelCalls"][10]["requestedNext"] = json!("model");
    assert!(!is_editor_report(&doc));
    doc["lese"].as_object_mut().unwrap().remove("partner");
    assert!(!is_editor_report(&doc));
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
        ("/lese/version", json!("0.5.1")),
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
