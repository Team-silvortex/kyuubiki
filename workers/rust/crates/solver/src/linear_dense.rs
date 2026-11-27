use crate::solver_control::{SolverStage, checkpoint};

#[path = "linear_dense_equilibration.rs"]
mod equilibration;
use equilibration::RowEquilibration;

#[path = "linear_dense_substitution.rs"]
mod substitution;

#[cfg(test)]
#[path = "linear_dense_range_tests.rs"]
mod range_tests;

#[cfg(test)]
#[path = "linear_dense_substitution_tests.rs"]
mod substitution_tests;

#[cfg(test)]
#[path = "linear_dense_truss_row_probe.rs"]
mod truss_row_probe;

#[cfg(test)]
#[path = "linear_dense_elimination_tests.rs"]
mod elimination_tests;

#[cfg(test)]
#[path = "linear_dense_pivot_tests.rs"]
mod pivot_tests;

#[cfg(test)]
#[path = "linear_dense_pivot_reduction_tests.rs"]
mod pivot_reduction_tests;

#[cfg(test)]
#[path = "linear_dense_dispatch_tests.rs"]
mod dispatch_tests;

#[cfg(test)]
#[path = "linear_dense_batch_tests.rs"]
mod batch_tests;

#[cfg(test)]
#[path = "linear_dense_batch_check_tests.rs"]
mod batch_check_tests;

#[cfg(test)]
#[path = "linear_dense_metadata_tests.rs"]
mod metadata_tests;

pub(crate) fn solve_linear_system(
    matrix: Vec<Vec<f64>>,
    vector: Vec<f64>,
) -> Result<Vec<f64>, String> {
    let size = vector.len();

    if matrix.len() != size || matrix.iter().any(|row| row.len() != size) {
        return Err("matrix dimensions do not match vector".to_string());
    }
    DenseLu::factor(matrix)?.solve(&vector)
}

pub(crate) struct DenseLu {
    factors: Vec<Vec<f64>>,
    permutation: Vec<usize>,
    equilibration: Option<RowEquilibration>,
}

impl DenseLu {
    pub(crate) fn factor(matrix: Vec<Vec<f64>>) -> Result<Self, String> {
        #[cfg(target_arch = "x86_64")]
        if std::is_x86_feature_detected!("fma") {
            // SAFETY: runtime detection verifies FMA/AVX support before this call.
            return unsafe { Self::factor_fma(matrix) };
        }
        Self::factor_impl::<false>(matrix)
    }

    #[cfg(target_arch = "x86_64")]
    #[target_feature(enable = "fma")]
    unsafe fn factor_fma(matrix: Vec<Vec<f64>>) -> Result<Self, String> {
        // Batch only in the checked FMA context; baseline targets keep the scalar kernel.
        Self::factor_impl::<true>(matrix)
    }

    // Share the exact algorithm while compiling the hot loop in each target context.
    #[inline(always)]
    fn factor_impl<const BATCHED: bool>(mut matrix: Vec<Vec<f64>>) -> Result<Self, String> {
        checkpoint(SolverStage::DenseFactor, 0)?;
        let size = matrix.len();
        if matrix.iter().any(|row| row.len() != size) {
            return Err("dense factor matrix must be square".to_string());
        }
        let (mut row_scales, mut negative_zero_rows) = row_metadata(&matrix)?;
        if row_scales.contains(&0.0) {
            return Err("system is singular".to_string());
        }
        let equilibration = RowEquilibration::prepare(&mut matrix, &mut row_scales)?;
        // Exact row scaling preserves zero signs and rejects erasure of nonzero values.
        // Metadata stays conservative for each tail and follows its row through pivots.
        let relative_pivot_floor = 32.0 * f64::EPSILON * size.max(1) as f64;
        let mut permutation = (0..size).collect::<Vec<_>>();

        for pivot in 0..size {
            let max_row = select_pivot(&matrix, &row_scales, pivot);

            matrix.swap(pivot, max_row);
            row_scales.swap(pivot, max_row);
            permutation.swap(pivot, max_row);
            negative_zero_rows.swap(pivot, max_row);

            let pivot_value = matrix[pivot][pivot];
            if pivot_value.abs() / row_scales[pivot] <= relative_pivot_floor {
                return Err("system is singular".to_string());
            }

            let (leading_rows, trailing_rows) = matrix.split_at_mut(pivot + 1);
            let pivot_tail = &leading_rows[pivot][pivot + 1..];
            // Discover after pivoting/fill-in, only if a nonzero multiplier needs it.
            let mut active_end = None;
            for (row, negative_zero) in trailing_rows
                .iter_mut()
                .zip(&mut negative_zero_rows[pivot + 1..])
            {
                let factor = row[pivot] / pivot_value;
                if !factor.is_finite() {
                    return Err("linear system elimination diverged".to_string());
                }
                row[pivot] = factor;
                if factor == 0.0 && !*negative_zero {
                    continue;
                }
                eliminate_tail_with_batch::<BATCHED>(
                    &mut row[pivot + 1..],
                    pivot_tail,
                    factor,
                    negative_zero,
                    if factor == 0.0 {
                        pivot_tail.len()
                    } else {
                        *active_end.get_or_insert_with(|| active_tail_len(pivot_tail))
                    },
                )?;
            }
            checkpoint(SolverStage::DenseFactor, pivot + 1)?;
        }

        Ok(Self {
            factors: matrix,
            permutation,
            equilibration,
        })
    }

    pub(crate) fn solve(&self, vector: &[f64]) -> Result<Vec<f64>, String> {
        checkpoint(SolverStage::DenseSubstitution, 0)?;
        let size = self.factors.len();
        if vector.len() != size {
            return Err("matrix dimensions do not match vector".to_string());
        }
        if vector.iter().any(|value| !value.is_finite()) {
            return Err("linear system vector contains non-finite value".to_string());
        }

        let mut solution = match &self.equilibration {
            Some(equilibration) => equilibration.permute_rhs(vector, &self.permutation)?,
            None => self
                .permutation
                .iter()
                .map(|index| vector[*index])
                .collect(),
        };
        for row in 0..size {
            solution[row] = substitution::solve_row(
                solution[row],
                &self.factors[row][..row],
                &solution[..row],
                1.0,
            )?;
            checkpoint(SolverStage::DenseSubstitution, row + 1)?;
        }

        for row in (0..size).rev() {
            solution[row] = substitution::solve_row(
                solution[row],
                &self.factors[row][row + 1..],
                &solution[row + 1..],
                self.factors[row][row],
            )?;
            checkpoint(SolverStage::DenseSubstitution, size + (size - row))?;
        }

        #[cfg(test)]
        truss_row_probe::capture(self, vector, &solution);
        Ok(solution)
    }
}

#[inline(always)]
fn row_metadata(matrix: &[Vec<f64>]) -> Result<(Vec<f64>, Vec<bool>), String> {
    let mut scales = Vec::with_capacity(matrix.len());
    let mut negative_zero_rows = Vec::with_capacity(matrix.len());
    for row in matrix {
        let mut magnitude = 0_u64;
        let mut negative_zero = false;
        for &value in row {
            let bits = value.to_bits();
            magnitude = magnitude.max(bits & !(1 << 63));
            negative_zero |= bits == (-0.0_f64).to_bits();
        }
        // Absolute binary64 bits are ordered; infinity and all NaNs exceed finite values.
        if magnitude >= f64::INFINITY.to_bits() {
            return Err("linear system matrix contains non-finite value".into());
        }
        scales.push(f64::from_bits(magnitude));
        negative_zero_rows.push(negative_zero);
    }
    Ok((scales, negative_zero_rows))
}

#[inline]
fn active_tail_len(pivot: &[f64]) -> usize {
    pivot
        .iter()
        .rposition(|value| *value != 0.0)
        .map_or(0, |index| index + 1)
}

#[inline(always)]
fn select_pivot(matrix: &[Vec<f64>], scales: &[f64], pivot: usize) -> usize {
    // Keep the exact division and last-equal winner, but score each candidate only once.
    let mut best = pivot;
    let mut score = matrix[pivot][pivot].abs() / scales[pivot];
    for row in pivot + 1..matrix.len() {
        let value = matrix[row][pivot];
        // Validated scales are finite and positive. Zero cannot beat a positive score;
        // retain division/comparison when all scores are zero, including underflow ties.
        if value == 0.0 && score > 0.0 {
            continue;
        }
        let candidate = value.abs() / scales[row];
        if candidate.total_cmp(&score).is_ge() {
            best = row;
            score = candidate;
        }
    }
    best
}

#[inline(always)]
#[cfg(test)]
fn eliminate_tail(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
    active_end: usize,
) -> Result<(), String> {
    eliminate_tail_with_batch::<false>(row, pivot, factor, negative_zero, active_end)
}

#[inline(always)]
fn eliminate_tail_with_batch<const BATCHED: bool>(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
    active_end: usize,
) -> Result<(), String> {
    debug_assert_eq!(row.len(), pivot.len());
    debug_assert!(active_end <= row.len());
    // Inputs are finite: factor() validates the matrix and every preceding update.
    // A zero product leaves nonzero values and +0 unchanged, but may turn -0 into +0.
    if factor == 0.0 && !*negative_zero {
        return Ok(());
    }
    let had_negative_zero = *negative_zero;
    *negative_zero = false;
    if factor == 0.0 {
        for (index, value) in row.iter_mut().enumerate() {
            if value.to_bits() == (-0.0_f64).to_bits() {
                *value = (-factor).mul_add(pivot[index], *value);
                *negative_zero |= value.to_bits() == (-0.0_f64).to_bits();
            }
        }
        return Ok(());
    }
    if BATCHED {
        eliminate_batched(
            &mut row[..active_end],
            &pivot[..active_end],
            factor,
            negative_zero,
        )?;
    } else {
        eliminate_scalar(
            &mut row[..active_end],
            &pivot[..active_end],
            factor,
            negative_zero,
        )?;
    }
    // With a finite factor, zero coefficients only change an existing -0 sign.
    // Keep the pre-update flag: the active prefix may have created a new negative zero.
    if had_negative_zero {
        for (value, pivot_value) in row[active_end..].iter_mut().zip(&pivot[active_end..]) {
            if value.to_bits() == (-0.0_f64).to_bits() {
                *value = (-factor).mul_add(*pivot_value, *value);
                *negative_zero |= value.to_bits() == (-0.0_f64).to_bits();
            }
        }
    }
    Ok(())
}

#[inline(always)]
fn eliminate_scalar(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
) -> Result<(), String> {
    for (value, pivot_value) in row.iter_mut().zip(pivot) {
        *value = (-factor).mul_add(*pivot_value, *value);
        if !value.is_finite() {
            return Err("linear system elimination diverged".to_string());
        }
        *negative_zero |= value.to_bits() == (-0.0_f64).to_bits();
    }
    Ok(())
}

#[inline(always)]
fn eliminate_batched(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
) -> Result<(), String> {
    let mut rows = row.chunks_exact_mut(8);
    let mut pivots = pivot.chunks_exact(8);
    for (row, pivot) in rows.by_ref().zip(pivots.by_ref()) {
        // Keep arithmetic in the inlined FMA context, not a separately compiled closure.
        let updated = [
            (-factor).mul_add(pivot[0], row[0]),
            (-factor).mul_add(pivot[1], row[1]),
            (-factor).mul_add(pivot[2], row[2]),
            (-factor).mul_add(pivot[3], row[3]),
            (-factor).mul_add(pivot[4], row[4]),
            (-factor).mul_add(pivot[5], row[5]),
            (-factor).mul_add(pivot[6], row[6]),
            (-factor).mul_add(pivot[7], row[7]),
        ];
        commit_chunk(row, pivot, factor, negative_zero, updated)?;
    }
    let row = rows.into_remainder();
    let pivot = pivots.remainder();
    // Keep four-lane handling for the tail rather than regressing it to scalar updates.
    let prefix = if row.len() >= 4 { 4 } else { 0 };
    if prefix != 0 {
        let updated = [
            (-factor).mul_add(pivot[0], row[0]),
            (-factor).mul_add(pivot[1], row[1]),
            (-factor).mul_add(pivot[2], row[2]),
            (-factor).mul_add(pivot[3], row[3]),
        ];
        commit_chunk(
            &mut row[..prefix],
            &pivot[..prefix],
            factor,
            negative_zero,
            updated,
        )?;
    }
    eliminate_scalar(&mut row[prefix..], &pivot[prefix..], factor, negative_zero)
}

#[inline(always)]
fn commit_chunk<const LANES: usize>(
    row: &mut [f64],
    pivot: &[f64],
    factor: f64,
    negative_zero: &mut bool,
    updated: [f64; LANES],
) -> Result<(), String> {
    debug_assert_eq!(row.len(), LANES);
    debug_assert_eq!(pivot.len(), LANES);
    if updated.iter().all(|value| value.is_finite()) {
        row.copy_from_slice(&updated);
        *negative_zero |= updated
            .iter()
            .any(|value| value.to_bits() == (-0.0_f64).to_bits());
        Ok(())
    } else {
        // Replay only this untouched chunk to retain first-error partial writes/state.
        eliminate_scalar(row, pivot, factor, negative_zero)
    }
}

pub(crate) fn zero_matrix(size: usize) -> Vec<Vec<f64>> {
    // Request independent zero-filled rows rather than copying a prototype row.
    (0..size).map(|_| vec![0.0; size]).collect()
}
