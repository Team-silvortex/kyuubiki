//! Skyline storage for an explicitly symmetric sparse matrix under a simultaneous
//! row/column permutation. No second sparse matrix, no fill outside the profile.
use super::SymmetricBandCholesky;
use crate::{
    linear_algebra::SparseMatrix,
    solver_control::{SolverStage, checkpoint_chunk},
};

impl SymmetricBandCholesky {
    /// The caller passes the original, mirrored matrix, not one triangle.
    /// Order maps each new position back to the original row.
    pub(crate) fn try_permuted_profile(
        matrix: &SparseMatrix,
        order: &[usize],
        max_width: usize,
        max_entries: usize,
        max_products: u64,
    ) -> Result<Option<Self>, String> {
        let size = matrix.size();
        if size == 0 || order.len() != size {
            return Err("invalid Cholesky profile size".into());
        }
        if size > max_entries {
            return Ok(None);
        }
        let mut position = vec![usize::MAX; size];
        for (i, &old) in order.iter().enumerate() {
            if old >= size || position[old] != usize::MAX {
                return Err("invalid Cholesky profile permutation".into());
            }
            position[old] = i;
        }
        let mut offsets = Vec::with_capacity(size + 1);
        let mut row_scales = Vec::with_capacity(size);
        offsets.push(0);
        let mut entries = 0usize;
        let mut products = 0u64;
        let mut width = 0;
        for (i, &old) in order.iter().enumerate() {
            let mut start = i;
            let mut scale = 0.0_f64;
            for &(j, value) in matrix.row_entries(old) {
                if !value.is_finite() || j >= size {
                    return Err("invalid Cholesky profile coefficient".into());
                }
                if position[j] <= i {
                    start = start.min(position[j]);
                    scale = scale.max(value.abs());
                }
            }
            let w = i - start;
            width = width.max(w);
            if width > max_width || w >= max_entries - entries {
                return Ok(None);
            }
            // The actual dot product can only get shorter where rows overlap.
            let Some(cost) = (w as u64).checked_mul(w as u64 + 1) else {
                return Ok(None);
            };
            if cost / 2 > max_products - products {
                return Ok(None);
            }
            products += cost / 2;
            entries += w + 1;
            offsets.push(entries);
            row_scales.push(scale);
            checkpoint_chunk(SolverStage::LinearPrepare, i + 1, size)?;
        }
        if row_scales.contains(&0.0) {
            return Err("banded Cholesky matrix contains a singular row".into());
        }
        let mut factor = Self {
            size,
            width,
            lower: vec![0.0; entries],
            offsets,
            row_scales,
        };
        for (i, &old) in order.iter().enumerate() {
            for &(j, value) in matrix.row_entries(old) {
                if position[j] <= i {
                    factor.set(i, position[j], value);
                }
            }
            checkpoint_chunk(SolverStage::LinearPrepare, size + i + 1, 2 * size)?;
        }
        factor.factor_in_place()?;
        Ok(Some(factor))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::linear_algebra::add_at;

    fn example() -> SparseMatrix {
        let mut m = SparseMatrix::new(7);
        for i in 0..7 {
            add_at(&mut m, i, i, 8.);
        }
        // Vary the profile in both directions and require fill at (5, 2).
        for (r, c) in [(2, 0), (3, 2), (5, 0), (6, 4)] {
            add_at(&mut m, r, c, -1.25);
            add_at(&mut m, c, r, -1.25);
        }
        m
    }

    #[test]
    fn skyline_matches_full_band_with_holes_fill_and_multiple_loads() {
        let m = example();
        let original = SymmetricBandCholesky::try_factor(&m, 42).unwrap().unwrap();
        let order = [0, 1, 2, 3, 4, 5, 6];
        let packed = SymmetricBandCholesky::try_permuted_profile(&m, &order, 5, 17, 22)
            .unwrap()
            .unwrap();
        assert_eq!(packed.lower.len(), 17);
        for r in 0..7 {
            for c in 0..7 {
                assert_eq!(packed.get(r, c), original.get(r, c));
            }
        }
        assert_ne!(packed.get(5, 2), 0.);
        for i in 0..7 {
            let mut rhs = [0.; 7];
            rhs[i] = 2.;
            assert_eq!(packed.solve(&rhs).unwrap(), original.solve(&rhs).unwrap());
        }
    }

    #[test]
    fn skyline_declines_work_memory_and_width_before_factoring() {
        let m = example();
        let order = [0, 1, 2, 3, 4, 5, 6];
        let build =
            |p: &[usize], w, n, c| SymmetricBandCholesky::try_permuted_profile(&m, p, w, n, c);
        assert!(build(&order, 4, 17, 22).unwrap().is_none());
        assert!(build(&order, 5, 16, 22).unwrap().is_none());
        assert!(build(&order, 5, 17, 21).unwrap().is_none());
        for bad in [&order[..6], &[0, 1, 2, 3, 4, 5, 5], &[0, 1, 2, 3, 4, 5, 7]] {
            assert!(build(bad, 5, 17, 22).is_err());
        }
    }
}
