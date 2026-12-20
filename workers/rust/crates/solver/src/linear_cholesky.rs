//! Direct SPD fallback for geometries whose filled columns have short runs
//! separated by wide gaps. The caller supplies a mirrored matrix and an order.
use crate::{
    linear_algebra::SparseMatrix,
    linear_substitution::solve_row,
    solver_control::{SolverStage, check_cancellation, checkpoint},
};
#[path = "linear_cholesky_pattern.rs"]
mod pattern;
use pattern::{Column, Pattern, RowWalk};

#[cfg(test)]
#[path = "linear_cholesky_tests.rs"]
mod tests;

pub(crate) struct SparseCholesky {
    columns: Vec<Column>,
    diagonal: Vec<f64>,
    below: Vec<f64>,
}

impl SparseCholesky {
    pub(crate) fn try_permuted(
        matrix: &SparseMatrix,
        order: &[usize],
        max_words: usize,
        max_products: u64,
    ) -> Result<Option<Self>, String> {
        let n = matrix.size();
        if n == 0 || n != order.len() || n > 100_000 {
            return Err("invalid sparse Cholesky system size".into());
        }
        checkpoint(SolverStage::LinearPrepare, 0)?;
        let mut position = vec![n; n];
        for (i, &old) in order.iter().enumerate() {
            if old >= n || position[old] != n {
                return Err("invalid sparse Cholesky permutation".into());
            }
            position[old] = i;
        }
        let Some(Pattern { columns, entries }) =
            Pattern::analyze(matrix, order, &position, max_words, max_products)?
        else {
            return Ok(None);
        };
        let mut diagonal = Vec::with_capacity(n);
        let mut below = vec![0.0_f64; entries];
        let mut input = vec![0.; n];
        let mut sums = vec![0.; n];
        let mut walk = RowWalk::new(&columns);
        let floor = (64. * f64::EPSILON * n as f64).min(1e-8);
        checkpoint(SolverStage::BandedFactor, 0)?;
        for (i, &old) in order.iter().enumerate() {
            let mut scale = 0.0_f64;
            for &(other, value) in matrix.row_entries(old) {
                let j = position[other];
                if j >= i {
                    input[j] = value;
                }
                scale = scale.max(value.abs());
            }
            // Accumulate in increasing prior-column order. A column touching i
            // contributes only its tail starting at i to this new column.
            let mut work = 0;
            for entry in walk.take(i) {
                let factor = below[entry.index];
                let mut k = entry.index;
                for run in &columns[entry.column].runs[entry.run..] {
                    let update = &mut sums[i.max(run.start as usize)..run.end as usize];
                    let end = k + update.len();
                    for (total, &value) in update.iter_mut().zip(&below[k..end]) {
                        *total += factor * value;
                    }
                    k = end;
                }
                work += k - entry.index;
                if work >= 131_072 {
                    check_cancellation()?;
                    work = 0;
                }
            }
            let square = input[i] - sums[i];
            if !(square.is_finite() && square > 0. && scale > 0. && square / scale > floor) {
                return Err(format!(
                    "sparse Cholesky matrix is not positive definite at row {i}"
                ));
            }
            let diag = square.sqrt();
            diagonal.push(diag);
            let mut k = columns[i].offset;
            for run in &columns[i].runs {
                for j in run.start as usize..run.end as usize {
                    let v = (input[j] - sums[j]) / diag;
                    if !v.is_finite() {
                        return Err("sparse Cholesky factorization diverged".into());
                    }
                    below[k] = v;
                    k += 1;
                    input[j] = 0.;
                    sums[j] = 0.;
                }
            }
            checkpoint(SolverStage::BandedFactor, i + 1)?;
        }
        Ok(Some(Self {
            columns,
            diagonal,
            below,
        }))
    }

    pub(crate) fn solve(&self, rhs: &[f64]) -> Result<Vec<f64>, String> {
        let n = self.columns.len();
        if rhs.len() != n || rhs.iter().any(|v| !v.is_finite()) {
            return Err("invalid sparse Cholesky right-hand side".into());
        }
        checkpoint(SolverStage::BandedSubstitution, 0)?;
        let mut walk = RowWalk::new(&self.columns);
        let mut x = vec![0.; n];
        let stage = SolverStage::BandedSubstitutionRange;
        for (i, &load) in rhs.iter().enumerate() {
            let terms = walk
                .take(i)
                .iter()
                .map(|v| (self.below[v.index], x[v.column]));
            x[i] = solve_row(load, terms, self.diagonal[i], stage)?;
            checkpoint(SolverStage::BandedSubstitution, i + 1)?;
        }
        drop(walk);
        let mut terms = Vec::new();
        for (i, col) in self.columns.iter().enumerate().rev() {
            terms.clear();
            let mut k = col.offset;
            for run in &col.runs {
                let slice = &x[run.start as usize..run.end as usize];
                let end = k + slice.len();
                terms.extend(
                    self.below[k..end]
                        .iter()
                        .copied()
                        .zip(slice.iter().copied()),
                );
                k = end;
            }
            x[i] = solve_row(x[i], terms.iter().copied(), self.diagonal[i], stage)?;
            checkpoint(SolverStage::BandedSubstitution, 2 * n - i)?;
        }
        Ok(x)
    }
}
