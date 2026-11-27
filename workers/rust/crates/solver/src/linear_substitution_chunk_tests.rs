use super::*;
use crate::solver_control::{SolverControl, with_solver_control, with_solver_observer};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

// Freeze the preceding zero-coefficient shortcut and per-entry polling condition.
pub(crate) fn reference<I>(
    rhs: f64,
    operands: I,
    pivot: f64,
    stage: SolverStage,
) -> Result<f64, String>
where
    I: ExactSizeIterator<Item = (f64, f64)> + Clone,
{
    if !rhs.is_finite() || !pivot.is_finite() || pivot == 0.0 {
        return Err(
            "triangular substitution requires a finite RHS and nonzero finite pivot".into(),
        );
    }
    let mut sum = -0.0_f64;
    let mut needs_range = false;
    for (index, (coefficient, value)) in operands.clone().enumerate() {
        if !coefficient.is_finite() || !value.is_finite() {
            return Err("triangular substitution contains a non-finite operand".into());
        }
        if coefficient == 0.0 {
            if sum == 0.0 {
                sum += coefficient * value;
            }
        } else {
            let product = coefficient * value;
            needs_range |= value != 0.0 && !product.is_normal();
            sum += product;
            needs_range |= !sum.is_finite() || sum.is_subnormal();
        }
        if (index + 1) % 1024 == 0 {
            check_cancellation()?;
        }
    }
    let numerator = rhs - sum;
    let result = numerator / pivot;
    needs_range |= !numerator.is_finite()
        || numerator.is_subnormal()
        || !result.is_finite()
        || (result == 0.0 && numerator != 0.0);
    if !needs_range {
        return Ok(result);
    }
    solve_scaled_rhs_row(split_finite(rhs), operands, pivot, stage)
}

fn compare(rhs: f64, pairs: &[(f64, f64)], pivot: f64, cancel_at: Option<u64>) {
    let stage = SolverStage::DenseSubstitutionRange;
    let mut outcomes = Vec::new();
    for current in [false, true] {
        let control = SolverControl::default();
        let cancel = control.clone();
        let trace = Rc::new(RefCell::new(Vec::new()));
        let observed = trace.clone();
        let result = with_solver_observer(
            &control,
            move |point| {
                observed
                    .borrow_mut()
                    .push((point.stage, point.completed_steps));
                if point.stage == stage && cancel_at == Some(point.completed_steps) {
                    cancel.request_cancel();
                }
            },
            || {
                if current {
                    solve_row(rhs, pairs.iter().copied(), pivot, stage)
                } else {
                    reference(rhs, pairs.iter().copied(), pivot, stage)
                }
            },
        );
        outcomes.push((
            result.map(f64::to_bits),
            trace.borrow().clone(),
            control.was_interrupted(),
        ));
    }
    assert_eq!(
        outcomes[0],
        outcomes[1],
        "size={} rhs={rhs:?} pivot={pivot:?}",
        pairs.len()
    );
}

#[test]
fn chunked_substitution_preserves_bits_at_poll_boundaries_and_remainders() {
    for size in [0, 1, 7, 1023, 1024, 1025, 2047, 2048, 2049, 4096, 4097] {
        for stride in [1, 8, 64] {
            let pairs: Vec<_> = (0..size)
                .map(|index| {
                    let coefficient = if index % stride == 0 {
                        (index as f64 + 0.1).sin()
                    } else if index & 1 == 0 {
                        0.0
                    } else {
                        -0.0
                    };
                    let value = if index % 7 == 0 {
                        -0.0
                    } else {
                        (index as f64 - 0.3).cos()
                    };
                    (coefficient, value)
                })
                .collect();
            for (rhs, pivot) in [(0.0, 1.0), (-0.0, -1.0), (0.3, -1.7)] {
                assert!(
                    reference(
                        rhs,
                        pairs.iter().copied(),
                        pivot,
                        SolverStage::DenseSubstitutionRange
                    )
                    .is_ok()
                );
                compare(rhs, &pairs, pivot, None);
            }
        }
    }
}

#[test]
fn chunked_substitution_keeps_error_precedence_and_cancel_consumption() {
    for size in [1023, 1024, 1025, 2048, 2049, 3073] {
        for cancel_index in [0, 1022, 1023, 1024, 2047, 2048] {
            for invalid_index in [None, Some(1023), Some(1024), Some(2047)] {
                let mut outcomes = Vec::new();
                for current in [false, true] {
                    let control = SolverControl::default();
                    let cancel = control.clone();
                    let visited = Cell::new(0);
                    let operands = (0..size).map(|index| {
                        visited.set(index + 1);
                        if index == cancel_index {
                            cancel.request_cancel();
                        }
                        if invalid_index == Some(index) {
                            (0.0, f64::NAN)
                        } else {
                            (if index == 0 { 1.0 } else { 0.0 }, 1.0)
                        }
                    });
                    let result = with_solver_control(&control, || {
                        if current {
                            solve_row(1.0, operands, 1.0, SolverStage::DenseSubstitutionRange)
                        } else {
                            reference(1.0, operands, 1.0, SolverStage::DenseSubstitutionRange)
                        }
                    });
                    outcomes.push((
                        result.map(f64::to_bits),
                        control.was_interrupted(),
                        visited.get(),
                    ));
                }
                assert_eq!(
                    outcomes[0], outcomes[1],
                    "size={size} cancel={cancel_index} bad={invalid_index:?}"
                );
            }
        }
    }
}

#[test]
fn chunked_substitution_preserves_range_replay_and_invalid_input_boundaries() {
    for size in [1024, 1025, 2048, 2049] {
        for index in [0, 1023, size - 1] {
            for special in [
                (0.5, f64::from_bits(1)),
                (f64::MAX, 2.0),
                (0.0, f64::INFINITY),
                (f64::NAN, 0.0),
            ] {
                let mut pairs = vec![(-0.0, 1.0); size];
                pairs[index] = special;
                for (rhs, pivot) in [(0.0, 1.0), (1.0, 0.0), (f64::NAN, 1.0)] {
                    compare(rhs, &pairs, pivot, None);
                }
                for stop in [0, 1024] {
                    compare(1.0, &pairs, 1.0, Some(stop));
                    compare(1.0, &pairs, 1.0, None);
                }
            }
        }
        if size > 1024 {
            let mut pairs = vec![(0.0, 1.0); size];
            pairs[1023] = (f64::MAX, 2.0);
            pairs[1024] = (-f64::MAX, 2.0);
            assert!(
                reference(
                    1.0,
                    pairs.iter().copied(),
                    1.0,
                    SolverStage::DenseSubstitutionRange
                )
                .is_ok()
            );
            compare(1.0, &pairs, 1.0, None);
        }
    }
}

#[test]
#[ignore = "paired release substitution polling control; run alone with --ignored --nocapture"]
fn paired_chunked_substitution_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for size in [128, 512, 968, 1023, 1024, 1025, 2048, 2049] {
        for stride in [1, 8, 64] {
            let pairs: Vec<_> = (0..size)
                .map(|index| (if index % stride == 0 { 0.125 } else { 0.0 }, 0.75))
                .collect();
            let stage = SolverStage::DenseSubstitutionRange;
            let expected = reference(1.0, pairs.iter().copied(), 1.0, stage).unwrap();
            let control = SolverControl::default();
            for pair in 0..34 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let started = Instant::now();
                    let result = with_solver_control(&control, || {
                        let mut result = 0.0;
                        for _ in 0..128 {
                            let operands = black_box(&pairs).iter().copied();
                            result = if mode == 0 {
                                reference(1.0, operands, 1.0, stage)
                            } else {
                                solve_row(1.0, operands, 1.0, stage)
                            }?;
                            black_box(result);
                        }
                        Ok::<_, String>(result)
                    })
                    .unwrap();
                    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0 / 128.0;
                    assert_eq!(result.to_bits(), expected.to_bits());
                    println!(
                        "SUBSTITUTION_CHUNK_SAMPLE {}",
                        serde_json::json!({
                            "size":size, "stride":stride, "pair":pair, "mode":mode,
                            "warmup":pair < 3, "elapsed_ms":elapsed_ms,
                        })
                    );
                }
            }
        }
    }
}
