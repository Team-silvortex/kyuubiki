//! Week-one nominal predictions using the same SDK study as Workbench.
use kyuubiki_headless_sdk::cantilever::{self, ResultOf};
use std::{env, path::Path};

fn main() -> ResultOf<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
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
        _ => Err("usage: cantilever_lab_pilot <loopback-IP:port> <expected-agent-id> <new-output-dir> | --inspect <run-dir> | --inspect-sweep <sweep-dir> | --sensitivity <sweep-dir> | --export-review <run-dir> <new-file.kyuubiki.json>".into()),
    }
}
