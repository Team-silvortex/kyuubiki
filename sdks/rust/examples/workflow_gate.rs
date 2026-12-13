//! Run an explicitly supplied migration suite. Exit 0: pass, 2: regression, 1: indeterminate.
use kyuubiki_headless_sdk::{ControlPlaneClient, workflow_regression::RegressionSuite};
use std::{error::Error, io, process::ExitCode};

fn run() -> Result<bool, Box<dyn Error>> {
    let [url, source]: [String; 2] = std::env::args()
        .skip(1)
        .collect::<Vec<_>>()
        .try_into()
        .map_err(|_| "usage: workflow_gate <control-plane-url> <suite.json|->")?;
    let suite: RegressionSuite = if source == "-" {
        serde_json::from_reader(io::stdin().lock())?
    } else {
        serde_json::from_reader(io::BufReader::new(std::fs::File::open(source)?))?
    };
    let report = ControlPlaneClient::new(&url)?.run_workflow_regression(&suite)?;
    serde_json::to_writer(io::stdout().lock(), &report)?;
    println!();
    Ok(report.passed)
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(2),
        Err(e) => {
            eprintln!("workflow gate incomplete: {e}");
            ExitCode::FAILURE
        }
    }
}
