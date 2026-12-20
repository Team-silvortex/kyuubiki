//! A second calculation in N and mm. No saved pass flag is an acceptance oracle.
use super::{Plan, ResultOf, ask, cantilever, provider};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, path::Path};

const BAND_MM: f64 = 2e-9;

#[derive(Serialize)]
pub(super) struct Reading {
    study: &'static str,
    design: usize,
    span_mm: f64,
    thickness_mm: f64,
    force_n: f64,
    tip_mm: f64,
    expected_mm: f64,
    error_mm: f64,
    mid_error_mm: f64,
    relative_errors: [f64; 3],
    decision: &'static str,
    raw_within: bool,
}

fn decision(magnitude_mm: f64) -> &'static str {
    if magnitude_mm < 1. - BAND_MM {
        "below"
    } else if magnitude_mm > 1. + BAND_MM {
        "above"
    } else {
        "boundary"
    }
}

fn number(value: &Value) -> ResultOf<f64> {
    value
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| "invalid numeric field".into())
}

fn readings(root: &Path) -> ResultOf<Vec<Reading>> {
    let plan = Plan::load(&root.join("plan.json"))?;
    let mut rows = Vec::new();
    let mut runs = HashSet::new();
    let mut worker = None;
    for (study, p) in plan.studies() {
        let run = cantilever::verified_run(&root.join(study))?;
        if run.parameters != p || !runs.insert(run.run_id) || run.rows.len() != 6 {
            return Err("unexpected parameters, duplicate or incomplete run".into());
        }
        for (index, row) in run.rows.iter().enumerate() {
            let id = row["agent_id"].as_str().ok_or("missing Agent")?;
            if worker.get_or_insert_with(|| id.to_owned()) != id {
                return Err("mixed Agents".into());
            }
            let design = index / 3;
            let t = p.thickness_mm[design];
            let force = p.loads_n[index % 3];
            let l = p.span_mm;
            let inertia = p.width_mm * t.powi(3) / 12.;
            let rigidity = 1000. * p.youngs_gpa[design] * inertia;
            let deflect = |x: f64| -force * x * x * (3. * l - x) / (6. * rigidity);
            let expected_mm = deflect(l);
            let check = &row["check"];
            let tip_m = number(&check["tip_uy_m"])?;
            let tip_mm = 1000. * tip_m;
            let error_mm = (tip_mm - expected_mm).abs();
            let mid_error_mm = (1000. * number(&check["mid_uy_m"])? - deflect(l / 2.)).abs();
            let mut relative_errors = [0.; 3];
            for (error, (field, reference)) in relative_errors.iter_mut().zip([
                ("max_moment", force * l / 1000.),
                ("max_stress", force * l * t / (2. * inertia) * 1e6),
                (
                    "total_strain_energy",
                    force.powi(2) * l.powi(3) / (6000. * rigidity),
                ),
            ]) {
                *error = (number(&check["mechanics"][field]["value"])? / reference - 1.).abs();
            }
            if error_mm > 1e-9 * (1. + expected_mm.abs())
                || mid_error_mm > 1e-9 * (1. + deflect(l / 2.).abs())
                || number(&check["clamp_uy_m"])?.abs() > 1e-12
                || relative_errors.iter().any(|e| *e > 1e-9)
                || decision(tip_mm.abs()) != decision(expected_mm.abs())
            {
                return Err(format!("N/mm cross-check failed for {study}, row {index}").into());
            }
            rows.push(Reading {
                study,
                design,
                span_mm: l,
                thickness_mm: t,
                force_n: force,
                tip_mm,
                expected_mm,
                error_mm,
                mid_error_mm,
                relative_errors,
                decision: decision(expected_mm.abs()),
                raw_within: tip_m.abs() <= 0.001,
            });
        }
    }
    Ok(rows)
}

pub(super) fn verify(root: &Path) -> ResultOf<()> {
    let rows = readings(root)?;
    let count = |key| rows.iter().filter(|r| r.decision == key).count();
    let report = json!({
        "schema": "kyuubiki.example-cantilever-challenge/v1", "simulation_only": true,
        "band_mm": BAND_MM, "limit_mm": 1,
        "relative_error_fields":["moment","stress","energy"],
        "counts":{"below":count("below"),"boundary":count("boundary"),"above":count("above")},
        "max_abs_tip_error_mm":rows.iter().map(|r|r.error_mm).fold(0., f64::max),
        "readings":rows
    });
    println!(
        "N/mm cross-check: {}; max |tip error|={} mm",
        report["counts"], report["max_abs_tip_error_mm"]
    );
    provider::retain(root, "audit.json", &report)?;
    Ok(())
}

#[derive(Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Verdict {
    invalid: Vec<usize>,
    boundary: Vec<usize>,
    above: Vec<usize>,
}

fn challenge(rows: &[Reading]) -> (Value, Verdict) {
    let mut cases = Vec::new();
    let mut expected = Verdict {
        invalid: vec![],
        boundary: vec![],
        above: vec![],
    };
    // Only numeric inputs and displacements can leave this process. The two
    // negative controls never enter an Agent receipt or an exported project.
    for (i, r) in rows.iter().enumerate() {
        if r.study != "baseline" && (r.expected_mm.abs() - 1.).abs() > 2e-6 {
            continue;
        }
        let mut add = |tip_mm: f64, negative: bool| {
            let id = cases.len() + 1;
            cases.push(json!([id, r.span_mm, r.thickness_mm, r.force_n, tip_mm]));
            if negative {
                expected.invalid.push(id);
            } else if r.decision == "boundary" {
                expected.boundary.push(id);
            } else if r.decision == "above" {
                expected.above.push(id);
            }
        };
        if i == 2 {
            add(r.tip_mm / 1000., true);
        }
        add(r.tip_mm, false);
        if i == 4 {
            add(-r.tip_mm, true);
        }
    }
    (json!(cases), expected)
}

pub(super) fn review(root: &Path, out: &Path) -> ResultOf<()> {
    let rows = readings(root)?;
    let (cases, expected) = challenge(&rows);
    let prompt = format!(
        "Independently audit synthetic cantilever rows [id, span_mm, thickness_mm, downward_force_N, tip_uy_mm]. \
        Fixed clamp, width 20 mm, E=69 GPa, rectangular section, Euler-Bernoulli end load. \
        Check signed tip displacement with tolerance 1e-9 mm + 1e-9 relative to analytical displacement. \
        Invalid data take priority. Among valid rows, boundary means |tip| within 2e-9 mm of 1 mm inclusive. \
        Above means |tip| > 1 mm plus that band. Return ONLY JSON, no prose: \
        {{\"invalid\":[...],\"boundary\":[...],\"above\":[...]}} with ascending integer IDs, \
        each ID at most once; omit valid below-limit IDs. Data: {cases}"
    );
    let verdict: Verdict = ask(out, "gpt-6-astra", &prompt)?;
    let matched = verdict == expected;
    let audit = json!({"advisory_only":true,"cases":cases,"expected":expected,"returned":verdict,"matched":matched});
    provider::retain(out, "blind-review.json", &audit)?;
    println!(
        "Advisory only; blind review matched={matched}, expected={}",
        audit["expected"]
    );
    if !matched {
        return Err("model disagreed with local checks; evidence retained, no retry".into());
    }
    Ok(())
}
