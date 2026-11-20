use super::super::{active_tail_len, eliminate_tail};
use super::{
    DenseLu, RowEquilibration, eliminate_cached_tail, reference_factor, reference_tail, same_bits,
};
use crate::solver_control::{SolverStage, checkpoint};

#[test]
fn pivot_tail_bound_keeps_subnormal_coefficients_and_ignores_both_zero_signs() {
    for (values, expected) in [
        (vec![], 0),
        (vec![0.0, -0.0], 0),
        (vec![1.0, -0.0, 0.0], 1),
        (vec![0.0, f64::from_bits(1), -0.0], 2),
        (vec![0.0, -f64::from_bits(1)], 2),
    ] {
        assert_eq!(active_tail_len(&values), expected);
    }
    let mut row = [0.0, 0.0, -0.0];
    let mut expected = row;
    let pivot = [1.0, f64::from_bits(1), -0.0];
    reference_tail(&mut expected, &pivot, f64::MAX).unwrap();
    eliminate_cached_tail(&mut row, &pivot, f64::MAX, &mut true).unwrap();
    same_bits(&row, &expected);
    assert_ne!(row[1], 0.0);
}

#[test]
fn zero_suffix_matches_fused_bits_for_every_finite_sign_and_range_boundary() {
    let values = [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        -f64::MIN_POSITIVE,
        1.0,
        -1.0,
        f64::MAX,
        -f64::MAX,
    ];
    for factor in [
        0.0,
        -0.0,
        0.25,
        -0.25,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MAX,
        -f64::MAX,
    ] {
        for zero in [0.0, -0.0] {
            for prefix in [0, 1, 4] {
                let mut pivot = vec![zero; values.len()];
                pivot[..prefix].fill(0.5);
                let mut row = values;
                let mut expected = row;
                let mut state = true;
                assert_eq!(
                    eliminate_cached_tail(&mut row, &pivot, factor, &mut state),
                    reference_tail(&mut expected, &pivot, factor)
                );
                same_bits(&row, &expected);
                if row.iter().all(|v| v.is_finite()) {
                    assert_eq!(
                        state,
                        row.iter().any(|v| v.to_bits() == (-0.0_f64).to_bits())
                    );
                }
            }
        }
    }
}

#[test]
fn skipped_zero_suffix_does_not_erase_negative_zero_created_in_active_prefix() {
    let mut row = [0.0, 3.0, 0.0];
    let pivot = [f64::from_bits(1), 0.0, -0.0];
    let mut expected = row;
    reference_tail(&mut expected, &pivot, 0.25).unwrap();
    let mut state = false;
    eliminate_cached_tail(&mut row, &pivot, 0.25, &mut state).unwrap();
    same_bits(&row, &expected);
    assert!(state);
    assert_eq!(row[0].to_bits(), (-0.0_f64).to_bits());
    eliminate_cached_tail(&mut row, &[-1.0, 0.0, 0.0], 0.0, &mut state).unwrap();
    assert!(!state);
    same_bits(&row, &[0.0, 3.0, 0.0]);
}

#[test]
fn pivot_tail_bound_is_recomputed_after_fill_in_and_row_permutations() {
    let input = vec![
        vec![2.0, 1.0, 0.0, 1.0],
        vec![1.0, 3.0, 1.0, -0.0],
        vec![0.0, 1.0, 3.0, 1.0],
        vec![0.0, 0.0, 1.0, 2.0],
    ];
    let reference = reference_factor(input.clone()).unwrap();
    assert_ne!(reference.factors[1][3], 0.0);
    for rotation in 0..input.len() {
        let mut input = input.clone();
        input.rotate_left(rotation);
        let expected = reference_factor(input.clone()).unwrap();
        let actual = DenseLu::factor(input).unwrap();
        assert_eq!(actual.permutation, expected.permutation);
        for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
            same_bits(actual, expected);
        }
        for rhs in [[1.0, 2.0, 3.0, 4.0], [-1.0, -2.0, -3.0, -4.0], [0.0; 4]] {
            same_bits(&actual.solve(&rhs).unwrap(), &expected.solve(&rhs).unwrap());
        }
    }
}

// Frozen row-state kernel from the immediately preceding optimization.
fn previous_tail(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    state: &mut bool,
) -> Result<(), String> {
    if factor == 0.0 && !*state {
        return Ok(());
    }
    *state = false;
    if factor == 0.0 {
        for (index, value) in row.iter_mut().enumerate() {
            if value.to_bits() == (-0.0_f64).to_bits() {
                *value = (-factor).mul_add(pivot[index], *value);
                *state |= value.to_bits() == (-0.0_f64).to_bits();
            }
        }
        return Ok(());
    }
    for (value, pivot_value) in row.iter_mut().zip(pivot) {
        *value = (-factor).mul_add(*pivot_value, *value);
        if !value.is_finite() {
            return Err("linear system elimination diverged".into());
        }
        *state |= value.to_bits() == (-0.0_f64).to_bits();
    }
    Ok(())
}

// Frozen prior row-state factorization, including its initialization and pivot metadata.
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
        for (row, state) in trailing.iter_mut().zip(&mut states[pivot + 1..]) {
            let factor = row[pivot] / value;
            if !factor.is_finite() {
                return Err("linear system elimination diverged".into());
            }
            row[pivot] = factor;
            previous_tail(
                &mut row[pivot + 1..],
                &leading[pivot][pivot + 1..],
                factor,
                state,
            )?;
        }
        checkpoint(SolverStage::DenseFactor, pivot + 1)?;
    }
    Ok(DenseLu {
        factors: matrix,
        permutation,
        equilibration,
    })
}

fn check_factor(actual: &DenseLu, expected: &DenseLu) {
    assert_eq!(actual.permutation, expected.permutation);
    for (actual, expected) in actual.factors.iter().zip(&expected.factors) {
        same_bits(actual, expected);
    }
}

#[test]
fn zero_pivot_tails_preserve_signed_diagonal_factor_bits_and_repeated_solves() {
    for negative_zero in [false, true] {
        let zero = if negative_zero { -0.0 } else { 0.0 };
        let input: Vec<Vec<_>> = (0..32)
            .map(|r| (0..32).map(|c| if r == c { 2.0 } else { zero }).collect())
            .collect();
        let expected = previous_factor(input.clone()).unwrap();
        let actual = DenseLu::factor(input.clone()).unwrap();
        check_factor(&actual, &expected);
        check_factor(&actual, &reference_factor(input).unwrap());
        for rhs in [vec![2.0; 32], vec![-2.0; 32], vec![0.0; 32]] {
            same_bits(&actual.solve(&rhs).unwrap(), &expected.solve(&rhs).unwrap());
        }
    }
}

#[test]
#[ignore = "paired release-only factor span cost; run alone with --ignored --nocapture"]
fn paired_pivot_zero_suffix_factorization_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for (size, kind) in [(512, "banded"), (512, "diagonal"), (256, "dense")] {
        let input = if kind == "diagonal" {
            (0..size)
                .map(|r| (0..size).map(|c| if r == c { 2.0 } else { 0.0 }).collect())
                .collect()
        } else {
            super::matrix(size, kind == "dense")
        };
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
                check_factor(&actual, &expected);
                if pair >= 3 {
                    timings[mode].push(ms);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_pivot_factor size={size} kind={kind} samples=9 previous_ms={:.6} bounded_ms={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}

#[test]
#[ignore = "paired release-only tail kernel cost; run alone with --ignored --nocapture"]
fn paired_pivot_zero_suffix_kernel_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    const WIDTH: usize = 4096;
    const ROWS: usize = 128;
    for (active, signed_zeros) in [(64, false), (64, true), (WIDTH, false)] {
        let mut pivot = vec![0.0; WIDTH];
        pivot[..active].fill(0.25);
        let row: Vec<_> = (0..WIDTH)
            .map(|i| {
                if signed_zeros && i % 17 == 0 {
                    -0.0
                } else {
                    0.5
                }
            })
            .collect();
        let end = active_tail_len(&pivot);
        let mut expected = row.clone();
        let mut expected_state = signed_zeros;
        previous_tail(&mut expected, &pivot, 0.125, &mut expected_state).unwrap();
        let mut timings: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
        for pair in 0..12 {
            for offset in 0..2 {
                let mode = (pair + offset) % 2;
                let mut rows = vec![row.clone(); ROWS];
                let mut states = vec![signed_zeros; ROWS];
                let started = Instant::now();
                for (row, state) in rows.iter_mut().zip(&mut states) {
                    if mode == 0 {
                        previous_tail(black_box(row), black_box(&pivot), black_box(0.125), state)
                    } else {
                        eliminate_tail(
                            black_box(row),
                            black_box(&pivot),
                            black_box(0.125),
                            state,
                            black_box(end),
                        )
                    }
                    .unwrap();
                }
                let us = started.elapsed().as_secs_f64() * 1_000_000.0 / ROWS as f64;
                for (row, state) in rows.iter().zip(states) {
                    same_bits(row, &expected);
                    assert_eq!(state, expected_state);
                }
                if pair >= 3 {
                    timings[mode].push(us);
                }
            }
        }
        for samples in &mut timings {
            samples.sort_by(f64::total_cmp);
        }
        eprintln!(
            "dense_pivot_span width={WIDTH} active={active} signed_zeros={signed_zeros} samples=9 rows={ROWS} previous_us={:.6} bounded_us={:.6}",
            timings[0][4], timings[1][4]
        );
    }
}
