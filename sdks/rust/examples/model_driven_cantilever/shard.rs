//! Independent local Agent checks. Each host enumerates the same grid;
//! send only the strided partition assignment, then compare the returned rows.
//! Both the reduced and full sweeps are native probes, not Orchestra journals.
use super::{
    ResultOf,
    coupled::{Grade, Proposal, Section},
    coupled_model::{APPROVED, program, refinement},
};
use kyuubiki_headless_sdk::{
    SolverRpcClient, SolverRpcLimits, SolverRpcSession,
    workflow_optimization::{Plan, PointProbe},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::Write,
    net::SocketAddr,
    path::Path,
    thread,
    time::{Duration, Instant},
};

const COUNT: usize = 27010;

pub(super) fn partition(index: usize, count: usize) -> ResultOf<Vec<Section>> {
    if !(8..=4096).contains(&count) || !(1..=count).contains(&index) {
        return Err("expected a one-based part of 8..4096 shards".into());
    }
    let all = sections();
    if all.len() != COUNT {
        return Err("unexpected grid size".into());
    }
    Ok(all.into_iter().skip(index - 1).step_by(count).collect())
}

pub(super) fn sections() -> Vec<Section> {
    let mut all = Vec::new();
    for grade in [Grade::A, Grade::B] {
        for root_um in (6000..=24000).step_by(250) {
            for tip_um in (6000..=root_um).step_by(250) {
                for h_um in (4000..=5000).step_by(250) {
                    all.push(Section {
                        grade,
                        root_um,
                        tip_um,
                        h_um,
                    });
                }
            }
        }
    }
    all
}

fn sample(plan: &Plan, widths: [f64; 2], h: f64) -> ResultOf<usize> {
    plan.preview()
        .samples
        .iter()
        .position(|row| {
            row.get("root_um") == Some(&widths[0])
                && row.get("tip_um") == Some(&widths[1])
                && row.get("h_um") == Some(&h)
                && row.get("E_GPa") == Some(&-1.)
                && row.get("k").is_none_or(|x| *x == -1.)
                && row.get("duty").is_none_or(|x| *x == 1.)
        })
        .ok_or_else(|| "missing corner".into())
}

fn local(
    client: &mut SolverRpcSession<'_>,
    plan: &Plan,
    design: usize,
    sign: [f64; 2],
    h: f64,
) -> ResultOf<PointProbe> {
    let case = plan.preview().cases_per_design;
    let index = sample(plan, sign, h)?;
    let point = plan.probe_with(design, case, index, |operator, model| {
        let kind = operator
            .strip_prefix("solve.")
            .expect("fixed solve allowlist");
        Ok(client.solve_study(kind, model.clone())?.result)
    })?;
    Ok(point)
}

fn block(client: &SolverRpcClient, grid: &[Section], n: usize) -> ResultOf<Vec<Value>> {
    let input = Proposal {
        designs: grid.to_vec(),
    };
    // At fixed E and h the two width errors are not interchangeable.
    // For this model the lowest E/h suffice for each of the four mode checks.
    let mut static_part = program(&input, n)?;
    static_part.cases.retain(|c| c.id == "F3");
    static_part.stages.retain(|s| s.id != "modal");
    static_part.constraints.retain(|c| c.id != "frequency");
    static_part.id = "step-upper-duty".into();
    let thermal = static_part.compile(APPROVED, 65536)?;
    let modal = refinement(&input, n)?.compile(APPROVED, 65536)?;
    let mut connection = client.session();
    let mut results = Vec::with_capacity(grid.len());
    for (idx, s) in grid.iter().enumerate() {
        let id = idx + 1;
        let thin = local(&mut connection, &thermal, id, [-1., -1.], -1.)?;
        let thick = local(&mut connection, &thermal, id, [1., 1.], 1.)?;
        let mut frequencies = vec![];
        let mut modes_pass = true;
        for sign in [[-1., -1.], [-1., 1.], [1., -1.], [1., 1.]] {
            let measured = local(&mut connection, &modal, id, sign, -1.)
                .map_err(|e| format!("modal {s:?}, signs {sign:?}, n={n}: {e}"))?;
            modes_pass &= measured.evaluation.passed;
            frequencies.push(measured.values["modal.min_frequency_hz"]);
        }
        let f = frequencies.iter().copied().reduce(f64::min).unwrap();
        let v = &thin.values;
        let t = &thick.values;
        if v["bend.max_displacement"] < t["bend.max_displacement"]
            || v["bend.max_stress"] < t["bend.max_stress"]
            || v["heat.max_temperature"] > t["heat.max_temperature"]
            || f <= 0.
        {
            return Err("invalid extreme or monotonicity assumption".into());
        }
        results.push(json!({
            "section":s,"frequencies_hz":frequencies,
            "deflection_mm":1000.*v["bend.max_displacement"],
            "stress_mpa":v["bend.max_stress"]/1e6,
            "delta_t_k":t["heat.max_temperature"],
            "strain_energy_j":v["bend.total_strain_energy"],
            "mass_g":thick.evaluation.objective.value,
            "corner_pass":thin.evaluation.passed && thick.evaluation.passed && modes_pass,
        }));
    }
    Ok(results)
}

pub(super) fn identity(client: &SolverRpcClient, agent: &str) -> ResultOf<Value> {
    let desc = client.describe_agent()?.result;
    if agent.is_empty()
        || desc["deployment_readiness"]["agent_id"] != agent
        || desc["solver_build"]["executable_sha256"]
            .as_str()
            .is_none_or(|s| s.len() != 64 || !s.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        return Err("unexpected local Agent identity or build".into());
    }
    Ok(desc["solver_build"].clone())
}

pub(super) fn run(
    part: &str,
    n: usize,
    lanes: usize,
    addr: SocketAddr,
    agent: &str,
    out: &Path,
    full: bool,
) -> ResultOf<()> {
    let started = Instant::now();
    let (idx, count) = part.split_once('/').ok_or("expected PART/TOTAL")?;
    let (idx, count) = (idx.parse()?, count.parse()?);
    if !addr.ip().is_loopback()
        || addr.port() == 0
        || !(1..=4).contains(&lanes)
        || !matches!(n, 8 | 16 | 32 | 64 | 128)
    {
        return Err("expected loopback Agent, 1..4 lanes, mesh 8/16/32/64/128".into());
    }
    let grid = partition(idx, count)?;
    if out.try_exists()? {
        return Err("use a new shard path".into());
    }
    let client =
        SolverRpcClient::new(addr.ip().to_string(), addr.port()).with_limits(SolverRpcLimits {
            call_timeout: Duration::from_secs(30),
            ..Default::default()
        })?;
    let build = identity(&client, agent)?;
    let mut rows = Vec::new();
    let mut blocks = vec![];
    for wave in grid.chunks(lanes * 64) {
        let items = thread::scope(|scope| {
            let jobs = wave
                .chunks(wave.len().div_ceil(lanes))
                .map(|g| {
                    scope.spawn(|| {
                        if full {
                            super::full::block(&client, g, n)
                        } else {
                            block(&client, g, n).map(|rows| (rows, Value::Null))
                        }
                        .map_err(|e| format!("chunk starting {:?}: {e}", g[0]))
                    })
                })
                .collect::<Vec<_>>();
            jobs.into_iter()
                .map(|j| {
                    j.join()
                        .unwrap_or_else(|_| Err("local check stopped".to_owned()))
                })
                .collect::<Vec<_>>()
        });
        for items in items {
            let (chunk, stats) = items?;
            rows.extend(chunk);
            if full {
                blocks.push(stats);
            }
        }
    }
    if rows.len() != grid.len() || build != identity(&client, agent)? {
        return Err("incomplete shard or changed Agent".into());
    }
    let digest = format!("{:x}", Sha256::digest(serde_json::to_vec(&rows)?));
    let calls = if full {
        blocks
            .iter()
            .flat_map(|s| s["calls"].as_object().unwrap().values())
            .map(|x| x.as_u64().unwrap() as usize)
            .sum()
    } else {
        8 * grid.len()
    };
    let mut data = json!({"schema_version":"kyuubiki.two-zone-corner-check/v1",
        "index":idx,"parts":count,"elements":n,"agent":agent,"solver_build":build,
        "sdk_version":env!("CARGO_PKG_VERSION"),"lanes":lanes,"width_signs":["--","-+","+-","++"],
        "input_echoes_checked":calls,"rows_sha256":digest,"rows":rows});
    if full {
        data["schema_version"] = json!("kyuubiki.two-zone-all-corners/v1");
        data["blocks"] = json!(blocks);
        data.as_object_mut().unwrap().remove("width_signs");
    }
    let mut f = File::create_new(out)?;
    f.write_all(&serde_json::to_vec(&data)?)?;
    f.sync_all()?;
    println!(
        "{}",
        json!({"part":idx,"designs":grid.len(),"calls":calls,
        "agent":agent,"sha256":digest,"seconds":started.elapsed().as_secs_f64()})
    );
    Ok(())
}
