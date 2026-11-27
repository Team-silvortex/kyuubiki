use super::select_pivot;

// Freeze the preceding single-score iterator reduction, not the older double division.
#[inline]
fn previous(matrix: &[Vec<f64>], scales: &[f64], pivot: usize) -> usize {
    (pivot..matrix.len())
        .map(|row| (row, matrix[row][pivot].abs() / scales[row]))
        .max_by(|(_, left), (_, right)| left.total_cmp(right))
        .expect("pivot range should not be empty")
        .0
}

#[test]
fn direct_pivot_reduction_keeps_suffix_ties_and_excludes_consumed_rows() {
    for size in [1, 2, 3, 7, 8, 9, 15, 16, 17, 31, 32, 33, 65, 129] {
        let scales: Vec<_> = (0..size)
            .map(|row| 2.0_f64.powi((row % 9) as i32 - 4))
            .collect();
        let mut matrix = vec![vec![0.0; size]; size];
        for pivot in 0..size {
            for zero in [false, true] {
                for row in 0..size {
                    let sign = if row & 1 == 0 { 1.0 } else { -1.0 };
                    matrix[row][pivot] = if row < pivot {
                        f64::MAX
                    } else if zero {
                        0.0 * sign
                    } else {
                        scales[row] * sign
                    };
                }
                assert_eq!(select_pivot(&matrix, &scales, pivot), size - 1);
                assert_eq!(
                    select_pivot(&matrix, &scales, pivot),
                    previous(&matrix, &scales, pivot)
                );
            }
        }
    }
}

#[test]
fn direct_pivot_reduction_keeps_zero_and_underflow_ties_after_positive_candidates() {
    for (values, scales, winner) in [
        (
            [f64::from_bits(1), -f64::from_bits(1), 0.0, -0.0],
            [f64::MAX; 4],
            3,
        ),
        ([1.0, 0.0, -0.0, -1.0], [1.0; 4], 3),
        ([f64::MAX, 0.0, -f64::MAX, -0.0], [f64::from_bits(1); 4], 2),
        ([0.0, -0.0, f64::from_bits(1), 0.0], [1.0; 4], 2),
    ] {
        let matrix: Vec<_> = values.iter().map(|value| vec![*value; 4]).collect();
        assert_eq!(select_pivot(&matrix, &scales, 0), winner);
        for pivot in 0..4 {
            assert_eq!(
                select_pivot(&matrix, &scales, pivot),
                previous(&matrix, &scales, pivot)
            );
        }
    }
}

#[test]
fn direct_pivot_reduction_keeps_adjacent_quotients_underflow_and_overflow() {
    let values = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::from_bits(1.0_f64.to_bits() - 1),
        1.0,
        f64::from_bits(1.0_f64.to_bits() + 1),
        -f64::MAX,
        f64::MAX,
    ];
    let scale_values = [
        f64::from_bits(1),
        f64::MIN_POSITIVE,
        2.0_f64.powi(-960),
        1.0,
        f64::from_bits(1.0_f64.to_bits() + 1),
        2.0,
        2.0_f64.powi(960),
        f64::MAX,
    ];
    for size in [1, 3, 4, 7, 8, 9, 17, 65] {
        for offset in 0..values.len() {
            let mut matrix: Vec<Vec<_>> = (0..size)
                .map(|row| {
                    (0..size)
                        .map(|column| values[(row * 7 + column * 3 + offset) % values.len()])
                        .collect()
                })
                .collect();
            let mut scales: Vec<_> = (0..size)
                .map(|row| scale_values[(row + offset) % scale_values.len()])
                .collect();
            for reversed in [false, true] {
                if reversed {
                    matrix.reverse();
                    scales.reverse();
                }
                for pivot in 0..size {
                    assert_eq!(
                        select_pivot(&matrix, &scales, pivot),
                        previous(&matrix, &scales, pivot),
                        "size={size} pivot={pivot} offset={offset} reversed={reversed}"
                    );
                }
            }
        }
    }
}

#[inline(always)]
fn scan<const CURRENT: bool>(matrix: &[Vec<f64>], scales: &[f64], repeats: usize) -> usize {
    let mut checksum = 0_usize;
    for _ in 0..repeats {
        let matrix = std::hint::black_box(matrix);
        let scales = std::hint::black_box(scales);
        for pivot in 0..matrix.len() {
            let winner = if CURRENT {
                select_pivot(matrix, scales, pivot)
            } else {
                previous(matrix, scales, pivot)
            };
            checksum = checksum.wrapping_add(winner);
        }
    }
    checksum
}

fn run<const CURRENT: bool>(matrix: &[Vec<f64>], scales: &[f64], repeats: usize) -> usize {
    #[cfg(target_arch = "x86_64")]
    {
        #[target_feature(enable = "fma")]
        unsafe fn hardware<const CURRENT: bool>(
            matrix: &[Vec<f64>],
            scales: &[f64],
            repeats: usize,
        ) -> usize {
            scan::<CURRENT>(matrix, scales, repeats)
        }
        if std::is_x86_feature_detected!("fma") {
            // SAFETY: match production's runtime-checked compilation context.
            return unsafe { hardware::<CURRENT>(matrix, scales, repeats) };
        }
    }
    scan::<CURRENT>(matrix, scales, repeats)
}

#[test]
#[ignore = "paired release pivot reduction control; run alone with --ignored --nocapture"]
fn paired_direct_pivot_reduction_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for size in [8, 64, 256, 968] {
        for kind in ["diagonal", "banded", "gapped", "dense"] {
            let mut matrix = super::dispatch_tests::matrix(size, kind);
            matrix.rotate_left(size / 3);
            let (scales, _) = super::row_metadata(&matrix).unwrap();
            for pivot in 0..size {
                assert_eq!(
                    select_pivot(&matrix, &scales, pivot),
                    previous(&matrix, &scales, pivot)
                );
            }
            let repeats = if size < 64 { 256 } else { 8 };
            let expected = scan::<false>(&matrix, &scales, repeats);
            for pair in 0..34 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let started = Instant::now();
                    let actual = if mode == 0 {
                        run::<false>(black_box(&matrix), black_box(&scales), repeats)
                    } else {
                        run::<true>(black_box(&matrix), black_box(&scales), repeats)
                    };
                    let ms = started.elapsed().as_secs_f64() * 1000.0;
                    assert_eq!(black_box(actual), expected);
                    println!(
                        "DENSE_PIVOT_SAMPLE {}",
                        serde_json::json!({
                            "size": size, "kind": kind, "repeats": repeats,
                            "pair": pair, "mode": mode, "warmup": pair < 3,
                            "elapsed_ms": ms,
                        })
                    );
                }
            }
        }
    }
}
