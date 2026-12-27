//! Native, in-memory caller control. No scripting runtime required.
#[path = "controlled_study/trial.rs"]
mod trial;
use kyuubiki_headless_sdk::StudyStage;
use std::ops::ControlFlow;

fn main() -> Result<(), &'static str> {
    trial::main_with("callback", |study| {
        let mut steps = Vec::new();
        // Yield once after acceptance. Resuming the handle must not issue a second POST.
        let stage = study
            .drive(|c| {
                if c.stage == StudyStage::Wait {
                    return Ok(ControlFlow::Break(()));
                }
                steps.push(c.stage);
                Ok(ControlFlow::Continue(()))
            })
            .map_err(|_| "submission failed")?;
        if stage != StudyStage::Wait {
            return Err("missing submission receipt");
        }
        let accepted = study
            .checkpoint()
            .job_id
            .ok_or("missing job id")?
            .to_owned();
        study
            .drive(|c| {
                if c.job_id != Some(accepted.as_str()) {
                    return Ok(ControlFlow::Break(()));
                }
                if c.stage != StudyStage::Finished {
                    steps.push(c.stage);
                }
                Ok(ControlFlow::Continue(()))
            })
            .map_err(|_| "observation failed")?;
        Ok(steps)
    })
}
