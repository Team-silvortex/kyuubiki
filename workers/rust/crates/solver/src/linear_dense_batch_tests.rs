use super::DenseLu;
use super::dispatch_tests::{compare, matrix};

fn factor<const BATCHED: bool>(matrix: Vec<Vec<f64>>) -> Result<DenseLu, String> {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "fma")]
        unsafe fn hardware<const BATCHED: bool>(matrix: Vec<Vec<f64>>) -> Result<DenseLu, String> {
            DenseLu::factor_impl::<BATCHED>(matrix)
        }
        if std::is_x86_feature_detected!("fma") {
            // SAFETY: both benchmark/reference modes use the same checked FMA feature.
            return unsafe { hardware::<BATCHED>(matrix) };
        }
    }
    DenseLu::factor_impl::<BATCHED>(matrix)
}

fn tail<const BATCHED: bool>(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    state: &mut bool,
    end: usize,
) -> Result<(), String> {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "fma")]
        unsafe fn hardware<const BATCHED: bool>(
            row: &mut [f64],
            pivot: &[f64],
            factor: f64,
            state: &mut bool,
            end: usize,
        ) -> Result<(), String> {
            super::eliminate_tail_with_batch::<BATCHED>(row, pivot, factor, state, end)
        }
        if std::is_x86_feature_detected!("fma") {
            // SAFETY: runtime support was checked before either specialized helper.
            return unsafe { hardware::<BATCHED>(row, pivot, factor, state, end) };
        }
    }
    super::eliminate_tail_with_batch::<BATCHED>(row, pivot, factor, state, end)
}

fn check(input: &[f64], pivot: &[f64], factor: f64, end: usize) {
    for initial in [false, true] {
        if !initial
            && input
                .iter()
                .any(|value| value.to_bits() == (-0.0_f64).to_bits())
        {
            continue;
        }
        let mut actual = input.to_vec();
        let mut expected = actual.clone();
        let mut actual_state = initial;
        let mut expected_state = initial;
        assert_eq!(
            tail::<true>(&mut actual, pivot, factor, &mut actual_state, end),
            tail::<false>(&mut expected, pivot, factor, &mut expected_state, end),
        );
        for (index, (actual, expected)) in actual.iter().zip(&expected).enumerate() {
            assert_eq!(
                actual.to_bits(),
                expected.to_bits(),
                "entry {index}, length {}, end {end}",
                input.len()
            );
        }
        assert_eq!(actual_state, expected_state);
    }
}

#[test]
fn batched_tail_preserves_bits_at_chunk_and_active_tail_boundaries() {
    let boundary = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::MAX,
        -f64::MAX,
    ];
    for size in [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 65] {
        for end in 0..=size {
            let pivot: Vec<_> = (0..size)
                .map(|index| {
                    if index < end {
                        boundary[index % boundary.len()]
                    } else {
                        -0.0
                    }
                })
                .collect();
            for value in boundary {
                for factor in [0.0, -0.0, 0.25, -0.5, 2.0, f64::from_bits(1), f64::MAX] {
                    check(&vec![value; size], &pivot, factor, end);
                }
            }
        }
    }
}

#[test]
fn batched_tail_replays_each_overflow_lane_without_touching_later_entries() {
    for size in 1..=19 {
        for failure in 0..size {
            let mut row = vec![0.0; size];
            let mut pivot = vec![f64::from_bits(1); size];
            row[failure] = f64::MAX;
            pivot[failure] = -f64::MAX;
            row[failure + 1..].fill(-0.0);
            pivot[failure + 1..].fill(1.0);
            check(&row, &pivot, 0.25, size);
            let mut state = true;
            assert_eq!(
                tail::<true>(&mut row, &pivot, 0.25, &mut state, size).unwrap_err(),
                "linear system elimination diverged"
            );
            assert!(row[failure].is_infinite());
            assert_eq!(state, failure > 0);
            for value in &row[..failure] {
                assert_eq!(value.to_bits(), (-0.0_f64).to_bits());
            }
            for value in &row[failure + 1..] {
                assert_eq!(value.to_bits(), (-0.0_f64).to_bits());
            }
        }
    }
}

#[test]
fn batched_tail_keeps_underflow_zero_state_across_chunks_and_skipped_suffix() {
    let mut row = [0.0; 11];
    row[10] = -0.0;
    let mut pivot = [1.0; 11];
    pivot[3] = f64::from_bits(1);
    pivot[7] = f64::from_bits(1);
    pivot[8..].fill(0.0);
    let mut state = true;
    check(&row, &pivot, 0.25, 8);
    tail::<true>(&mut row, &pivot, 0.25, &mut state, 8).unwrap();
    assert!(state);
    assert_eq!(row[3].to_bits(), (-0.0_f64).to_bits());
    assert_eq!(row[7].to_bits(), (-0.0_f64).to_bits());
    check(&row, &[-1.0; 11], 0.0, 11);
    tail::<true>(&mut row, &[-1.0; 11], 0.0, &mut state, 11).unwrap();
    assert!(!state);
}

#[test]
fn batched_factor_matches_scalar_fma_on_scaled_permuted_and_dense_controls() {
    for size in [0, 1, 4, 5, 17, 65] {
        for kind in ["diagonal", "banded", "gapped", "dense"] {
            for exponent in [-960, 0, 960] {
                let mut input = matrix(size, kind);
                for value in input.iter_mut().flatten() {
                    *value *= 2.0_f64.powi(exponent);
                }
                input.reverse();
                compare(
                    factor::<true>(input.clone()),
                    factor::<false>(input.clone()),
                );
                compare(
                    factor::<true>(input.clone()),
                    super::elimination_tests::reference_factor(input),
                );
            }
        }
    }
}

#[test]
#[ignore = "paired release-only batched FMA cost; run alone with --ignored --nocapture"]
fn paired_batched_fma_factorization_cost() {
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
                    factor::<false>(black_box(owned))
                } else {
                    factor::<true>(black_box(owned))
                };
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                compare(actual, factor::<false>(input.clone()));
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_batched_fma size={size} kind={kind} samples=9 scalar_ms={:.6} batched_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}
