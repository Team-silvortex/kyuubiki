//! Deterministic host-side compiler for a two-zone, constant-depth cantilever.
//! A through-thickness heat solve supplies delta T, not K/m, to the thermal beam.
use super::{
    ResultOf,
    coupled::{Grade, Proposal, Section},
};
use kyuubiki_headless_sdk::workflow_optimization::Program;
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{Read, Write},
    path::Path,
};

pub const APPROVED: &[&str] = &[
    "solve.heat_bar_1d",
    "solve.thermal_beam_1d",
    "solve.modal_frame_2d",
];

fn level(s: &Section) -> Value {
    let (e, de, density, k, alpha) = match s.grade {
        Grade::A => (69., 0.03, 2700., 160., 23e-6),
        Grade::B => (200., 0.05, 7800., 45., 12e-6),
    };
    json!({
        "id": format!("{:?}-{}-{}-{}", s.grade, s.root_um, s.tip_um, s.h_um),
        "values":{"root_um":s.root_um,"tip_um":s.tip_um,"h_um":s.h_um,
                  "E_GPa":e,"dE":de,"rho":density,"k":k,"alpha":alpha}
    })
}

fn bending() -> Value {
    let nodes = (0..=2)
        .map(|i| {
            json!({
                "id":format!("n{i}"),"x":i as f64/10.0, "fix_y":i==0,"fix_rz":i==0,
                "load_y":if i==2 {json!({"$expr":"F"})}else{json!(0)}, "moment_z":0
            })
        })
        .collect::<Vec<_>>();
    let elements = ["root", "tip"]
        .iter()
        .enumerate()
        .map(|(i, half)| {
            json!({
                "id":half,"node_i":i,"node_j":i+1,"youngs_modulus":{"$expr":"E"},
                "moment_of_inertia":{"$expr":format!("I_{half}")},
                "section_modulus":{"$expr":format!("Z_{half}")},
                "thermal_expansion":{"$expr":"alpha"},"section_depth":{"$expr":"h"},
                "distributed_load_y":0,"temperature_gradient_y":{"$expr":"heat.max_temperature"}
            })
        })
        .collect::<Vec<_>>();
    json!({"nodes":nodes,"elements":elements})
}

fn vibration(n: usize) -> Value {
    let nodes = (0..=n)
        .map(|i| {
            json!({
                "id":format!("n{i}"),"x":i as f64/(5*n) as f64,"y":0,
                "fix_x":i==0,"fix_y":i==0,"fix_rz":i==0,"load_x":0,"load_y":0,"moment_z":0
            })
        })
        .collect::<Vec<_>>();
    let elements = (0..n)
        .map(|i| {
            let half = if i < n / 2 { "root" } else { "tip" };
            json!({"id":format!("e{i}"),"node_i":i,"node_j":i+1,
            "area":{"$expr":format!("A_{half}")},"youngs_modulus":{"$expr":"E"},
            "moment_of_inertia":{"$expr":format!("I_{half}")},
            "section_modulus":{"$expr":format!("Z_{half}")},"density":{"$expr":"rho"}})
        })
        .collect::<Vec<_>>();
    json!({"nodes":nodes,"elements":elements,"mode_count":1})
}

pub(super) fn program(input: &Proposal, n: usize) -> ResultOf<Program> {
    input.check()?;
    if !matches!(n, 4 | 8 | 16 | 32 | 64 | 128) {
        return Err("modal mesh must be a power of two from 4 to 128".into());
    }
    let mut derived = vec![
        json!({"id":"F","value":{"op":"mul","args":["force","duty"]}}),
        json!({"id":"q","value":{"op":"mul","args":[10000,"F"]}}),
        json!({"id":"h","value":{"op":"div","args":["h_um",1e6]}}),
        json!({"id":"E","value":{"op":"mul","args":["E_GPa",1e9]}}),
    ];
    for name in ["root", "tip"] {
        let a = format!("A_{name}");
        derived.push(json!({"id":a,"value":{"op":"mul","args":[format!("{name}_um"),1e-6,"h"]}}));
        derived.push(json!({"id":format!("I_{name}"),"value":{"op":"div","args":[
            {"op":"mul","args":[a,"h","h"]},12]}}));
        derived.push(json!({"id":format!("Z_{name}"),"value":{"op":"div","args":[
            {"op":"mul","args":[a,"h"]},6]}}));
    }
    let levels = input.designs.iter().map(level).collect::<Vec<_>>();
    let stages = vec![
        json!({"id":"heat","operator_id":APPROVED[0],"fields":["max_temperature","max_heat_flux"],
          "model":{"nodes":[{"id":"reference","x":0,"fix_temperature":true,"temperature":0,"heat_load":0},
             {"id":"hot","x":{"$expr":"h"},"fix_temperature":false,"temperature":0,"heat_load":{"$expr":"q"}}],
            "elements":[{"id":"unit_area","node_i":0,"node_j":1,"area":1,"conductivity":{"$expr":"k"}}]}}),
        json!({"id":"bend","operator_id":APPROVED[1],
          "fields":["max_displacement","max_stress","total_strain_energy","max_moment","max_temperature_gradient"],
          "model":bending()}),
        json!({"id":"modal","operator_id":APPROVED[2],
          "fields":["min_frequency_hz","total_mass"],"model":vibration(n)}),
    ];
    // Compare the upper mass on integer micrometres so equal-area designs remain tied.
    let doc = json!({
        "schema_version":"kyuubiki.robust-workflow/v1","id":format!("coupled-step-m{n}"),
        "max_parallel_solves":4,
        "variables":[{"id":"section","levels":levels}],
        "cases":[{"id":"F1","values":{"force":1,"duty":1}},
                 {"id":"F2","values":{"force":2,"duty":1}},
                 {"id":"F3","values":{"force":3,"duty":1}}],
        "uncertainties":[
            {"variable":"root_um","mode":"absolute","radius":25},
            {"variable":"tip_um","mode":"absolute","radius":25},
            {"variable":"h_um","mode":"absolute","radius":25},
            {"variable":"E_GPa","mode":"fraction","radius":"dE"},
            {"variable":"k","mode":"fraction","radius":0.1},
            {"variable":"duty","mode":"fraction","radius":0.1}
        ],
        "derived":derived,"stages":stages,
        "constraints":[
          {"id":"deflection","value":{"op":"mul","args":[1000,"bend.max_displacement"]},"relation":"le","limit":1,"unit":"mm"},
          {"id":"stress","value":{"op":"div","args":["bend.max_stress",1e6]},"relation":"le","limit":15,"unit":"MPa"},
          {"id":"delta_T","value":"heat.max_temperature","relation":"le","limit":5,"unit":"K"},
          {"id":"frequency","value":"modal.min_frequency_hz","relation":"ge","limit":98,"unit":"Hz"}
        ],
        "objective":{"direction":"minimize","unit":"g","value":{"op":"div","args":[
          {"op":"mul","args":["rho","h_um",{"op":"add","args":["root_um","tip_um"]}]},1e10]}}
    });
    Ok(serde_json::from_value(doc)?)
}

// Modal refinement has its own identity and only a frequency constraint.
// Do not inherit the mechanical/thermal pass flags from another mesh.
pub(super) fn refinement(input: &Proposal, n: usize) -> ResultOf<Program> {
    let mut p = program(input, n)?;
    p.id = format!("step-unloaded-modal-m{n}");
    p.cases = vec![serde_json::from_value(json!({"id":"free","values":{}}))?];
    p.uncertainties
        .retain(|x| matches!(x.variable.as_str(), "root_um" | "tip_um" | "h_um" | "E_GPa"));
    p.derived.retain(|x| !matches!(x.id.as_str(), "F" | "q"));
    p.stages.retain(|x| x.id == "modal");
    p.constraints.retain(|x| x.id == "frequency");
    Ok(p)
}

pub(super) fn read_grid(input: &Path) -> ResultOf<Proposal> {
    let mut buf = vec![];
    File::open(input)?.take(32769).read_to_end(&mut buf)?;
    if buf.len() > 32768 {
        return Err("oversized grid input".into());
    }
    let proposal: Proposal = serde_json::from_slice(&buf)?;
    proposal.check()?;
    Ok(proposal)
}

pub(super) fn compile(
    input: &Path,
    n: usize,
    out: &Path,
    modal_only: bool,
    challenge: Option<(super::challenge::Challenge, bool)>,
) -> ResultOf<()> {
    let proposal = read_grid(input)?;
    let p = if modal_only {
        refinement(&proposal, n)?
    } else {
        program(&proposal, n)?
    };
    let p = if let Some((v, combined)) = challenge {
        v.apply(p, combined)?
    } else {
        p
    };
    let plan = p.compile(APPROVED, 65536)?;
    let doc = serde_json::to_vec_pretty(plan.program())?;
    let mut file = File::create_new(out)?;
    file.write_all(&doc)?;
    file.sync_all()?;
    println!(
        "{}",
        json!({"id":plan.program().id,"designs":proposal.designs.len(),
        "samples_per_case":plan.preview().samples.len(),"logical_solves":plan.preview().solves,
        "program_sha256":plan.preview().program_sha256})
    );
    Ok(())
}
