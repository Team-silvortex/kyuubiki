//! Dedicated decision probes. Preserve strict floating point verdicts even
//! where an exact integer mechanics reference lands precisely on 15 MPa.
use super::{
    ResultOf,
    coupled::{Proposal, Section},
    coupled_model::{APPROVED, program},
    shard,
};
use kyuubiki_headless_sdk::SolverRpcClient;
use serde_json::json;
use std::{fs::File, io::Write, net::SocketAddr, path::Path};

pub(super) fn cases() -> Vec<(Section, usize)> {
    let mut cases = vec![];
    for section in shard::sections() {
        // M = F * 0.2 at the root or F * 0.1 at midspan.
        let w = section.root_um.min(2 * section.tip_um) as u64;
        for f in 1..=3 {
            if 12 * f * 100_000_000_000 == 15 * w * u64::from(section.h_um).pow(2) {
                cases.push((section, f as usize));
            }
        }
    }
    cases
}

pub(super) fn run(addr: SocketAddr, agent: &str, out: &Path) -> ResultOf<()> {
    if !addr.ip().is_loopback() || addr.port() == 0 || out.try_exists()? {
        return Err("use a loopback endpoint and a new output path".into());
    }
    let client = SolverRpcClient::new(addr.ip().to_string(), addr.port());
    let build = shard::identity(&client, agent)?;
    let mut conn = client.session();
    let cases = cases();
    let mut rows = vec![];
    for group in cases.chunks(64) {
        let input = Proposal {
            designs: group.iter().map(|(s, _)| *s).collect(),
        };
        let mut spec = program(&input, 128)?;
        spec.id = "boundary-probe".into();
        spec.uncertainties.clear();
        let normal = spec.cases.clone();
        spec.cases.clear();
        for c in normal {
            for ppm in [-1, 0, 1] {
                let mut case = c.clone();
                case.id = format!("{}_{}", case.id, ppm + 1);
                *case.values.get_mut("force").unwrap() *= 1. + ppm as f64 / 1e6;
                spec.cases.push(case);
            }
        }
        let plan = spec.compile(APPROVED, 65536)?;
        for (i, &(section, load)) in group.iter().enumerate() {
            let mut checks = vec![];
            for offset in 0..3 {
                let point =
                    plan.probe_with(i + 1, (load - 1) * 3 + 1 + offset, 0, |op, model| {
                        Ok(conn
                            .solve_study(op.strip_prefix("solve.").unwrap(), model.clone())?
                            .result)
                    })?;
                let stress = point.values["bend.max_stress"];
                if (stress / 15e6 - 1. - (offset as f64 - 1.) / 1e6).abs() > 2e-12
                    || (offset == 0 && stress >= 15e6)
                    || (offset == 2 && stress <= 15e6)
                {
                    return Err(format!("unexpected stress at {section:?}").into());
                }
                checks.push(json!({"force":point.values["F"],"stress_pa":stress,
                    "stress_pass":point.evaluation.constraints["stress"].margin>=0.,
                    "frequency_hz":point.values["modal.min_frequency_hz"],
                    "deflection_mm":point.evaluation.constraints["deflection"].governing.value,
                    "delta_t_k":point.values["heat.max_temperature"],"passed":point.evaluation.passed}));
            }
            rows.push(json!({"section":section,"load":load,"checks":checks}));
        }
    }
    if build != shard::identity(&client, agent)? {
        return Err("Agent changed".into());
    }
    let result = json!({"schema_version":"kyuubiki.two-zone-boundary/v1","agent":agent,"elements":128,
        "solver_build":build,"calls":9*rows.len(),"rows":rows});
    let mut f = File::create_new(out)?;
    f.write_all(&serde_json::to_vec(&result)?)?;
    f.sync_all()?;
    println!(
        "{}",
        json!({"probes":rows.len(),"calls":9*rows.len(),"agent":agent})
    );
    Ok(())
}
