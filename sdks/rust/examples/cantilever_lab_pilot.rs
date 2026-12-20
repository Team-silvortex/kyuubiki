//! Week-one nominal predictions using the same SDK study as Workbench.
use cantilever::sweep::{
    ManualSetup, ResourceRequest, SensorQuote, SequenceCheckpoint, SequenceWriter, SupplementStress,
};
use kyuubiki_headless_sdk::cantilever::{self, ResultOf};
use std::{
    env,
    io::{self, BufRead, Write},
    path::Path,
};

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct NewLog {
    input: ResourceRequest,
    sensor_nm: u32,
    manual: Option<ManualSetup>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct StressRequest {
    upgrade: Option<SensorQuote>,
    stress: SupplementStress,
}

fn main() -> ResultOf<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [flag, dir] if flag=="--sequence-new" => {
            let p:NewLog=serde_json::from_reader(io::stdin().lock())?;
            let log=SequenceCheckpoint::create(Path::new(dir),p.input,p.sensor_nm,p.manual)?;
            println!("{}",serde_json::to_string(&log)?);
            Ok(())
        }
        [flag,dir] if flag=="--sequence-resume" => {
            let log=SequenceCheckpoint::reopen(Path::new(dir))?;
            println!("{}",serde_json::to_string(&log)?);
            Ok(())
        }
        [flag,dir,revision] if flag=="--sequence-robust-supplement" => {
            let p:StressRequest=serde_json::from_reader(io::stdin().lock())?;
            let out=SequenceWriter::new(Path::new(dir)).plan_robust_supplement(revision,p.upgrade,p.stress)?;
            println!("{}",serde_json::to_string(&out)?);
            Ok(())
        }
        [flag,dir,revision] if flag=="--sequence-supplement" => {
            let upgrade=serde_json::from_reader(io::stdin().lock())?;
            let out=SequenceWriter::new(Path::new(dir)).plan_supplement(revision,upgrade)?;
            println!("{}",serde_json::to_string(&out)?);
            Ok(())
        }
        [flag,dir] if flag=="--sequence-append" => {
            let mut writer=SequenceWriter::new(Path::new(dir));
            // Each reply acknowledges one published reading, not just a calculation.
            for line in io::stdin().lock().lines() {
                let entry=serde_json::from_str(&line?)?;
                let log=writer.submit(entry)?;
                println!("{}",serde_json::to_string(&log)?);
                io::stdout().flush()?;
            }
            Ok(())
        }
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
            let (bounds, setup) = if option == "--joint-calibration" {
                bounds.split_at(bounds.iter().position(|v|v == "--setup").unwrap_or(bounds.len()))
            } else { (bounds, &[][..]) };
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
                    let original = JointRequest::read_archive(Path::new(path), request)?;
                    match setup {
                        [] => println!("{}", serde_json::to_string_pretty(&original.estimate()?)?),
                        [_,probe,span,remount,flag,other,margin,costs,mode @ ..] if flag == "--resource-pair" => {
                            let study = cantilever::sweep::ResourceRequest {
                                specimens: [original, JointRequest::read_archive(Path::new(other),request)?],
                                setup: cantilever::sweep::SetupBudget {
                                    probe_mm:probe.parse()?,span_mm:span.parse()?,remount_pct:remount.parse()?,
                                },
                                min_margin_gpa: margin.parse()?,
                                costs: serde_json::from_reader(std::fs::File::open(costs)?)?,
                            };
                            match mode {
                                [] => println!("{}",serde_json::to_string_pretty(&study.estimate()?)?),
                                [flag,sensor,steps @ ..] if flag=="--sequence" && steps.len()<=1 => {
                                    let n=steps.first().map(|v|v.parse()).transpose()?.unwrap_or(usize::MAX);
                                    let report=study.replay_sequence(sensor.parse()?,n)?;
                                    println!("{}",serde_json::to_string_pretty(&report)?);
                                }
                                _ => return Err("expected --sequence <sensor-nm> [acquisitions]".into()),
                            }
                        }
                        [_,probe,span,remount,flag,other,start,margin,weights @ ..] if flag == "--optimize-pair" => {
                            let weights = match weights {
                                [] => [1.;4],
                                [u,x,l,m] => [u.parse()?,x.parse()?,l.parse()?,m.parse()?],
                                _ => return Err("expected four weights: displacement, probe, span, remount".into()),
                            };
                            let result = cantilever::sweep::PrecisionRequest {
                                specimens:[original,JointRequest::reopen(Path::new(other),request)?.input],
                                budget:cantilever::sweep::SetupBudget{
                                    probe_mm:probe.parse()?,span_mm:span.parse()?,remount_pct:remount.parse()?,
                                },
                                start_sensor_nm:start.parse()?,min_margin_gpa:margin.parse()?,weights,
                            }.estimate()?;
                            println!("{}",serde_json::to_string_pretty(&result)?);
                        }
                        [_,probe,span,remount,preview @ ..] => {
                            let mut input = original;
                            match preview {
                                [] => (),
                                [flag,nm] if flag == "--preview-nm" && input.source == cantilever::sweep::ReadingSource::Simulation => {
                                    input.estimate()?;
                                    let value = nm.parse::<u32>()?;
                                    if value == 0 || value >= request.sensor_nm {
                                        return Err("preview requires a smaller positive sensor error".into());
                                    }
                                    input.observation.sensor_nm = value;
                                }
                                _ => return Err("only simulated readings allow --preview-nm <nm>".into()),
                            }
                            let result = input.assess_setup(cantilever::sweep::SetupBudget {
                                probe_mm:probe.parse()?, span_mm:span.parse()?, remount_pct:remount.parse()?,
                            })?;
                            println!("{}",serde_json::to_string_pretty(&result)?);
                        }
                        _ => return Err("expected --setup <probe-mm> <span-mm> <remount-pct>".into()),
                    }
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
                    "{}: tip={:.9} mm, absolute error={:.3e} m, numerical_pass={}, tip_limit_1mm={}",
                    row["case"].as_str().unwrap(),
                    checked["tip_uy_m"].as_f64().unwrap() * 1000.,
                    checked["abs_error_m"].as_f64().unwrap(),
                    checked["passed"],
                    checked["tip_limit_status"].as_str().unwrap_or("unverified")
                );
            },
        ),
        _ => Err("usage: cantilever_lab_pilot <loopback-IP:port> <expected-agent-id> <new-output-dir> | (--sequence-new | --sequence-resume | --sequence-append) <log-dir> | --inspect <run-dir> | --inspect-sweep <sweep-dir> | --sensitivity <sweep-dir> | --margins <sweep-dir> | (--manufacturing | --optimize-manufacturing) <sweep-dir> <step-um> <process-um> <reading-error-um> | --observe <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> [load-pct youngs-pct] | --plan-joint <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> <force-error-n> [load-pct youngs-pct] | (--calibrate | --repeat-calibration | --joint-calibration) <sweep-dir> <step-um> <process-um> <gauge-um> <A|B> <sensor-um> <readings.json> [load-pct youngs-pct] [joint only: --setup <probe-mm> <span-mm> <remount-pct> [--preview-nm <nm> | --optimize-pair <thick.json> <start-nm> <min-margin-gpa> [wu wx wl wm] | --resource-pair <thick.json> <min-margin-gpa> <costs.json> [--sequence <sensor-nm> [acquisitions]]]] | --budget <sweep-dir> <A|B> <thickness-mm> [max-mass-g] | --pareto <sweep-dir> [tip-mm stress-mpa [mass-g]] | --infill <sweep-dir> [tip-mm stress-mpa [mass-g]] [--run <loopback-IP:port> <new-output-dir>] | --export-review <run-dir> <new-file.kyuubiki.json>".into()),
    }
}
