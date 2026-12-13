//! Independent bounded deviations for the rectangular end-loaded beam, without
//! self-weight. The mechanical and maximum-mass corners are different.
use super::{Parameters, Plan, ResultOf, Summary, VerifiedRun, evaluate_grid, microns, screening};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Search {
    pub plan: Plan,
    pub adaptive: bool,
    /// Absolute half-width in mm, not a percentage. Zero keeps the original sweep.
    #[serde(default)]
    pub tolerance_mm: f64,
}

impl Search {
    pub fn validate(&self) -> ResultOf<()> {
        Grid::new(*self).map(|_| ())
    }

    pub fn validate_with(&self, variation: Variation) -> ResultOf<()> {
        Grid::bounded(*self, variation).map(|_| ())
    }

    pub(super) fn intent(&self, agent: &str, variation: Variation) -> serde_json::Value {
        if variation != Variation::default() {
            serde_json::json!({
                "schema":"kyuubiki.cantilever-sweep/bounded-v1", "agent_id":agent,
                "plan":self.plan, "adaptive": self.adaptive, "tolerance_mm": self.tolerance_mm,
                "variation":variation
            })
        } else if self.tolerance_mm == 0. {
            serde_json::json!({
                "schema":if self.adaptive { super::ADAPTIVE } else { super::SCHEMA },
                "agent_id":agent, "plan":self.plan
            })
        } else {
            serde_json::json!({
                "schema":super::TOLERANCED, "agent_id":agent, "plan":self.plan,
                "adaptive": self.adaptive, "tolerance_mm": self.tolerance_mm
            })
        }
    }
}

/// Symmetric half-widths in percent, not standard deviations. Material arrays
/// follow A/B order. The load factor applies to all three point loads.
#[derive(Clone, Copy, Debug, Default, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Variation {
    pub youngs_pct: [f64; 2],
    pub density_pct: [f64; 2],
    pub load_pct: f64,
}

impl Variation {
    pub(super) fn corner(self, plan: Plan) -> ResultOf<Plan> {
        let range = |x: f64, pct: f64| -> ResultOf<(f64, f64)> {
            if !(0.0..100.0).contains(&pct) {
                return Err("variation must be in [0, 100) percent".into());
            }
            let (lo, hi) = (x * (1. - pct / 100.), x * (1. + pct / 100.));
            if lo <= 0. || !hi.is_finite() || (pct > 0. && (lo >= x || hi <= x)) {
                return Err("variation endpoints outside numeric range".into());
            }
            Ok((lo, hi))
        };
        let mut corner = plan;
        for i in 0..2 {
            let (soft, stiff) = range(plan.youngs_gpa[i], self.youngs_pct[i])?;
            if soft < 0.1 || stiff > 1000. {
                return Err("modulus bounds outside the study range".into());
            }
            corner.youngs_gpa[i] = soft;
            corner.density_kg_m3[i] = range(plan.density_kg_m3[i], self.density_pct[i])?.1;
        }
        for load in &mut corner.loads_n {
            let (lo, hi) = range(*load, self.load_pct)?;
            if lo < 0.001 || hi > 10000. {
                return Err("load bounds outside the study range".into());
            }
            *load = hi;
        }
        Ok(corner)
    }
}

#[derive(Clone, Serialize)]
pub struct Envelope {
    pub lower_run_id: String,
    pub lower_mm: f64,
    pub nominal_tip_mm: f64,
    pub nominal_stress_mpa: f64,
    pub max_mass_g: f64,
}

// Reuse a receipt only for identical solver inputs. Density affects mass,
// but not this solver's stiffness or loading.
pub(super) struct Grid {
    search: Search,
    variation: Variation,
    corner: Plan,
    delta: u32,
    pub studies: Vec<Parameters>,
    indices: Vec<(usize, usize)>,
}

impl Grid {
    pub fn new(search: Search) -> ResultOf<Self> {
        Self::bounded(search, Variation::default())
    }

    pub fn bounded(search: Search, variation: Variation) -> ResultOf<Self> {
        let mut grid = Self::empty(search, variation)?;
        for p in search.plan.studies()? {
            grid.add(microns(p.thickness_mm[0])?)?;
        }
        Ok(grid)
    }

    pub(super) fn empty(search: Search, variation: Variation) -> ResultOf<Self> {
        let delta = if search.tolerance_mm == 0. {
            0
        } else {
            microns(search.tolerance_mm)?
        };
        Ok(Self {
            search,
            variation,
            corner: variation.corner(search.plan)?,
            delta,
            studies: Vec::new(),
            indices: Vec::new(),
        })
    }

    fn ensure(&mut self, p: Parameters) -> usize {
        if let Some(index) = self.studies.iter().position(|study| *study == p) {
            return index;
        }
        self.studies.push(p);
        self.studies.len() - 1
    }

    pub fn add(&mut self, t: u32) -> ResultOf<()> {
        let thin = t
            .checked_sub(self.delta)
            .ok_or("tolerance exceeds thickness")?;
        // Both endpoints must remain within the validated beam model even
        // though the upper endpoint only requires the volume calculation.
        self.corner.at(t + self.delta)?;
        let nominal = self.ensure(self.search.plan.at(t)?);
        let lower = self.ensure(self.corner.at(thin)?);
        self.indices.push((nominal, lower));
        Ok(())
    }

    pub fn evaluate(&self, agent: &str, runs: &[VerifiedRun]) -> ResultOf<Summary> {
        let plan = self.search.plan;
        let mut summary = evaluate_grid(plan, agent, runs, &self.studies)?;
        if self.variation != Variation::default() {
            summary.variation = Some(self.variation);
        }
        if self.delta == 0 && summary.variation.is_none() {
            return Ok(summary);
        }
        let physical = std::mem::take(&mut summary.candidates);
        let mut checks = Vec::new();
        for &(nominal, lower) in &self.indices {
            for material in 0..2 {
                let mut row = physical[nominal * 2 + material].clone();
                let thin = &physical[lower * 2 + material];
                // Stress is independent of E, but the two solver readings
                // can differ by roundoff. Keep the larger verified value.
                if thin.peak_tip_mm < row.peak_tip_mm
                    || (thin.peak_stress_mpa < row.peak_stress_mpa
                        && (self.delta != 0 || self.variation.load_pct != 0.))
                {
                    return Err("inconsistent lower thickness response".into());
                }
                let upper = (microns(row.thickness_mm)? + self.delta) as f64 / 1000.;
                let max_mass_g = plan.span_mm
                    * plan.width_mm
                    * upper
                    * 1e-6
                    * self.corner.density_kg_m3[material];
                row.envelope = Some(Envelope {
                    lower_run_id: thin.run_id.clone(),
                    lower_mm: thin.thickness_mm,
                    nominal_tip_mm: row.peak_tip_mm,
                    nominal_stress_mpa: row.peak_stress_mpa,
                    max_mass_g,
                });
                row.peak_tip_mm = thin.peak_tip_mm;
                row.peak_stress_mpa = row.peak_stress_mpa.max(thin.peak_stress_mpa);
                row.over_tip |= thin.over_tip;
                row.over_stress |= thin.over_stress;
                checks.push(screening::Verdict {
                    job_id: row.run_id.clone(),
                    over_tip: row.over_tip,
                    over_stress: row.over_stress,
                    mass_g: Some(max_mass_g),
                    lightest: false,
                });
                summary.candidates.push(row);
            }
        }
        screening::rank(&mut checks);
        for (row, verdict) in summary.candidates.iter_mut().zip(checks) {
            row.lightest = verdict.lightest;
        }
        summary.tolerance_mm = (self.delta != 0).then_some(self.search.tolerance_mm);
        Ok(summary)
    }
}
