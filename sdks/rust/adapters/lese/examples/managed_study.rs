//! Same job, explicit Lese controller. Only the three study operations are granted.
#[path = "../../../examples/controlled_study/trial.rs"]
mod trial;
use kyuubiki_headless_sdk::StudyStage::{ReadResult, Submit, Wait};

fn main() -> Result<(), &'static str> {
    trial::main_with("lese", |study| {
        let visit = kyuubiki_lese_study::run(
            study,
            include_str!("study.lese"),
            &[Submit, Wait, ReadResult],
            3,
        )
        .map_err(|_| "Lese did not finish the requested visit")?;
        Ok(visit.performed)
    })
}
