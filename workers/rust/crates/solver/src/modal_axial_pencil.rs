//! First mode of a fixed-free axial chain in the original K - lambda M pencil.
//! A separately rounded mass normalization can lose the small lowest eigenvalue
//! long before the nodal coordinates or element data cease to be representable.
use super::{TridiagonalStiffness, cancellable_norm};
use crate::linear_algebra::stable_l2_norm;
use crate::linear_compensated::Sum;
use crate::solver_control::{SolverStage, checkpoint, checkpoint_chunk};

pub(super) struct Mode {
    pub value: f64,
    pub vector: Vec<f64>,
    pub iterations: usize,
}

pub(super) fn first_mode(
    k: &TridiagonalStiffness,
    mass: &[f64],
    tolerance: f64,
) -> Result<Option<Mode>, String> {
    let n = k.diagonal.len();
    if n < 2 || mass.len() != n || k.upper.len() != n - 1 {
        return Err("axial modal pencil dimensions must match".into());
    }
    // Reserve the extra precision for long chains (condition grows as n^2).
    // This selects an algorithm; it does not change any residual criterion.
    if 4.0 * f64::EPSILON * (n as f64).powi(2) < tolerance {
        return Ok(None);
    }
    for i in 0..n {
        let right = if i + 1 < n { -k.upper[i] } else { 0.0 };
        if (i + 1 < n && right <= 0.0)
            || (i == 0 && k.diagonal[i] <= right)
            || (i > 0 && k.diagonal[i] != right - k.upper[i - 1])
        {
            return Ok(None);
        }
        if !mass[i].is_finite() || mass[i] <= 0.0 {
            return Err("axial modal masses must be finite and positive".into());
        }
        checkpoint_chunk(SolverStage::ModalValidation, i + 1, n)?;
    }

    // The last LDL pivot is the Schur complement at the free tip. Start at
    // zero and follow its decreasing, concave branch to its first zero.
    // Positive leading pivots prevent a jump past a pole onto a higher mode.
    let mut ratios = vec![Sum::default(); n - 1];
    let mut value = 0.0;
    for iteration in 1..=16 {
        checkpoint(SolverStage::ModalIteration, iteration)?;
        let mut pivot = Sum::default();
        let mut slope = 0.0;
        for i in 0..n {
            let mut next = product(-value, mass[i]);
            next.add(k.diagonal[i]);
            if i == 0 {
                slope = mass[0];
            } else {
                if !pivot.high.is_finite() || pivot.high <= 0.0 {
                    return Ok(None);
                }
                let off = k.upper[i - 1];
                let q = divide(-off, pivot);
                ratios[i - 1] = q;
                let update = scaled(q, off);
                next.add(update.high);
                next.add(update.low);
                slope = (q.high * slope).mul_add(q.high, mass[i]);
            }
            pivot = next;
            checkpoint_chunk(SolverStage::ModalSweep, i + 1, n)?;
        }
        if !(slope.is_finite() && slope > 0.0 && pivot.value().is_finite()) {
            return Ok(None);
        }
        let step = pivot.value() / slope;
        let next = value + step;
        if !next.is_finite() || next <= 0.0 {
            return Ok(None);
        }
        if step.abs() <= 4.0 * f64::EPSILON * value {
            let mut shape = vec![Sum::default(); n];
            shape[n - 1].high = 1.0;
            for i in (0..n - 1).rev() {
                let mut component = scaled(shape[i + 1], ratios[i].high);
                component.add(shape[i + 1].high * ratios[i].low);
                if !component.value().is_finite() || component.high <= 0.0 {
                    return Ok(None);
                }
                shape[i] = component;
                checkpoint_chunk(SolverStage::ResultFreeDofs, n - 1 - i, n - 1)?;
            }
            drop(ratios);
            let vector = certify_and_normalize(k, mass, value, &shape, tolerance)?;
            return Ok(Some(Mode {
                value,
                vector,
                iterations: iteration,
            }));
        }
        value = next;
    }
    // Extreme contrasts may be better handled by the two-sided Sturm path.
    Ok(None)
}

fn certify_and_normalize(
    k: &TridiagonalStiffness,
    mass: &[f64],
    value: f64,
    shape: &[Sum],
    tolerance: f64,
) -> Result<Vec<f64>, String> {
    let mut vector = Vec::with_capacity(shape.len());
    let mut residual = 0.0_f64;
    for start in (0..shape.len()).step_by(64) {
        let end = (start + 64).min(shape.len());
        let mut rows = [0.0; 64];
        for i in start..end {
            let mut row = scaled(shape[i], k.diagonal[i]);
            let mut add = |term: Sum| {
                row.add(term.high);
                row.add(term.low);
            };
            if i > 0 {
                add(scaled(shape[i - 1], k.upper[i - 1]));
            }
            if i + 1 < shape.len() {
                add(scaled(shape[i + 1], k.upper[i]));
            }
            add(scaled(scaled(shape[i], mass[i]), -value));
            let weight = mass[i].sqrt();
            rows[i - start] = row.value() / weight;
            vector.push(scaled(shape[i], weight).value());
        }
        residual = residual.hypot(stable_l2_norm(rows.into_iter()));
        checkpoint(SolverStage::ModalValidation, end)?;
    }
    let norm = cancellable_norm(&vector)?;
    let target = value * norm;
    if !target.is_finite()
        || target <= 0.0
        || !residual.is_finite()
        || residual / target > tolerance
    {
        return Err(format!(
            "axial modal pencil residual is too large ({residual:.6e})"
        ));
    }
    for (index, entry) in vector.iter_mut().enumerate() {
        *entry /= norm;
        checkpoint_chunk(SolverStage::ResultTotals, index + 1, shape.len())?;
    }
    Ok(vector)
}

fn product(a: f64, b: f64) -> Sum {
    let high = a * b;
    Sum {
        high,
        low: a.mul_add(b, -high),
    }
}

fn scaled(x: Sum, factor: f64) -> Sum {
    let mut result = product(x.high, factor);
    result.add(x.low * factor);
    result
}

fn divide(a: f64, b: Sum) -> Sum {
    let q = a / b.high;
    let remainder = (-q).mul_add(b.low, (-q).mul_add(b.high, a));
    Sum::pair(q, remainder / b.high)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solver_control::{SolverControl, with_solver_observer};

    const N: usize = 2048;
    const TOL: f64 = 1e-10;

    fn system() -> TridiagonalStiffness {
        let mut diagonal = vec![2.0; N];
        diagonal[N - 1] = 1.0;
        TridiagonalStiffness {
            diagonal,
            upper: vec![-1.0; N - 1],
        }
    }

    #[test]
    fn physical_sweep_and_back_substitution_cancel_without_publishing_or_poisoning_replay() {
        let k = system();
        let mass = (0..N).map(|i| 1.0 + (i % 3) as f64).collect::<Vec<_>>();
        let run = || first_mode(&k, &mass, TOL);
        let expected = run().unwrap().unwrap();
        for (stage, pass) in [
            (SolverStage::ModalSweep, 2),
            (SolverStage::ResultFreeDofs, 1),
            (SolverStage::ModalValidation, 2),
        ] {
            let control = SolverControl::default();
            let cancel = control.clone();
            let hits = std::cell::Cell::new(0);
            let result = with_solver_observer(
                &control,
                move |point| {
                    if point.stage == stage && point.completed_steps == 64 {
                        hits.set(hits.get() + 1);
                        if hits.get() == pass {
                            cancel.request_cancel();
                        }
                    }
                },
                run,
            );
            let error = result
                .err()
                .expect("an interrupted solve must not fall back");
            assert!(error.starts_with("solver cancelled"), "{error}");
            let replay = run().unwrap().unwrap();
            assert_eq!(replay.value, expected.value);
            assert_eq!(replay.vector, expected.vector);
        }
    }

    #[test]
    fn reject_inaccurate_shape_and_decline_unsupported_boundary_conditions() {
        let mass = vec![1.0; N];
        let mut k = system();
        let mut shape = vec![Sum::default(); N];
        shape[N - 1].high = 1.0;
        assert!(
            certify_and_normalize(&k, &mass, 1.0, &shape, TOL)
                .unwrap_err()
                .contains("residual is too large")
        );
        k.diagonal[N - 1] = 2.0;
        assert!(first_mode(&k, &mass, TOL).unwrap().is_none());
        k.diagonal[N - 1] = 1.0;
        k.upper[N / 2] = 0.0;
        assert!(first_mode(&k, &mass, TOL).unwrap().is_none());
        k.upper[N / 2] = -1.0;
        k.diagonal[0] = 1.0;
        assert!(first_mode(&k, &mass, TOL).unwrap().is_none());
    }
}
