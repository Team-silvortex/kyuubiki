//! Signed slack at the verified corners, and a separate deterministic
//! what-if: how far can all declared half-widths grow together?
use super::{Candidate, Constraint, ParetoLimits, Summary};
use serde::Serialize;

#[derive(Debug, Serialize)]
pub struct Slack {
    pub remaining: f64,
    /// Relative to the limit, not the measured value. None for overflow.
    pub percent: Option<f64>,
}

impl Slack {
    fn new(limit: f64, actual: f64) -> Self {
        let remaining = limit - actual;
        let percent = remaining / limit * 100.;
        Self {
            remaining,
            percent: percent.is_finite().then_some(percent),
        }
    }
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Widening {
    /// An original constraint was already exceeded.
    Over,
    /// No declared half-width affects any active constraint.
    Fixed,
    /// Last passing increment. The adjacent step trips the listed constraints.
    Limited {
        extra_pct: f64,
        limited_by: Vec<Constraint>,
    },
    /// Reached twice the declared widths without finding an outer boundary.
    AtLeast { extra_pct: f64 },
}

#[derive(Debug, Serialize)]
pub struct MarginRow {
    pub index: usize,
    pub run_id: String,
    pub material: &'static str,
    pub thickness_mm: f64,
    pub tip_mm: Slack,
    pub stress_mpa: Slack,
    pub mass_g: Option<Slack>,
    pub tightest: Vec<Constraint>,
    pub widening: Widening,
}

#[derive(Debug, Serialize)]
pub struct DesignMargins {
    pub limits: ParetoLimits,
    pub rows: Vec<MarginRow>,
}

impl Summary {
    /// The recorded limits and adverse peaks are immutable. This report is
    /// derived on demand; it neither creates solver receipts nor reranks them.
    pub fn design_margins(&self) -> DesignMargins {
        let limits = self.limits();
        let rows = self
            .candidates
            .iter()
            .enumerate()
            .map(|(index, row)| {
                let tip_mm = Slack::new(limits.max_tip_mm, row.peak_tip_mm);
                let stress_mpa = Slack::new(limits.max_stress_mpa, row.peak_stress_mpa);
                let mass_g = limits
                    .max_mass_g
                    .map(|cap| Slack::new(cap, row.upper_mass_g()));
                let mut active = vec![
                    (Constraint::Tip, &tip_mm),
                    (Constraint::Stress, &stress_mpa),
                ];
                if let Some(mass) = &mass_g {
                    active.push((Constraint::Mass, mass));
                }
                // For positive limits and peaks the only possible overflow is a
                // negative slack, which must not lose to a finite margin.
                let relative = |m: &Slack| m.percent.unwrap_or(f64::NEG_INFINITY);
                let min = active
                    .iter()
                    .map(|(_, m)| relative(m))
                    .fold(f64::INFINITY, f64::min);
                let widening = if active.iter().any(|(_, m)| m.remaining < 0.) {
                    Widening::Over
                } else {
                    self.widening(row, limits)
                };
                let tightest = active
                    .into_iter()
                    .filter_map(|(k, m)| (relative(m) == min).then_some(k))
                    .collect();
                MarginRow {
                    index,
                    run_id: row.run_id.clone(),
                    material: row.material,
                    thickness_mm: row.thickness_mm,
                    tip_mm,
                    stress_mpa,
                    mass_g,
                    tightest,
                    widening,
                }
            })
            .collect();
        DesignMargins { limits, rows }
    }

    fn widening(&self, row: &Candidate, limits: ParetoLimits) -> Widening {
        let p = self.plan;
        let i = usize::from(row.material == "B");
        let v = self.variation.unwrap_or_default();
        let (d, e, f, r) = (
            self.tolerance_mm.unwrap_or_default(),
            v.youngs_pct[i] / 100.,
            v.load_pct / 100.,
            v.density_pct[i] / 100.,
        );
        if d == 0. && e == 0. && f == 0. && (r == 0. || limits.max_mass_g.is_none()) {
            return Widening::Fixed;
        }
        let t = row.thickness_mm;
        let failed = |step: u32| {
            // At zero extra width these ratios are exactly one. Use the
            // verified adverse peaks, never a rounded display or nominal row.
            let k = 1. + f64::from(step) / 100_000.;
            let thin = t - k * d;
            let thick = t + k * d;
            if thin < 0.1
                || thick > 100.
                || 10. * thick > p.span_mm
                || p.youngs_gpa[i] * (1. - k * e) < 0.1
                || p.youngs_gpa[i] * (1. + k * e) > 1000.
                || p.loads_n[0] * (1. - k * f) < 0.001
                || p.loads_n[2] * (1. + k * f) > 10_000.
                || k * r >= 1.
                || !(p.density_kg_m3[i] * (1. + k * r)).is_finite()
            {
                return vec![Constraint::Model];
            }
            let section = (t - d) / thin;
            let load = (1. + k * f) / (1. + f);
            let tip = row.peak_tip_mm * load * section.powi(3) * ((1. - e) / (1. - k * e));
            let stress = row.peak_stress_mpa * load * section.powi(2);
            let mass = row.upper_mass_g() * (thick / (t + d)) * ((1. + k * r) / (1. + r));
            let mut failures = Vec::new();
            if tip > p.span_mm * 0.05 || !mass.is_finite() {
                failures.push(Constraint::Model);
            }
            if tip > limits.max_tip_mm {
                failures.push(Constraint::Tip);
            }
            if stress > limits.max_stress_mpa {
                failures.push(Constraint::Stress);
            }
            if limits.max_mass_g.is_some_and(|cap| mass > cap) {
                failures.push(Constraint::Mass);
            }
            failures
        };
        // Monotone for a linear rectangular beam with a prescribed end force.
        // Grid step: 0.001% relative increase of the original half-widths.
        let (mut pass, mut reject) = (0, 100_001);
        while reject - pass > 1 {
            let mid = (pass + reject) / 2;
            if failed(mid).is_empty() {
                pass = mid;
            } else {
                reject = mid;
            }
        }
        let extra_pct = f64::from(pass) / 1000.;
        if pass == 100_000 {
            Widening::AtLeast { extra_pct }
        } else {
            Widening::Limited {
                extra_pct,
                limited_by: failed(reject),
            }
        }
    }
}
