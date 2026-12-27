//! Optional controller for a host-prepared study. The application owns the
//! model, target and lifetime; only the three named SDK transitions are bound.
use kyuubiki_headless_sdk::{ControlledStudy, SdkError, StudyStage};
use leselang_vm::embedding::{Fuel, HostBuilder, HostFailure, Poll, ScalarType, ScalarValue};
use std::cell::{Cell, RefCell};

const OPERATIONS: [(&str, StudyStage); 3] = [
    ("study.submit", StudyStage::Submit),
    ("study.wait", StudyStage::Wait),
    ("study.read_result", StudyStage::ReadResult),
];

#[derive(Debug)]
pub enum VisitError {
    Grant,
    Program,
    Budget,
    Order,
    Host(SdkError),
    Interrupted,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Visit {
    pub performed: Vec<StudyStage>,
    pub stage: StudyStage,
}

/// Execute a bounded script. Completion is the host's checkpoint, never a
/// boolean reported by the program. Use the same handle if control changes.
pub fn run(
    study: &mut ControlledStudy<'_>,
    source: &str,
    allowed: &[StudyStage],
    max_steps: usize,
) -> Result<Visit, VisitError> {
    let grants = OPERATIONS
        .iter()
        .filter_map(|&(name, stage)| allowed.contains(&stage).then_some(name))
        .collect::<Vec<_>>();
    if max_steps == 0
        || max_steps > grants.len()
        || grants.len() != allowed.len()
        || matches!(
            study.checkpoint().stage,
            StudyStage::Finished | StudyStage::Reconcile
        )
    {
        return Err(VisitError::Grant);
    }
    if source.len() > 16 * 1024 {
        return Err(VisitError::Program);
    }
    let active = RefCell::new(study);
    let performed = RefCell::new(Vec::new());
    let failure = Cell::new(None);
    let mut builder = HostBuilder::new();
    for (operation, step) in OPERATIONS {
        let (active, performed, failure) = (&active, &performed, &failure);
        builder
            .register(
                operation,
                vec![],
                ScalarType::Boolean,
                operation,
                move |_, fuel| {
                    fuel.charge(1).map_err(|_| HostFailure::Cancelled)?;
                    let mut study = active.borrow_mut();
                    if performed.borrow().len() >= max_steps {
                        failure.set(Some(VisitError::Budget));
                        return Err(HostFailure::Cancelled);
                    }
                    if study.checkpoint().stage != step {
                        failure.set(Some(VisitError::Order));
                        return Err(HostFailure::Cancelled);
                    }
                    if let Err(error) = study.advance(step) {
                        failure.set(Some(VisitError::Host(error)));
                        return Err(if study.checkpoint().stage == StudyStage::Reconcile {
                            HostFailure::Uncertain("reconcile submission".into())
                        } else {
                            HostFailure::Failed("study step failed".into())
                        });
                    }
                    performed.borrow_mut().push(step);
                    // A failed/cancelled job ends the observation, not an invitation to fetch or retry.
                    Ok(ScalarValue::Boolean(
                        step != StudyStage::Wait
                            || study.checkpoint().stage == StudyStage::ReadResult,
                    ))
                },
            )
            .map_err(|_| VisitError::Grant)?;
    }
    let host = builder.build();
    let program = host
        .compile(source, &grants)
        .map_err(|_| VisitError::Program)?;
    let mut session = host
        .start(&program, &grants, Fuel::new(10_000))
        .map_err(|_| VisitError::Program)?;
    loop {
        match session.poll().map_err(|_| VisitError::Interrupted)? {
            Poll::Request(request) => {
                let approved = session.authorize(request).map_err(|_| VisitError::Grant)?;
                let dispatched = session.dispatch(approved);
                if let Some(error) = failure.take() {
                    return Err(error);
                }
                let receipt = dispatched.map_err(|_| VisitError::Interrupted)?;
                session
                    .accept(receipt)
                    .map_err(|_| VisitError::Interrupted)?;
            }
            Poll::Value(_) => {
                let stage = active.borrow().checkpoint().stage;
                let performed = performed.take();
                if performed.is_empty() {
                    return Err(VisitError::Program);
                }
                return Ok(Visit { performed, stage });
            }
            Poll::Awaiting | Poll::Terminal(_) => return Err(VisitError::Interrupted),
        }
    }
}
