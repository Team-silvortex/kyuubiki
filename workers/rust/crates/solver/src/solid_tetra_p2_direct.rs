//! Preserve the published corner/midpoint numbering. Only the reduced linear
//! system is permuted, so nodes, reactions and the original equation check all
//! see exactly the same model. Try the skyline first, then dissection for
//! layered solids whose skyline is too large. Both have a preflight budget.
use crate::{
    linear_algebra::SparseMatrix,
    linear_banded::SymmetricBandCholesky,
    linear_cholesky::SparseCholesky,
    solver_control::{SolverStage, check_cancellation, checkpoint, checkpoint_chunk},
};
const MAX_ENTRIES: usize = 16 * 1024 * 1024;
// The skyline cost is charged per row. Also cap one row's uninterrupted work.
const MAX_BAND: usize = 1024;
const MAX_PRODUCTS: u64 = 5_000_000_000;

enum Factor {
    Band(SymmetricBandCholesky),
    Sparse(SparseCholesky),
}

pub(super) struct OrderedDirect {
    factor: Factor,
    order: Vec<usize>,
}

impl OrderedDirect {
    pub(super) fn prepare(
        matrix: &SparseMatrix,
        free: &[usize],
        points: &[[f64; 3]],
    ) -> Result<Option<Self>, String> {
        let n = matrix.size();
        if !(1025..=100_000).contains(&n) {
            return Ok(None);
        }
        if free.len() != n || free.iter().any(|&i| i / 3 >= points.len()) {
            return Err("P2 ordered solve: invalid free degrees".into());
        }
        checkpoint(SolverStage::LinearPrepare, 0)?;
        let ranges: [f64; 3] = std::array::from_fn(|axis| {
            let (min, max) = points
                .iter()
                .fold((f64::INFINITY, f64::NEG_INFINITY), |(a, b), p| {
                    (a.min(p[axis]), b.max(p[axis]))
                });
            max - min
        });
        let mut axes = [0, 1, 2];
        axes.sort_by(|&a, &b| ranges[b].total_cmp(&ranges[a]));
        if ranges[axes[0]] < 4. * ranges[axes[1]] {
            return Ok(None);
        }
        let mut order = (0..n).collect::<Vec<_>>();
        order.sort_unstable_by(|&i, &j| {
            let a = free[i];
            let b = free[j];
            for &axis in &axes {
                let ord = points[b / 3][axis].total_cmp(&points[a / 3][axis]);
                if !ord.is_eq() {
                    return ord;
                }
            }
            a.cmp(&b)
        });
        if let Some(factor) = SymmetricBandCholesky::try_permuted_profile(
            matrix,
            &order,
            MAX_BAND,
            MAX_ENTRIES,
            MAX_PRODUCTS,
        )? {
            return Ok(Some(Self {
                factor: Factor::Band(factor),
                order,
            }));
        }
        if !layered_order(matrix, free, points, axes[0], &mut order)? {
            return Ok(None);
        }
        Ok(
            SparseCholesky::try_permuted(matrix, &order, MAX_ENTRIES, MAX_PRODUCTS)?.map(
                |factor| Self {
                    factor: Factor::Sparse(factor),
                    order,
                },
            ),
        )
    }

    pub(super) fn solve(&self, rhs: &[f64]) -> Result<Vec<f64>, String> {
        if rhs.len() != self.order.len() {
            return Err("P2 ordered solve: wrong right-hand-side length".into());
        }
        let load = self.order.iter().map(|&i| rhs[i]).collect::<Vec<_>>();
        let y = match &self.factor {
            Factor::Band(f) => f.solve(&load),
            Factor::Sparse(f) => f.solve(&load),
        }?;
        let mut u = vec![0.; y.len()];
        for (&i, v) in self.order.iter().zip(y) {
            u[i] = v;
        }
        Ok(u)
    }
}

fn layered_order(
    matrix: &SparseMatrix,
    free: &[usize],
    points: &[[f64; 3]],
    axis: usize,
    order: &mut [usize],
) -> Result<bool, String> {
    if points.len() > 2 * order.len() {
        return Ok(false);
    }
    // Rank coordinates (not physical lengths) so grading cannot unbalance
    // separators. Include constrained planes in the corner/midpoint parity.
    let mut ranks = vec![[0usize; 3]; points.len()];
    let mut nodes = (0..points.len()).collect::<Vec<_>>();
    for a in [axis, (axis + 1) % 3, (axis + 2) % 3] {
        check_cancellation()?;
        nodes.sort_unstable_by(|&i, &j| points[i][a].total_cmp(&points[j][a]));
        let mut rank = 0;
        let mut previous = points[nodes[0]][a];
        for &idx in &nodes {
            let current = points[idx][a];
            rank += usize::from(previous != current);
            ranks[idx][a] = rank;
            previous = current;
        }
        if a == axis {
            for (i, &dof) in free.iter().enumerate() {
                let layer = ranks[dof / 3][a];
                for &(j, _) in matrix.row_entries(i) {
                    if layer.abs_diff(ranks[free[j] / 3][a]) > 2 {
                        return Ok(false);
                    }
                }
                checkpoint_chunk(SolverStage::LinearPrepare, i + 1, order.len())?;
            }
        }
    }
    let coords = free.iter().map(|&i| ranks[i / 3]).collect::<Vec<_>>();
    dissect(order, &coords, 0)?;
    Ok(true)
}

fn dissect(order: &mut [usize], coords: &[[usize; 3]], depth: usize) -> Result<(), String> {
    if order.len() <= 24 || depth == 32 {
        return Ok(());
    }
    check_cancellation()?;
    let mut lo = [usize::MAX; 3];
    let mut hi = [0; 3];
    for &i in order.iter() {
        for a in 0..3 {
            lo[a] = lo[a].min(coords[i][a]);
            hi[a] = hi[a].max(coords[i][a]);
        }
    }
    let axis = (0..3).rev().max_by_key(|&a| hi[a] - lo[a]).unwrap();
    let cut = 2 * ((lo[axis] + hi[axis] + 2) / 4);
    if cut <= lo[axis] || cut >= hi[axis] {
        return Ok(());
    }
    // Stable partition preserves the geometric order inside each separator
    // and leaf. The symbolic factor, not the geometry, determines actual fill.
    let group = |&i: &usize| match coords[i][axis].cmp(&cut) {
        std::cmp::Ordering::Greater => 0u8,
        std::cmp::Ordering::Less => 1,
        std::cmp::Ordering::Equal => 2,
    };
    order.sort_by_key(group);
    let mid = order.partition_point(|i| group(i) == 0);
    let end = order.partition_point(|i| group(i) < 2);
    dissect(&mut order[..mid], coords, depth + 1)?;
    dissect(&mut order[mid..end], coords, depth + 1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::linear_algebra::add_at;
    const N: usize = 1049;

    #[test]
    fn reorders_scrambled_rows_once_and_restores_two_solutions() {
        // One free component per node. Tip-to-root is not input order.
        let mut points = vec![[0.; 3]; N];
        let free: Vec<_> = (0..N).map(|i| 3 * i + 2).collect();
        let mut matrix = SparseMatrix::new(N);
        let slot = |i: usize| (i * 503) % N;
        for i in 0..N {
            points[slot(i)] = [0., i as f64, (i % 5) as f64];
            add_at(&mut matrix, slot(i), slot(i), 4.);
            if i > 0 {
                add_at(&mut matrix, slot(i), slot(i - 1), -1.);
                add_at(&mut matrix, slot(i - 1), slot(i), -1.);
            }
        }
        let band = OrderedDirect::prepare(&matrix, &free, &points)
            .unwrap()
            .unwrap();
        assert!(band.solve(&[0.]).is_err());
        for scale in [1., -2.5] {
            let values: Vec<_> = (0..N).map(|i| (i % 11) as f64 * scale).collect();
            let rhs: Vec<_> = (0..N)
                .map(|row| {
                    matrix
                        .row_entries(row)
                        .iter()
                        .map(|&(col, k)| k * values[col])
                        .sum::<f64>()
                })
                .collect();
            let actual = band.solve(&rhs).unwrap();
            assert!(
                actual
                    .iter()
                    .zip(values)
                    .all(|(x, y)| (x - y).abs() < 1e-12)
            );
        }
    }

    #[test]
    fn wide_but_layered_fallback_preserves_order_and_reload() {
        let mut matrix = SparseMatrix::new(N);
        let free: Vec<_> = (0..N).map(|i| i * 3 + 2).collect();
        let mut points = Vec::new();
        for i in 0..N {
            points.push([(i / 400) as f64 * 4., (i % 400) as f64 * 0.001, 0.]);
            add_at(&mut matrix, i, i, 5.);
            let j = (i + 1) % N;
            add_at(&mut matrix, i, j, -1.);
            add_at(&mut matrix, j, i, -1.);
        }
        // The last edge crosses the full order but only two physical layers.
        let solver = OrderedDirect::prepare(&matrix, &free, &points)
            .unwrap()
            .unwrap();
        assert!(matches!(solver.factor, Factor::Sparse(_)));
        for offset in [0., 12.] {
            let x: Vec<_> = (0..N).map(|i| (i % 11) as f64 - offset).collect();
            let rhs: Vec<_> = (0..N)
                .map(|i| 5. * x[i] - x[(i + 1) % N] - x[(i + N - 1) % N])
                .collect();
            let u = solver.solve(&rhs).unwrap();
            assert!(u.iter().zip(x).all(|(a, b)| (a - b).abs() < 1e-12));
        }
        assert!(OrderedDirect::prepare(&matrix, &free[..N - 1], &points).is_err());
    }

    #[test]
    fn declines_non_slender_mesh_and_far_coupling_before_factorization() {
        let mut matrix = SparseMatrix::new(N);
        let free: Vec<_> = (0..N).map(|i| i * 3).collect();
        let mut points: Vec<_> = (0..N).map(|i| [i as f64, i as f64, 0.]).collect();
        assert!(
            OrderedDirect::prepare(&matrix, &free, &points)
                .unwrap()
                .is_none()
        );
        for p in &mut points {
            p[0] = 0.;
        }
        add_at(&mut matrix, 0, N - 1, -1.);
        add_at(&mut matrix, N - 1, 0, -1.);
        assert!(
            OrderedDirect::prepare(&matrix, &free, &points)
                .unwrap()
                .is_none()
        );
    }
}
