use super::*;
use crate::solver_control::{SolverControl, with_solver_observer};
use std::cell::{Cell, RefCell};
use std::rc::Rc;

// Frozen ordinary row loop; the exceptional-range implementation is unchanged.
fn reference<I>(rhs: f64, operands: I, pivot: f64, stage: SolverStage) -> Result<f64, String>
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
        let product = coefficient * value;
        needs_range |= coefficient != 0.0 && value != 0.0 && !product.is_normal();
        sum += product;
        needs_range |= !sum.is_finite() || sum.is_subnormal();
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

fn compare(rhs: f64, pairs: &[(f64, f64)], pivot: f64) {
    let stage = SolverStage::DenseSubstitutionRange;
    let mut traces = Vec::new();
    let mut results = Vec::new();
    for current in [false, true] {
        let trace = Rc::new(RefCell::new(Vec::new()));
        let observed = trace.clone();
        let result = with_solver_observer(
            &SolverControl::default(),
            move |point| {
                observed
                    .borrow_mut()
                    .push((point.stage, point.completed_steps));
            },
            || {
                if current {
                    solve_row(rhs, pairs.iter().copied(), pivot, stage)
                } else {
                    reference(rhs, pairs.iter().copied(), pivot, stage)
                }
            },
        );
        results.push(result.map(f64::to_bits));
        traces.push(trace.borrow().clone());
    }
    assert_eq!(
        results[0], results[1],
        "rhs={rhs:?} pivot={pivot:?} pairs={pairs:?}"
    );
    assert_eq!(traces[0], traces[1]);
}

#[test]
fn zero_substitution_preserves_zero_signs_and_range_recovery_traces() {
    let values = [
        0.0,
        -0.0,
        1.0,
        -1.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::MAX,
        -f64::MAX,
    ];
    for zero in [0.0, -0.0] {
        for value in values {
            for rhs in [0.0, -0.0, 1.0, -1.0] {
                for pivot in [1.0, -1.0, 0.5, 2.0] {
                    for pairs in [
                        vec![(zero, value)],
                        vec![(value, zero)],
                        vec![(1.0, 1.0), (zero, value), (1.0, -1.0), (value, zero)],
                        vec![(0.5, f64::from_bits(1)), (zero, value)],
                        vec![(f64::MAX, 2.0), (zero, value), (-f64::MAX, 2.0)],
                    ] {
                        compare(rhs, &pairs, pivot);
                    }
                }
            }
        }
    }
}

#[test]
fn zero_substitution_preserves_invalid_operand_and_rhs_error_precedence() {
    for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        for pairs in [
            vec![(0.0, bad)],
            vec![(bad, -0.0)],
            vec![(f64::MAX, 2.0), (0.0, bad)],
        ] {
            for (rhs, pivot) in [(1.0, 1.0), (bad, 1.0), (1.0, bad), (1.0, -0.0)] {
                compare(rhs, &pairs, pivot);
            }
        }
    }
}

#[test]
fn zero_substitution_matches_reference_over_finite_bit_patterns() {
    let mut seed = 0x4821_bee7_d71f_c309_u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        let bits = if seed & (0x7ff_u64 << 52) == 0x7ff_u64 << 52 {
            seed ^ (1 << 52)
        } else {
            seed
        };
        f64::from_bits(bits)
    };
    for size in [0, 1, 2, 7, 31, 1023, 1024, 1025, 2049] {
        for _ in 0..8 {
            let pairs: Vec<_> = (0..size)
                .map(|index| {
                    let left = if index % 3 == 0 { -0.0 } else { next() };
                    let right = if index % 5 == 0 { 0.0 } else { next() };
                    (left, right)
                })
                .collect();
            compare(next(), &pairs, next());
        }
    }
}

#[test]
fn zero_substitution_keeps_ordinary_rounding_and_cancellation_bits() {
    for size in [0, 1, 2, 7, 31, 1023, 1024, 1025, 2049] {
        for stride in [1, 2, 8, 64] {
            let pairs: Vec<_> = (0..size)
                .map(|index| {
                    let coefficient = if index % stride == 0 {
                        (index as f64 + 0.1).sin()
                    } else if index % 2 == 0 {
                        0.0
                    } else {
                        -0.0
                    };
                    let value = match index % 7 {
                        0 => 0.0,
                        1 => -0.0,
                        _ => (index as f64 - 0.3).cos(),
                    };
                    (coefficient, value)
                })
                .collect();
            for rhs in [0.0, -0.0, 0.3, -17.2] {
                for pivot in [1.0, -1.7, 1e-100, 1e100] {
                    compare(rhs, &pairs, pivot);
                }
            }
        }
    }
}

#[test]
fn zero_substitution_keeps_cancellation_at_original_zero_operand_indices() {
    for size in [1023, 1024, 1025, 2048, 2049] {
        for cancel_index in [0, 1022, 1023, 1024] {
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
                    (if index == 0 { 1.0 } else { 0.0 }, 1.0)
                });
                let result = crate::solver_control::with_solver_control(&control, || {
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
                "size={size} cancel_index={cancel_index}"
            );
        }
    }
}

#[test]
#[ignore = "paired release substitution control; run alone with --ignored --nocapture"]
fn paired_zero_substitution_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for size in [128, 512, 968] {
        for stride in [1, 8, 64] {
            let pairs: Vec<_> = (0..size)
                .map(|index| (if index % stride == 0 { 0.125 } else { 0.0 }, 0.75))
                .collect();
            let mut samples: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
            for pair in 0..34 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let started = Instant::now();
                    let mut result = 0.0;
                    for _ in 0..128 {
                        let operands = black_box(&pairs).iter().copied();
                        result = if mode == 0 {
                            reference(1.0, operands, 1.0, SolverStage::DenseSubstitutionRange)
                        } else {
                            solve_row(1.0, operands, 1.0, SolverStage::DenseSubstitutionRange)
                        }
                        .unwrap();
                        black_box(result);
                    }
                    let ms = started.elapsed().as_secs_f64() * 1000.0 / 128.0;
                    assert_eq!(
                        result.to_bits(),
                        reference(
                            1.0,
                            pairs.iter().copied(),
                            1.0,
                            SolverStage::DenseSubstitutionRange
                        )
                        .unwrap()
                        .to_bits()
                    );
                    if pair >= 3 {
                        samples[mode].push(ms);
                    }
                }
            }
            for sample in &mut samples {
                sample.sort_by(f64::total_cmp);
            }
            println!(
                "zero_substitution size={size} stride={stride} samples=31 previous_ms={:.9} current_ms={:.9}",
                samples[0][15], samples[1][15]
            );
        }
    }
}
