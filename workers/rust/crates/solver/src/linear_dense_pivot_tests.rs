use super::{DenseLu, RowEquilibration, active_tail_len, eliminate_tail, select_pivot};
use crate::solver_control::{SolverStage, checkpoint};

fn same_bits(actual: &[f64], expected: &[f64]) {
    assert_eq!(actual.len(), expected.len());
    for (actual, expected) in actual.iter().zip(expected) {
        assert_eq!(actual.to_bits(), expected.to_bits());
    }
}

#[test]
fn pivot_scores_preserve_last_ties_subnormals_and_overflow_ordering() {
    for (values, scales) in [
        ([1.0, -2.0, 3.0, -4.0], [2.0, 4.0, 6.0, 8.0]),
        ([0.0, -0.0, 0.0, -0.0], [1.0; 4]),
        ([f64::MAX; 4], [f64::from_bits(1); 4]),
        ([f64::from_bits(1), 0.0, f64::MIN_POSITIVE, -1.0], [1.0; 4]),
    ] {
        let matrix: Vec<_> = values.iter().map(|value| vec![*value; 4]).collect();
        for pivot in 0..4 {
            let expected = (pivot..4)
                .max_by(|&left, &right| {
                    (matrix[left][pivot].abs() / scales[left])
                        .total_cmp(&(matrix[right][pivot].abs() / scales[right]))
                })
                .unwrap();
            assert_eq!(select_pivot(&matrix, &scales, pivot), expected);
        }
    }
    let mut seed = 0xd67a_6e23_ea93_7201_u64;
    for _ in 0..128 {
        let mut next = || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            f64::from_bits(seed & 0x7fef_ffff_ffff_ffff)
        };
        let matrix: Vec<_> = (0..16)
            .map(|_| (0..16).map(|_| next()).collect::<Vec<_>>())
            .collect();
        let scales: Vec<_> = (0..16).map(|_| next().max(f64::from_bits(1))).collect();
        for pivot in 0..16 {
            let expected = (pivot..16)
                .max_by(|&left, &right| {
                    (matrix[left][pivot].abs() / scales[left])
                        .total_cmp(&(matrix[right][pivot].abs() / scales[right]))
                })
                .unwrap();
            assert_eq!(select_pivot(&matrix, &scales, pivot), expected);
        }
    }
}

#[test]
fn scored_pivots_keep_negative_pivots_permutations_and_solve_bits() {
    for (signed_zero, corner) in [
        (false, 0.25),
        (true, 0.25),
        (false, f64::from_bits(1)),
        (true, f64::from_bits(1)),
    ] {
        let zero = if signed_zero { -0.0 } else { 0.0 };
        let mut matrix = vec![vec![zero; 96]; 96];
        for (index, row) in matrix.iter_mut().enumerate() {
            let sign = if index % 2 == 0 { -1.0 } else { 1.0 };
            row[index] = 8.0 * sign;
            for column in [index.wrapping_sub(32), index + 32] {
                if column < 96 {
                    row[column] = -0.5 * sign;
                }
            }
        }
        matrix[0][95] = corner;
        for rotate in [0, 1, 47] {
            let mut matrix = matrix.clone();
            matrix.rotate_left(rotate);
            let expected = super::elimination_tests::reference_factor(matrix.clone()).unwrap();
            let actual = DenseLu::factor(matrix).unwrap();
            assert_eq!(actual.permutation, expected.permutation);
            for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                same_bits(actual, expected);
            }
            for rhs in [vec![1.0; 96], vec![-1.0; 96], vec![0.0; 96]] {
                let actual = actual.solve(&rhs);
                let expected = expected.solve(&rhs);
                if corner == 0.25 {
                    assert!(expected.is_ok());
                }
                match (actual, expected) {
                    (Ok(actual), Ok(expected)) => same_bits(&actual, &expected),
                    (Err(actual), Err(expected)) => assert_eq!(actual, expected),
                    (actual, expected) => panic!("solve parity: {actual:?} != {expected:?}"),
                }
            }
        }
    }
}

// Frozen preceding lazy-tail factorization, including its zero-multiplier early exit.
fn previous_factor(mut matrix: Vec<Vec<f64>>) -> Result<DenseLu, String> {
    checkpoint(SolverStage::DenseFactor, 0)?;
    let size = matrix.len();
    if matrix.iter().any(|row| row.len() != size) {
        return Err("dense factor matrix must be square".into());
    }
    if matrix.iter().flatten().any(|value| !value.is_finite()) {
        return Err("linear system matrix contains non-finite value".into());
    }
    let mut scales: Vec<_> = matrix
        .iter()
        .map(|row| row.iter().map(|v| v.abs()).fold(0.0, f64::max))
        .collect();
    if scales.contains(&0.0) {
        return Err("system is singular".into());
    }
    let equilibration = RowEquilibration::prepare(&mut matrix, &mut scales)?;
    let mut states: Vec<_> = matrix
        .iter()
        .map(|row| row.iter().any(|v| v.to_bits() == (-0.0_f64).to_bits()))
        .collect();
    let floor = 32.0 * f64::EPSILON * size.max(1) as f64;
    let mut permutation: Vec<_> = (0..size).collect();
    for pivot in 0..size {
        let max_row = (pivot..size)
            .max_by(|&left, &right| {
                (matrix[left][pivot].abs() / scales[left])
                    .total_cmp(&(matrix[right][pivot].abs() / scales[right]))
            })
            .unwrap();
        matrix.swap(pivot, max_row);
        scales.swap(pivot, max_row);
        states.swap(pivot, max_row);
        permutation.swap(pivot, max_row);
        let value = matrix[pivot][pivot];
        if value.abs() / scales[pivot] <= floor {
            return Err("system is singular".into());
        }
        let (leading, trailing) = matrix.split_at_mut(pivot + 1);
        let pivot_tail = &leading[pivot][pivot + 1..];
        let mut active_end = None;
        for (row, state) in trailing.iter_mut().zip(&mut states[pivot + 1..]) {
            let factor = row[pivot] / value;
            if !factor.is_finite() {
                return Err("linear system elimination diverged".into());
            }
            row[pivot] = factor;
            if factor == 0.0 && !*state {
                continue;
            }
            let end = if factor == 0.0 {
                pivot_tail.len()
            } else {
                *active_end.get_or_insert_with(|| active_tail_len(pivot_tail))
            };
            eliminate_tail(&mut row[pivot + 1..], pivot_tail, factor, state, end)?;
        }
        checkpoint(SolverStage::DenseFactor, pivot + 1)?;
    }
    Ok(DenseLu {
        factors: matrix,
        permutation,
        equilibration,
    })
}

#[test]
#[ignore = "paired release-only pivot scoring cost; run alone with --ignored --nocapture"]
fn paired_pivot_score_factorization_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for (size, kind) in [
        (512_usize, "gapped"),
        (512, "banded"),
        (512, "diagonal"),
        (256, "dense"),
    ] {
        let input: Vec<Vec<_>> = (0..size)
            .map(|row| {
                (0..size)
                    .map(|column| {
                        if row == column {
                            size as f64 + 4.0
                        } else if kind == "dense"
                            || (kind == "banded" && row.abs_diff(column) <= 3)
                            || (kind == "gapped" && row.abs_diff(column) == 64)
                        {
                            -0.25
                        } else {
                            0.0
                        }
                    })
                    .collect()
            })
            .collect();
        let expected = previous_factor(input.clone()).unwrap();
        let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
        for pair in 0..12 {
            for offset in 0..2 {
                let mode = (pair + offset) % 2;
                let owned = input.clone();
                let started = Instant::now();
                let actual = if mode == 0 {
                    previous_factor(black_box(owned))
                } else {
                    DenseLu::factor(black_box(owned))
                }
                .unwrap();
                let ms = started.elapsed().as_secs_f64() * 1000.0;
                assert_eq!(actual.permutation, expected.permutation);
                for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
                    same_bits(actual, expected);
                }
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_pivot_score size={size} kind={kind} samples=9 previous_ms={:.6} current_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}
