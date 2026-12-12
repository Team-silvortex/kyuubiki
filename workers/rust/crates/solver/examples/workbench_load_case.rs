//! Offline adapter for the Workbench load-case browser regression.
//! Only the job queue is simulated; the solver receives the submitted FEM payload.
use kyuubiki_solver::{solve_frame_2d, solve_truss_2d, solve_truss_3d};
use std::io;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let input = io::stdin().lock();
    let output = io::stdout().lock();
    match std::env::args().nth(1).as_deref() {
        Some("truss_2d") => {
            serde_json::to_writer(output, &solve_truss_2d(&serde_json::from_reader(input)?)?)?
        }
        Some("truss_3d") => {
            serde_json::to_writer(output, &solve_truss_3d(&serde_json::from_reader(input)?)?)?
        }
        Some("frame_2d") => {
            serde_json::to_writer(output, &solve_frame_2d(&serde_json::from_reader(input)?)?)?
        }
        _ => return Err("expected truss_2d, truss_3d or frame_2d".into()),
    }
    Ok(())
}
