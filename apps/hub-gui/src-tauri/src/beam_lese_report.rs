use super::lese_evidence::{archive_matches, programs};
use serde_json::Value;
use std::collections::HashSet;

const CARDS: [&str; 10] = [
    "inspect", "project", "section", "geometry", "support", "load", "save", "solve", "result",
    "resize",
];

// The model writes ten programs. V2 reuses the last save/solve/result sources,
// never their execution receipts. Up to three rejected attempts may precede
// accepted programs, not follow them or silently consume an unrelated turn.
pub(super) fn valid(data: &Value) -> bool {
    check(data) == Some(true)
}

#[cfg(test)]
#[path = "beam_lese_report_test.rs"]
mod tests;

fn check(data: &Value) -> Option<bool> {
    let lese = &data["lese"];
    let input = &data["input"];
    let force = input["forceN"].as_f64()?;
    let agents = lese["agents"].as_array()?;
    let [first, last] = data["versions"].as_array()?.as_slice() else {
        return None;
    };
    if !programs(data, &CARDS)?
        || !archive_matches(lese, last, false)?
        || !(1..=8).contains(&agents.len())
        || input["widthMm"] != 12
        || input["spanMm"] != 200
        || input["modulusGPa"] != 69
        || input["clamp"] != "left"
        || ![-2., -3., -5.].contains(&force)
        || data["limits"]["tipMm"] != 1
        || data["limits"]["stressMPa"] != 15
    {
        return None;
    }
    let mut allowed = HashSet::new();
    for item in agents {
        let agent = item.as_str()?;
        if agent.is_empty() || !allowed.insert(agent) {
            return None;
        }
    }
    // Independent check for this fixed elastic cantilever only (mm, N, MPa).
    let tip = |h: f64| 4. * force * 200_f64.powi(3) / (69000. * 12. * h.powi(3));
    let stress = |h: f64| 6. * force.abs() * 200. / (12. * h * h);
    let best = (41..=70)
        .map(|v| f64::from(v) / 10.)
        .find(|&h| tip(h).abs() <= 1. && stress(h) <= 15.)?;
    for (row, depth) in [(first, 4.), (last, best)] {
        let worker = row["workerId"].as_str()?.strip_prefix("rust-agent-rpc@")?;
        let energy = force * tip(depth) / 2000.;
        if !allowed.contains(worker)
            || row["depthMm"].as_f64()? != depth
            || (row["tipMm"].as_f64()? - tip(depth)).abs() > 1e-6
            || (row["peakStressMPa"].as_f64()? - stress(depth)).abs() > 1e-6
            || (row["strainEnergyJ"].as_f64()? - energy).abs() > energy * 1e-7
        {
            return None;
        }
    }
    Some(true)
}
