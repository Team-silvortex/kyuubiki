//! Bounded, host-approved robust graph runs. No model API, SSH or solver-specific math here.
#[path = "robust_workflow/archive.rs"]
mod archive;
#[path = "robust_workflow/distinct.rs"]
mod distinct;
#[cfg(test)]
#[path = "robust_workflow/tests.rs"]
mod tests;
use archive::{Trace, check_archive, execute};
use kyuubiki_headless_sdk::{
    ControlPlaneClient, SdkError, SdkResult,
    workflow_optimization::{Evaluation, Plan, Program},
};
use serde::Serialize;
use serde_json::json;
use std::{
    env,
    error::Error,
    fs::{self, File},
    io::{BufWriter, Read, Write},
    path::Path,
    time::Instant,
};

const ALLOWED: &[&str] = &[
    "solve.beam_1d",
    "solve.bar_1d",
    "solve.heat_bar_1d",
    "solve.thermal_beam_1d",
    "solve.modal_frame_2d",
];
const CAP: usize = 65_536;

fn read(path: &Path, limit: usize) -> SdkResult<Vec<u8>> {
    let mut bytes = Vec::new();
    File::open(path)?
        .take(limit as u64 + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(problem("file exceeds size limit"));
    }
    Ok(bytes)
}

fn problem(msg: &str) -> SdkError {
    SdkError::Validation {
        errors: vec![msg.to_string()],
    }
}

#[cfg(unix)]
fn output_dir(path: &Path) -> &Path {
    // A single-component relative filename has an empty parent, not None.
    path.parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
}

fn save(path: &Path, data: &impl Serialize) -> SdkResult<()> {
    let mut file = BufWriter::new(File::create_new(path)?);
    serde_json::to_writer(&mut file, data)?;
    file.flush()?;
    file.get_ref().sync_all()?;
    #[cfg(unix)]
    File::open(output_dir(path))?.sync_all()?;
    Ok(())
}

fn load(path: &Path, limit: usize) -> Result<Plan, Box<dyn Error>> {
    let program: Program = serde_json::from_slice(&read(path, 2 * 1024 * 1024)?)?;
    Ok(program.compile(ALLOWED, limit)?)
}

#[derive(Default)]
struct BoundaryStats {
    count: usize,
    first: Option<serde_json::Value>,
}

impl BoundaryStats {
    fn observe(&mut self, evaluation: &Evaluation) {
        for (name, c) in &evaluation.constraints {
            if c.at_numeric_boundary() {
                self.count += 1;
                self.first.get_or_insert_with(|| {
                    json!({
                        "point":c.governing.point_id,"constraint":name,"value":c.governing.value,
                        "limit":c.limit,"margin":c.margin
                    })
                });
            }
        }
    }
}

fn run(plan: Plan, dir: &Path, client: Option<ControlPlaneClient>) -> Result<(), Box<dyn Error>> {
    let t = Instant::now();
    let mut count = 0;
    let mut boundaries = BoundaryStats::default();
    let receipt_dir = dir.join("batches");
    let offline = client.is_none();
    let mut trace = Trace::open(dir, offline)?;
    let report = plan.run_with(
        |batch| {
            let reply = execute(batch, &receipt_dir, client.as_ref())?;
            count += 1;
            if count == 1 || count % 25 == 0 || count == plan.preview().workflow_jobs {
                eprintln!(
                    "batch {}/{} / {:.1}s",
                    count,
                    plan.preview().workflow_jobs,
                    t.elapsed().as_secs_f64()
                );
            }
            Ok(reply)
        },
        |sample| {
            boundaries.observe(sample.evaluation);
            trace.row(&sample)
        },
    )?;
    trace.finish(dir)?;
    let file = dir.join("report.json");
    if offline {
        let expected = serde_json::to_vec(&report)?;
        if expected != read(&file, expected.len())? {
            return Err("recomputed report differs from stored report".into());
        }
    } else {
        save(&file, &report)?;
    }
    println!(
        "{}",
        json!({"outcome":report.outcome,"solves":report.preview.solves,
        "nominal_feasible":report.nominal_feasible,"feasible":report.feasible,
        "numeric_boundaries":boundaries.count,"first_boundary":boundaries.first,"offline":offline,
        "designs":report.designs.len(),"winners":report.winners,"report":"report.json"})
    );
    Ok(())
}

fn rescore(dir: &Path, revised: &Path, out: &Path) -> Result<(), Box<dyn Error>> {
    let original = load(&dir.join("program.json"), CAP)?;
    let revised = load(revised, CAP)?;
    check_archive(&original, dir, true)?;
    let mut trace = Trace::open(dir, true)?;
    let (source, decision) = original.rescore_with(
        &revised,
        |batch| execute(batch, &dir.join("batches"), None),
        |row| trace.row(&row),
    )?;
    trace.finish(dir)?;
    let expected = serde_json::to_vec(&source)?;
    if expected != read(&dir.join("report.json"), expected.len())? {
        return Err("source report differs from replay".into());
    }
    save(out, &decision)?;
    let r = decision.ranking;
    println!(
        "{}",
        json!({"outcome":r.outcome,"new_solves":0,"source_solves":source.preview.solves,
        "nominal_feasible":r.nominal_feasible,"feasible":r.feasible,
        "numeric_boundaries":decision.numeric_boundaries,"winners":r.winners})
    );
    Ok(())
}

fn loopback(url: &str) -> Result<ControlPlaneClient, Box<dyn Error>> {
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .ok_or("expected http://127.0.0.1:PORT")?
        .parse::<u16>()?;
    if port == 0 || url != format!("http://127.0.0.1:{port}") {
        return Err("invalid loopback endpoint".into());
    }
    Ok(ControlPlaneClient::new(url)?)
}

const USAGE: &str = concat!(
    "usage: robust_workflow check PROGRAM LIMIT | run[-distinct] PROGRAM LIMIT LOOPBACK_URL NEW_DIR | ",
    "resume[-distinct] PROGRAM LIMIT LOOPBACK_URL DIR | audit[-distinct] DIR | rescore DIR REVISED_PROGRAM NEW_REPORT"
);

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.as_slice() {
        [cmd, path, limit] if cmd == "check" => {
            let plan = load(Path::new(path), limit.parse()?)?;
            println!("{}", json!(plan.preview()));
        }
        [cmd, path, limit, url, out] if cmd == "run" || cmd == "run-distinct" => {
            let plan = load(Path::new(path), limit.parse()?)?;
            let client = loopback(url)?;
            let dir = Path::new(out);
            fs::create_dir(dir)?;
            fs::create_dir(dir.join("batches"))?;
            save(&dir.join("program.json"), plan.program())?;
            save(&dir.join("preview.json"), plan.preview())?;
            if cmd == "run-distinct" {
                save(&dir.join("distinct-window.json"), &distinct::window(&plan))?;
                distinct::run(plan, dir, Some(client))?;
            } else {
                run(plan, dir, Some(client))?;
            }
        }
        [cmd, path, limit, url, out] if cmd == "resume" || cmd == "resume-distinct" => {
            let plan = load(Path::new(path), limit.parse()?)?;
            let dir = Path::new(out);
            if dir.join("report.json").try_exists()? {
                return Err("completed run: use audit".into());
            }
            let client = loopback(url)?;
            if cmd == "resume-distinct" {
                distinct::run(plan, dir, Some(client))?;
            } else {
                check_archive(&plan, dir, dir.join("observations.jsonl").try_exists()?)?;
                run(plan, dir, Some(client))?;
            }
        }
        [cmd, dir, revised, out] if cmd == "rescore" => {
            rescore(Path::new(dir), Path::new(revised), Path::new(out))?;
        }
        [cmd, out] if cmd == "audit-distinct" => {
            let dir = Path::new(out);
            distinct::run(load(&dir.join("program.json"), CAP)?, dir, None)?;
        }
        [cmd, out] if cmd == "audit" => {
            let dir = Path::new(out);
            let plan = load(&dir.join("program.json"), CAP)?;
            check_archive(&plan, dir, true)?;
            run(plan, dir, None)?;
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}
