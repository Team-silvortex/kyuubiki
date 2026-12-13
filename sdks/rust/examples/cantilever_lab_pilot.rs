//! Week-one nominal predictions using the same SDK study as Workbench.
use kyuubiki_headless_sdk::cantilever::{self, ResultOf};
use std::{env, path::Path};

fn main() -> ResultOf<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [option, dir, args @ ..] if matches!(option.as_str(), "--pareto" | "--infill") => {
            let summary = cantilever::sweep::reopen(Path::new(dir))?;
            let split = args.iter().position(|s| s == "--run").unwrap_or(args.len());
            let (params, run) = args.split_at(split);
            let limits = match params {
                [] => summary.limits(),
                [tip, stress, mass @ ..] if mass.len() <= 1 => cantilever::sweep::ParetoLimits {
                    max_tip_mm: tip.parse()?,
                    max_stress_mpa: stress.parse()?,
                    max_mass_g: mass.first().map(|s| s.parse()).transpose()?,
                },
                _ => return Err("expected a sweep directory and [tip-mm stress-mpa [mass-g]]".into()),
            };
            if option == "--infill" {
                let proposal = summary.suggest_infill(limits)?;
                match run {
                    [] => println!("{}", serde_json::to_string_pretty(&proposal)?),
                    [_, addr, dest] => {
                        let job = cantilever::sweep::SweepJob::Infill(proposal.ok_or("no infill proposed")?);
                        let result = cantilever::sweep::run_job(addr.parse()?, &summary.agent_id,
                            Path::new(dest), &job, || false, |_, _| {})?;
                        println!("{}", serde_json::to_string_pretty(&result.pareto(limits)?)?);
                    }
                    _ => return Err("expected --run <loopback-IP:port> <new-output-dir>".into()),
                }
                return Ok(());
            }
            if !run.is_empty() { return Err("--run requires --infill".into()); }
            println!("{}", serde_json::to_string_pretty(&summary.pareto(limits)?)?);
            Ok(())
        }
        [option, dir, material, thickness, mass @ ..] if option == "--budget" && mass.len() <= 1 => {
            let summary = cantilever::sweep::reopen(Path::new(dir))?;
            let t = thickness.parse::<f64>()?;
            let index = summary.candidates.iter().position(|c| c.material == material && c.thickness_mm == t)
                .ok_or("select a material and nominal thickness from this sweep")?;
            let mut request = summary.budget_request(index)?;
            if let Some(value) = mass.first() {
                request.max_mass_g = Some(value.parse()?);
            }
            println!("{}", serde_json::to_string_pretty(&request.estimate()?)?);
            Ok(())
        }
        [option, dir, step, process, gauge, material, sensor, args @ ..] if matches!(option.as_str(), "--observe" | "--calibrate" | "--repeat-calibration" | "--joint-calibration" | "--plan-joint") => {
            use cantilever::sweep::{CalibrationRequest, Capability, JointRequest, Material, RepeatRequest};
            let (file, bounds) = if option != "--observe" {
                let (path, rest) = args.split_first().ok_or("supply a readings JSON file or force error for --plan-joint")?;
                (Some(path), rest)
            } else { (None, args) };
            let c = Capability::from_um(step.parse()?, process.parse()?, gauge.parse()?)?;
            let m = match material.as_str() {
                "A" => Material::A,
                "B" => Material::B,
                _ => return Err("expected material A or B".into()),
            };
            let optimum = cantilever::sweep::reopen(Path::new(dir))?.optimize_manufacturing(c)?;
            let mut request = optimum.input.observation(m, sensor.parse()?)?;
            match bounds {
                [] => (),
                [load, youngs] => {
                    request.load_pct = load.parse()?;
                    request.youngs_pct = youngs.parse()?;
                }
                _ => return Err("supply both load and modulus bounds or neither".into()),
            }
            if let Some(path) = file {
                if option == "--plan-joint" {
                    let design = cantilever::sweep::ExperimentRequest {
                        observation: request, force_error_n: path.parse()?,
                    }.estimate()?;
                    println!("{}", serde_json::to_string_pretty(&design)?);
                } else if option == "--joint-calibration" {
                    let report = JointRequest::reopen(Path::new(path), request)?;
                    println!("{}", serde_json::to_string_pretty(&report)?);
                } else if option == "--repeat-calibration" {
                    let report = RepeatRequest::reopen(Path::new(path), request)?;
                    println!("{}", serde_json::to_string_pretty(&report)?);
                } else {
                    let reader = std::io::BufReader::new(std::fs::File::open(path)?);
                    let sample = serde_json::from_reader(reader)?;
                    let report = CalibrationRequest { observation: request, sample }.estimate()?;
                    println!("{}", serde_json::to_string_pretty(&report)?);
                }
            } else {
                println!("{}", serde_json::to_string_pretty(&request.estimate()?)?);
            }
            Ok(())
        }
        [option, dir, step, process, error] if matches!(option.as_str(), "--manufacturing" | "--optimize-manufacturing") => {
            let capability = cantilever::sweep::Capability::from_um(step.parse()?, process.parse()?, error.parse()?)?;
            let summary = cantilever::sweep::reopen(Path::new(dir))?;
            let report = if option == "--optimize-manufacturing" {
                serde_json::to_string_pretty(&summary.optimize_manufacturing(capability)?)?
            } else {
                serde_json::to_string_pretty(&summary.manufacturing(capability)?)?
            };
            println!("{report}");
            Ok(())
        }
        [option, dir] if option == "--margins" => {
            let summary = cantilever::sweep::reopen(Path::new(dir))?;
            println!("{}", serde_json::to_string_pretty(&summary.design_margins())?);
            Ok(())
        }
        [option, dir] if matches!(option.as_str(), "--inspect-sweep" | "--sensitivity") => {
            let summary = cantilever::sweep::reopen(Path::new(dir))?;
            let report = if option == "--sensitivity" {
                serde_json::to_string_pretty(&summary.sensitivities())?
            } else {
                serde_json::to_string_pretty(&summary)?
            };
            println!("{report}");
            Ok(())
        }
        [option, dir] if option == "--inspect" => {
            let report = cantilever::inspect(Path::new(dir))?;
            println!("{}", serde_json::to_string_pretty(&report)?);
            if report["status"] != "complete" {
                std::process::exit(2);
            }
            Ok(())
        }
        [option, dir, out] if option == "--export-review" => {
            cantilever::export(Path::new(dir), Path::new(out))
        }
        [endpoint, agent_id, out] => cantilever::run(
            endpoint.parse()?,
            agent_id,
            Path::new(out),
            || false,
            |row| {
                let checked = &row["check"];
                println!(
                    "{}: tip={:.9} mm, absolute error={:.3e} m, pass={}",
                    row["case"].as_str().unwrap(),
                    checked["tip_uy_m"].as_f64().unwrap() * 1000.,
                    checked["abs_error_m"].as_f64().unwrap(),
                    checked["passed"]
                );
            },
        ),
        _ => Err("usage: cantilever_lab_pilot <loopback-IP:port> <expected-agent-id> <new-output-dir> | --inspect <run-dir> | --inspect-sweep <sweep-dir> | --sensitivity <sweep-dir> | --margins <sweep-dir> | (--manufacturing | --optimize-manufacturing) <sweep-dir> <step-um> <process-um> <reading-error-um> | --observe <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> [load-pct youngs-pct] | --plan-joint <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> <force-error-n> [load-pct youngs-pct] | (--calibrate | --repeat-calibration | --joint-calibration) <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> <readings.json> [load-pct youngs-pct] | --budget <sweep-dir> <A|B> <thickness-mm> [max-mass-g] | --pareto <sweep-dir> [tip-mm stress-mpa [mass-g]] | --infill <sweep-dir> [tip-mm stress-mpa [mass-g]] [--run <loopback-IP:port> <new-output-dir>] | --export-review <run-dir> <new-file.kyuubiki.json>".into()),
    }
}
