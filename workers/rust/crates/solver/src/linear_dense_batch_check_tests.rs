use super::{eliminate_batched, eliminate_scalar};

// Freeze the previous four-lane classification, including ordered failure replay.
#[inline(always)]
fn previous(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
) -> Result<(), String> {
    let mut rows = row.chunks_exact_mut(4);
    let mut pivots = pivot.chunks_exact(4);
    for (row, pivot) in rows.by_ref().zip(pivots.by_ref()) {
        let updated = [
            (-factor).mul_add(pivot[0], row[0]),
            (-factor).mul_add(pivot[1], row[1]),
            (-factor).mul_add(pivot[2], row[2]),
            (-factor).mul_add(pivot[3], row[3]),
        ];
        if updated.iter().all(|value| value.is_finite()) {
            row.copy_from_slice(&updated);
            *negative_zero |= updated
                .iter()
                .any(|value| value.to_bits() == (-0.0_f64).to_bits());
        } else {
            eliminate_scalar(row, pivot, factor, negative_zero)?;
        }
    }
    eliminate_scalar(
        rows.into_remainder(),
        pivots.remainder(),
        factor,
        negative_zero,
    )
}

#[inline(always)]
fn implementation<const CURRENT: bool>(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    state: &mut bool,
) -> Result<(), String> {
    if CURRENT {
        eliminate_batched(row, pivot, factor, state)
    } else {
        previous(row, pivot, factor, state)
    }
}

fn update<const CURRENT: bool>(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    state: &mut bool,
) -> Result<(), String> {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "fma")]
        unsafe fn hardware<const CURRENT: bool>(
            row: &mut [f64],
            pivot: &[f64],
            factor: f64,
            state: &mut bool,
        ) -> Result<(), String> {
            implementation::<CURRENT>(row, pivot, factor, state)
        }
        if std::is_x86_feature_detected!("fma") {
            // SAFETY: both controls enter the same runtime-checked FMA context.
            return unsafe { hardware::<CURRENT>(row, pivot, factor, state) };
        }
    }
    implementation::<CURRENT>(row, pivot, factor, state)
}

fn compare(row: &[f64], pivot: &[f64], factor: f64) {
    for initial in [false, true] {
        let mut actual = row.to_vec();
        let mut expected = actual.clone();
        let mut state = initial;
        let mut expected_state = initial;
        assert_eq!(
            update::<true>(&mut actual, pivot, factor, &mut state),
            update::<false>(&mut expected, pivot, factor, &mut expected_state),
        );
        assert_eq!(state, expected_state);
        for (index, (actual, expected)) in actual.iter().zip(&expected).enumerate() {
            assert_eq!(actual.to_bits(), expected.to_bits(), "entry {index}");
        }
    }
}

#[test]
fn batch_classification_keeps_finite_bits_and_negative_zero_in_every_lane() {
    let values = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        1.0,
        -1.0,
        f64::MAX,
        -f64::MAX,
    ];
    for size in [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 65, 1025] {
        for shift in 0..values.len() {
            let row: Vec<_> = (0..size)
                .map(|i| values[(i + shift) % values.len()])
                .collect();
            let pivot: Vec<_> = (0..size).map(|i| values[i % values.len()]).collect();
            for factor in values {
                compare(&row, &pivot, factor);
            }
        }
    }
    for lane in 0..8 {
        let mut row = [0.0; 8];
        row[lane] = -0.0;
        compare(&row, &[1.0; 8], 0.0);
        compare(&row, &[-1.0; 8], 0.0);
        let mut pivot = [0.0; 8];
        pivot[lane] = f64::from_bits(1);
        compare(&[0.0; 8], &pivot, 0.25);
    }
}

#[test]
fn batch_classification_keeps_first_overflow_partial_writes_and_state() {
    for size in [4, 5, 8, 9, 17, 65] {
        for failure in 0..size {
            let mut row = vec![-0.0; size];
            let mut pivot = vec![1.0; size];
            row[failure] = f64::MAX;
            pivot[failure] = -f64::MAX;
            compare(&row, &pivot, 2.0);
            let mut actual = row.clone();
            let mut state = false;
            assert!(update::<true>(&mut actual, &pivot, 2.0, &mut state).is_err());
            assert_eq!(actual[failure], f64::INFINITY);
            assert!(!state);
            for value in &actual[..failure] {
                assert_eq!(*value, -2.0);
            }
            for value in &actual[failure + 1..] {
                assert_eq!(value.to_bits(), (-0.0_f64).to_bits());
            }
        }
    }
}

#[test]
fn batch_classification_matches_reference_for_random_finite_patterns() {
    let mut seed = 0x67a2_29be_05f3_192d_u64;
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
    for size in [4, 5, 7, 8, 9, 17, 65, 512] {
        for _ in 0..32 {
            let row: Vec<_> = (0..size).map(|_| next()).collect();
            let pivot: Vec<_> = (0..size).map(|_| next()).collect();
            compare(&row, &pivot, next());
        }
    }
}

#[test]
#[ignore = "paired release classification control; run alone with --ignored --nocapture"]
fn paired_batch_classification_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for size in [
        1, 3, 4, 5, 6, 7, 8, 9, 12, 13, 15, 16, 17, 128, 129, 130, 131, 132, 133, 134, 135, 512,
        516, 519, 968,
    ] {
        for stride in [1, 8] {
            let row = vec![1.25; size];
            let pivot: Vec<_> = (0..size)
                .map(|i| if i % stride == 0 { 0.125 } else { 0.0 })
                .collect();
            let mut samples: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
            for pair in 0..34 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let mut rows = vec![row.clone(); 128];
                    let mut states = [false; 128];
                    let started = Instant::now();
                    for (row, state) in rows.iter_mut().zip(&mut states) {
                        if mode == 0 {
                            update::<false>(black_box(row), black_box(&pivot), 0.5, state)
                        } else {
                            update::<true>(black_box(row), black_box(&pivot), 0.5, state)
                        }
                        .unwrap();
                    }
                    let ms = started.elapsed().as_secs_f64() * 1000.0 / 128.0;
                    let mut expected = row.clone();
                    let mut expected_state = false;
                    update::<false>(&mut expected, &pivot, 0.5, &mut expected_state).unwrap();
                    for (row, state) in rows.iter().zip(states) {
                        assert_eq!(state, expected_state);
                        for (actual, expected) in row.iter().zip(&expected) {
                            assert_eq!(actual.to_bits(), expected.to_bits());
                        }
                    }
                    if pair >= 3 {
                        samples[mode].push(ms);
                    }
                }
            }
            for sample in &mut samples {
                sample.sort_by(f64::total_cmp);
            }
            println!(
                "batch_classification size={size} stride={stride} samples=31 previous_ms={:.9} current_ms={:.9}",
                samples[0][15], samples[1][15]
            );
        }
    }
}
