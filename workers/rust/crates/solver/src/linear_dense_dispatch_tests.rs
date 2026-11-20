use super::DenseLu;
use crate::solver_control::{SolverControl, SolverStage, with_solver_observer};

type Factor = fn(Vec<Vec<f64>>) -> Result<DenseLu, String>;

fn same_bits(actual: &[f64], expected: &[f64]) {
    assert_eq!(actual.len(), expected.len());
    for (index, (actual, expected)) in actual.iter().zip(expected).enumerate() {
        assert_eq!(actual.to_bits(), expected.to_bits(), "entry {index}");
    }
}

pub(super) fn compare(actual: Result<DenseLu, String>, expected: Result<DenseLu, String>) {
    match (actual, expected) {
        (Ok(actual), Ok(expected)) => {
            assert_eq!(actual.permutation, expected.permutation);
            for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                same_bits(actual, expected);
            }
            let size = actual.factors.len();
            for rhs in [vec![1.0; size], vec![-1.0; size], vec![0.0; size]] {
                match (actual.solve(&rhs), expected.solve(&rhs)) {
                    (Ok(actual), Ok(expected)) => same_bits(&actual, &expected),
                    (Err(actual), Err(expected)) => assert_eq!(actual, expected),
                    (actual, expected) => panic!("solve mismatch: {actual:?} != {expected:?}"),
                }
            }
        }
        (Err(actual), Err(expected)) => assert_eq!(actual, expected),
        _ => panic!("factor success/rejection mismatch"),
    }
}

pub(super) fn matrix(size: usize, kind: &str) -> Vec<Vec<f64>> {
    (0..size)
        .map(|row| {
            (0..size)
                .map(|column| {
                    if row == column {
                        size as f64 + 4.0
                    } else if kind == "dense"
                        || (kind == "banded" && row.abs_diff(column) <= 3)
                        || (kind == "gapped" && row.abs_diff(column) == 16)
                    {
                        ((row * 17 + column * 13) % 9) as f64 * 0.125 - 0.5
                    } else if (row + column) & 1 == 0 {
                        0.0
                    } else {
                        -0.0
                    }
                })
                .collect()
        })
        .collect()
}

#[test]
fn dispatched_dense_factor_matches_portable_bits_and_original_reference() {
    for size in [0, 1, 7, 32, 65] {
        for kind in ["diagonal", "banded", "gapped", "dense"] {
            for exponent in [-960, 0, 960] {
                let mut input = matrix(size, kind);
                for value in input.iter_mut().flatten() {
                    *value *= 2.0_f64.powi(exponent);
                }
                input.reverse();
                compare(
                    DenseLu::factor(input.clone()),
                    DenseLu::factor_impl::<false>(input.clone()),
                );
                compare(
                    DenseLu::factor(input.clone()),
                    super::elimination_tests::reference_factor(input),
                );
            }
        }
    }
}

#[test]
fn dispatched_dense_factor_keeps_rejections_and_subnormal_inputs() {
    for input in [
        vec![vec![1.0, 2.0]],
        vec![vec![0.0; 2]; 2],
        vec![vec![1.0; 2]; 2],
        vec![vec![f64::NAN]],
        vec![vec![f64::INFINITY]],
        vec![vec![f64::from_bits(1)]],
        vec![vec![f64::MAX, f64::from_bits(1)], vec![1.0, 1.0]],
        vec![vec![1.0, 0.0], vec![0.25, f64::from_bits(1)]],
        vec![
            vec![1.0, 0.0, 0.0, f64::from_bits(1)],
            vec![0.0, 1.0, 0.0, -1.0],
            vec![0.25, 0.0, 1.0, 0.0],
            vec![0.0, 0.0, 0.0, 1.0],
        ],
    ] {
        compare(
            DenseLu::factor(input.clone()),
            DenseLu::factor_impl::<false>(input.clone()),
        );
        compare(
            DenseLu::factor(input.clone()),
            super::elimination_tests::reference_factor(input),
        );
    }
}

#[test]
fn dispatched_dense_factor_keeps_checkpoint_order_cancellation_and_replay() {
    let implementations: [Factor; 2] = [DenseLu::factor_impl::<false>, DenseLu::factor];
    for exponent in [0, 960] {
        let mut input = matrix(65, "dense");
        for value in input.iter_mut().flatten() {
            *value *= 2.0_f64.powi(exponent);
        }
        for (stage, stop) in [
            (SolverStage::DenseFactor, 0),
            (SolverStage::DenseFactor, 1),
            (SolverStage::DenseFactor, 32),
            (SolverStage::DenseSubstitution, 1),
        ] {
            let mut traces = Vec::new();
            let mut errors = Vec::new();
            for factor in implementations {
                let control = SolverControl::default();
                let cancel = control.clone();
                let trace = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
                let observer_trace = trace.clone();
                let result = with_solver_observer(
                    &control,
                    move |point| {
                        observer_trace
                            .lock()
                            .unwrap()
                            .push((point.stage, point.completed_steps));
                        if point.stage == stage && point.completed_steps == stop {
                            cancel.request_cancel();
                        }
                    },
                    || factor(input.clone())?.solve(&vec![1.0; input.len()]),
                );
                assert!(control.was_interrupted());
                errors.push(result.unwrap_err());
                traces.push(trace.lock().unwrap().clone());
                compare(
                    factor(input.clone()),
                    DenseLu::factor_impl::<false>(input.clone()),
                );
            }
            assert_eq!(errors[0], errors[1]);
            assert_eq!(traces[0], traces[1]);
        }
    }
}

#[cfg(target_arch = "x86_64")]
#[test]
fn hardware_fma_tail_matches_portable_partial_writes_and_signed_zero_state() {
    #[target_feature(enable = "fma")]
    unsafe fn hardware(
        row: &mut [f64],
        pivot: &[f64],
        factor: f64,
        state: &mut bool,
    ) -> Result<(), String> {
        super::eliminate_tail_with_batch::<true>(
            row,
            pivot,
            factor,
            state,
            super::active_tail_len(pivot),
        )
    }
    if !std::is_x86_feature_detected!("fma") {
        eprintln!("FMA unavailable; hardware-only parity test not exercised");
        return;
    }
    let check = |input: &[f64], pivot: &[f64], factor| {
        for state in [false, true] {
            if !state
                && input
                    .iter()
                    .any(|value| value.to_bits() == (-0.0_f64).to_bits())
            {
                continue;
            }
            let mut actual = input.to_vec();
            let mut expected = actual.clone();
            let mut actual_state = state;
            let mut expected_state = state;
            // SAFETY: this test checks runtime FMA support before any hardware call.
            let result = unsafe { hardware(&mut actual, pivot, factor, &mut actual_state) };
            assert_eq!(
                result,
                super::eliminate_tail(
                    &mut expected,
                    pivot,
                    factor,
                    &mut expected_state,
                    super::active_tail_len(pivot),
                )
            );
            same_bits(&actual, &expected);
            assert_eq!(actual_state, expected_state);
        }
    };
    let boundary = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::MAX,
        -f64::MAX,
    ];
    for factor in [0.0, -0.0, 0.25, -0.5, 2.0, f64::from_bits(1), f64::MAX] {
        for value in boundary {
            check(&[value; 7], &boundary, factor);
        }
    }
    let mut seed = 0xc1a3_293b_9412_ac87_u64;
    let mut next = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        f64::from_bits(if seed & (0x7ff_u64 << 52) == 0x7ff_u64 << 52 {
            seed ^ (1 << 52)
        } else {
            seed
        })
    };
    for size in [0, 1, 7, 8, 17, 65, 1024] {
        let pivot: Vec<_> = (0..size).map(|_| next()).collect();
        let values: Vec<_> = (0..size).map(|_| next()).collect();
        for factor in [0.0, -0.0, 0.25, -0.5, 2.0, f64::from_bits(1), f64::MAX] {
            for input in [&values[..], &vec![-0.0; size][..]] {
                check(input, &pivot, factor);
            }
        }
    }
}

#[test]
#[ignore = "paired release-only FMA dispatch cost; run alone with --ignored --nocapture"]
fn paired_runtime_fma_factorization_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    #[cfg(target_arch = "x86_64")]
    eprintln!(
        "runtime_fma_available={}",
        std::is_x86_feature_detected!("fma")
    );
    for (size, kind) in [
        (512, "gapped"),
        (512, "banded"),
        (512, "diagonal"),
        (256, "dense"),
    ] {
        let input = matrix(size, kind);
        let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
        for pair in 0..12 {
            for offset in 0..2 {
                let mode = (pair + offset) % 2;
                let owned = input.clone();
                let started = Instant::now();
                let actual = if mode == 0 {
                    DenseLu::factor_impl::<false>(black_box(owned))
                } else {
                    DenseLu::factor(black_box(owned))
                };
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                compare(actual, DenseLu::factor_impl::<false>(input.clone()));
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_runtime_fma size={size} kind={kind} samples=9 portable_ms={:.6} dispatched_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}
