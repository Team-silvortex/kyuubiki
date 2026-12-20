use super::*;
use crate::linear_algebra::{add_at, sparse_solution_backward_error};
use crate::linear_banded::SymmetricBandCholesky;
use crate::solver_control::{SolverControl, with_solver_observer};

fn symmetric(m: &mut SparseMatrix, i: usize, j: usize, value: f64) {
    add_at(m, i, j, value);
    add_at(m, j, i, value);
}

fn irregular(n: usize) -> SparseMatrix {
    let mut m = SparseMatrix::new(n);
    for i in 0..n {
        add_at(&mut m, i, i, 16.);
        for k in [1, 4, 17, 23] {
            if i >= k && (i * 11 + k) % 7 < 3 {
                symmetric(&mut m, i, i - k, -0.3 * (1. + (i % 4) as f64));
            }
        }
    }
    m
}

#[test]
fn gapped_columns_with_fill_match_full_band_under_multiple_orders_and_rhs() {
    for n in [1, 4, 15, 64, 101, 128] {
        let m = irregular(n);
        for direction in 0..3 {
            let mut order: Vec<_> = (0..n).collect();
            if direction == 1 {
                order.reverse();
            }
            if direction == 2 {
                order.sort_by_key(|i| (i * 7) % n);
            }
            let mut permuted = SparseMatrix::new(n);
            for (i, &old) in order.iter().enumerate() {
                for &(j, x) in m.row_entries(old) {
                    add_at(
                        &mut permuted,
                        i,
                        order.iter().position(|&k| k == j).unwrap(),
                        x,
                    );
                }
            }
            let dense = SymmetricBandCholesky::try_factor(&permuted, n * n)
                .unwrap()
                .unwrap();
            let sparse = SparseCholesky::try_permuted(&m, &order, 100_000, 800_000)
                .unwrap()
                .unwrap();
            for scale in [0.0, -1.0, 1e-220, 1e220] {
                let rhs: Vec<_> = (0..n).map(|i| ((i % 7) as f64 - 3.) * scale).collect();
                let expected = dense.solve(&rhs).unwrap();
                let actual = sparse.solve(&rhs).unwrap();
                assert_eq!(expected, actual, "n={n} order={direction} scale={scale}");
                if scale != 0. {
                    assert!(
                        sparse_solution_backward_error(&permuted, &rhs, &actual, 1e-10).unwrap()
                            < 1e-10
                    );
                }
            }
        }
    }
}

#[test]
fn budget_includes_fill_and_declines_before_bad_pivot() {
    let mut m = SparseMatrix::new(4);
    for i in 1..4 {
        add_at(&mut m, i, i, 2.);
        symmetric(&mut m, 0, i, -0.5);
    }
    let p = [0, 1, 2, 3];
    let test = |a: &SparseMatrix, b, ops| SparseCholesky::try_permuted(a, &p, b, ops);
    // Eliminating the center fills a 3-clique. 6+3+1 products, not just 6.
    assert!(test(&m, 200, 9).unwrap().is_none());
    assert!(test(&m, 64, 10).unwrap().is_none());
    assert!(test(&m, 200, 10).is_err());
    add_at(&mut m, 0, 0, 2.);
    let factor = test(&m, 200, 10).unwrap().unwrap();
    assert_eq!(factor.below.len(), 6);
    assert!(factor.solve(&[1.]).is_err());
    assert!(factor.solve(&[f64::INFINITY; 4]).is_err());
    for bad in [&p[..2], &[0, 0, 2, 3], &[0, 1, 4, 2]] {
        assert!(SparseCholesky::try_permuted(&m, bad, 200, 10).is_err());
    }
    add_at(&mut m, 1, 1, f64::NAN);
    assert!(test(&m, 200, 10).is_err());
}

#[test]
fn factor_and_substitution_preserve_cancellation_and_scaled_arithmetic() {
    let mut m = SparseMatrix::new(2);
    add_at(&mut m, 0, 0, 8.);
    add_at(&mut m, 1, 1, 8.);
    symmetric(&mut m, 0, 1, -7.);
    let prepare = || SparseCholesky::try_permuted(&m, &[0, 1], 400, 3);
    let factor = prepare().unwrap().unwrap();
    let high = 2.0f64.powi(1023);
    for stage in [
        SolverStage::LinearPrepare,
        SolverStage::BandedFactor,
        SolverStage::BandedSubstitution,
    ] {
        let ctl = SolverControl::default();
        let stop = ctl.clone();
        let result = with_solver_observer(
            &ctl,
            move |p| {
                if p.stage == stage && p.completed_steps > 0 {
                    stop.request_cancel();
                }
            },
            || prepare()?.unwrap().solve(&[high; 2]),
        );
        assert!(result.is_err());
        assert!(ctl.was_interrupted());
        for v in factor.solve(&[high; 2]).unwrap() {
            assert!((v / high - 1.).abs() < 1e-14);
        }
    }
}
