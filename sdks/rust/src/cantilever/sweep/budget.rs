//! Independent inverse limits for the guided, force-controlled rectangular beam.
//! These are analytical estimates, never new solver receipts or a joint design.
use super::{Plan, ResultOf, Search, Summary, Variation, microns};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum Material {
    A,
    B,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BudgetRequest {
    pub plan: Plan,
    pub material: Material,
    pub thickness_mm: f64,
    pub tolerance_mm: f64,
    pub variation: Variation,
    /// Optional upper mass including positive thickness and density deviations.
    pub max_mass_g: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Constraint {
    Tip,
    Stress,
    Mass,
    Model,
}

#[derive(Debug, Serialize)]
pub struct Boundary {
    pub current: f64,
    /// None means even the most favorable admissible value is insufficient.
    pub limit: Option<f64>,
    /// Violations at the adjacent rejected step, or at the most favorable
    /// endpoint if infeasible. Model also denotes the guided domain boundary.
    pub limited_by: Vec<Constraint>,
}

#[derive(Debug, Serialize)]
pub struct Budget {
    pub request: BudgetRequest,
    pub max_tolerance_mm: Boundary,
    /// Minimum actual modulus, not a nominal value before variation.
    pub min_youngs_gpa: Boundary,
    /// Maximum actual individual point load, including any overload.
    pub max_force_n: Boundary,
}

// Search in order of increasing adversity. Never round a continuous root
// onto the unsafe side of the micrometre, MPa or millinewton grid.
fn boundary(
    current: f64,
    first: u32,
    last: u32,
    check: impl Fn(u32) -> Vec<Constraint>,
) -> Boundary {
    let at = |index: u32| {
        if last < first {
            first - index
        } else {
            first + index
        }
    };
    let count = first.abs_diff(last) + 1;
    let (mut lo, mut hi) = (0, count);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if check(at(mid)).is_empty() {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    Boundary {
        current,
        limit: (lo > 0).then(|| f64::from(at(lo - 1)) / 1000.),
        limited_by: if lo == count {
            vec![Constraint::Model]
        } else {
            check(at(lo))
        },
    }
}

impl Summary {
    /// Select by candidate index, since A and B share a six-case run ID.
    pub fn budget_request(&self, index: usize) -> ResultOf<BudgetRequest> {
        let row = self.candidates.get(index).ok_or("missing candidate")?;
        Ok(BudgetRequest {
            plan: self.plan,
            thickness_mm: row.thickness_mm,
            material: match row.material {
                "A" => Material::A,
                "B" => Material::B,
                _ => return Err("unknown material".into()),
            },
            tolerance_mm: self.tolerance_mm.unwrap_or_default(),
            variation: self.variation.unwrap_or_default(),
            max_mass_g: self.limits().max_mass_g,
        })
    }
}

impl BudgetRequest {
    /// Keep every other parameter at its adverse endpoint. Do not substitute
    /// all three returned limits into a design at the same time.
    pub fn estimate(self) -> ResultOf<Budget> {
        let p = self.plan;
        if self.max_mass_g.is_some_and(|g| !g.is_finite() || g <= 0.) {
            return Err("mass limit must be positive and finite".into());
        }
        let t = microns(self.thickness_mm)?;
        if !(p.min_mm..=p.max_mm).contains(&self.thickness_mm) {
            return Err("thickness outside the sweep".into());
        }
        Search {
            plan: p,
            adaptive: false,
            tolerance_mm: self.tolerance_mm,
        }
        .validate_with(self.variation)?;
        let corner = self.variation.corner(p)?;
        let delta = (self.tolerance_mm * 1000.).round() as u32;
        let i = match self.material {
            Material::A => 0,
            Material::B => 1,
        };
        let beam = corner.at(t - delta)?.beams()[i];
        let e_min = corner.youngs_gpa[i];
        let f_max = corner.loads_n[2];
        let check = |d: u32, e: f64, f: f64| {
            let thick = f64::from(t + d) / 1000.;
            let mut b = beam;
            b.thickness_mm = f64::from(t - d) / 1000.;
            b.young = e * 1e9;
            let tip = b.tip(f).abs();
            let mass = p.span_mm * p.width_mm * thick * 1e-6 * corner.density_kg_m3[i];
            let mut failed = Vec::new();
            if thick > 100. || p.span_mm < 10. * thick || tip > 0.05 * b.span {
                failed.push(Constraint::Model);
            }
            if tip * 1000. > p.max_tip_mm {
                failed.push(Constraint::Tip);
            }
            if b.stress(f) / 1e6 > p.max_stress_mpa {
                failed.push(Constraint::Stress);
            }
            if !mass.is_finite() || self.max_mass_g.is_some_and(|cap| mass > cap) {
                failed.push(Constraint::Mass);
            }
            failed
        };
        Ok(Budget {
            request: self,
            max_tolerance_mm: boundary(self.tolerance_mm, 0, t - 100, |d| check(d, e_min, f_max)),
            min_youngs_gpa: boundary(e_min, 1_000_000, 100, |e| {
                check(delta, f64::from(e) / 1000., f_max)
            }),
            max_force_n: boundary(f_max, 1, 10_000_000, |f| {
                check(delta, e_min, f64::from(f) / 1000.)
            }),
        })
    }
}
