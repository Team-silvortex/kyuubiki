//! Pre-registration for two sensors and three spans. No trial readings,
//! fitted fixture motion or specimen-specific modulus enter the ranking.
use super::{ObservationRequest, ResultOf, region::slopes};
use crate::cantilever::sweep::Material;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ExperimentRequest {
    pub observation: ObservationRequest,
    pub force_error_n: f64,
}

#[derive(Clone, Copy, Debug, Serialize)]
pub struct ExperimentLayout {
    pub spans_mm: [f64; 3],
    pub probe_pct: [u8; 3],
    pub loads_n: [f64; 3],
    /// Absolute error bound for a linear estimate of beam compliance at Lmax.
    /// Not an uncertainty interval for E or an experimental confidence level.
    pub error_um_per_n: f64,
    pub worst_dropout_um_per_n: f64,
}

#[derive(Debug, Serialize)]
pub struct ExperimentDesign {
    pub input: ExperimentRequest,
    pub examined: usize,
    pub admissible: usize,
    pub baseline: Option<ExperimentLayout>,
    pub recommended: Option<ExperimentLayout>,
}

pub(super) fn separated(loads: [f64; 3], pct: f64, meter: f64) -> bool {
    let d = pct / 100.;
    loads[0] * (1. - d) - 2. * meter >= 0.001
        && loads[2] * (1. + d) + 2. * meter <= 10000.
        && loads
            .windows(2)
            .all(|p| p[0] * (1. + d) + meter < p[1] * (1. - d) - meter)
}

// Each sensor measures b*A + T + r*R with error <= e. For any three
// sensors choose weights cancelling both fixture terms and normalise by
// the coefficient of A. Triangle inequality requires no independent noise.
fn bounds(rows: [[f64; 3]; 6]) -> Option<[f64; 2]> {
    let mut best = f64::INFINITY;
    let mut dropout = [best; 3];
    for (i, &[a, x, p]) in rows.iter().enumerate() {
        for (j, &[b, y, q]) in rows[..i].iter().enumerate() {
            for (k, &[c, z, s]) in rows[..j].iter().enumerate() {
                let [u, v, w] = [y - z, z - x, x - y];
                let det = (a * u + b * v + c * w).abs();
                if det < 1e-12 {
                    continue;
                }
                let e = (u.abs() * p + v.abs() * q + w.abs() * s) / det;
                best = best.min(e);
                for (skip, d) in dropout.iter_mut().enumerate() {
                    if i / 2 != skip && j / 2 != skip && k / 2 != skip {
                        *d = d.min(e);
                    }
                }
            }
        }
    }
    let worst = dropout.into_iter().fold(0., f64::max);
    worst.is_finite().then_some([best, worst])
}

impl ExperimentRequest {
    pub fn estimate(self) -> ResultOf<ExperimentDesign> {
        let obs = self.observation;
        let meter = self.force_error_n;
        if !meter.is_finite() || meter < 0. {
            return Err("invalid force meter error".into());
        }
        let pair = obs
            .estimate()?
            .pair_nm
            .ok_or("no observable thickness pair")?;
        let mut out = ExperimentDesign {
            input: self,
            examined: 0,
            admissible: 0,
            baseline: None,
            recommended: None,
        };
        let plan = obs.search.plan;
        let [first, second, third] = plan.loads_n;
        let sensor = obs.sensor_nm as f64 / 1000.;
        let fraction = obs.load_pct / 100.;
        let upper_t = (pair[1] + obs.search.capability.process_nm) as f64 / 1e6;
        let upper_e = plan.youngs_gpa[usize::from(obs.material == Material::B)]
            * (1. + obs.youngs_pct / 100.);
        let min_compliance = super::stiffness_factor(plan, upper_t) / upper_e;
        let min_f = first * (1. - fraction) - 2. * meter;
        let min_check = third * (1. - fraction) - 2. * meter;
        for i in 4..=8 {
            for j in i + 1..=9 {
                let spans_mm = [i, j, 10].map(|v| plan.span_mm * (v as f64 / 10.));
                for n in 0..343 {
                    out.examined += 4;
                    if min_f < 0.001 || min_check <= 0. {
                        continue;
                    }
                    let probe_pct = [n / 49, n / 7 % 7, n % 7].map(|k| 20 + 10 * k as u8);
                    let mut rows = [[0.; 3]; 6];
                    let mut readable = true;
                    for h in 0..3 {
                        let l = spans_mm[h];
                        let [probe, tip] = slopes(l / plan.span_mm, probe_pct[h]);
                        // Even the thickest, stiffest part at the smallest load
                        // must leave a positive signal after both error margins.
                        readable &= l >= 10.
                            && l >= 10. * upper_t
                            && min_compliance * probe[0] * min_f > 2. * sensor;
                        for (k, row) in [probe, tip].into_iter().enumerate() {
                            // Any accepted linear trial stays within the 5% L
                            // displacement domain, including at the third load.
                            rows[2 * h + k] =
                                [row[0], row[2], sensor + meter * (50. * l) / min_check];
                        }
                    }
                    if !readable {
                        continue;
                    }
                    // Changing the second load only scales the error bound.
                    let Some([best, worst]) = bounds(rows) else {
                        continue;
                    };
                    for step in 0..=3 {
                        let force = second + (third - second) * (step as f64 / 5.);
                        let loads_n = [first, force, third];
                        if !separated(loads_n, obs.load_pct, meter) {
                            continue;
                        }
                        let denom = force * (1. - fraction) - meter;
                        let layout = ExperimentLayout {
                            spans_mm,
                            probe_pct,
                            loads_n,
                            error_um_per_n: best / denom,
                            worst_dropout_um_per_n: worst / denom,
                        };
                        out.admissible += 1;
                        if (i, j, step) == (6, 8, 0) && probe_pct == [50; 3] {
                            out.baseline = Some(layout);
                        }
                        if out.recommended.is_none_or(|old| {
                            (layout.error_um_per_n, layout.worst_dropout_um_per_n)
                                < (old.error_um_per_n, old.worst_dropout_um_per_n)
                        }) {
                            out.recommended = Some(layout);
                        }
                    }
                }
            }
        }
        Ok(out)
    }
}
