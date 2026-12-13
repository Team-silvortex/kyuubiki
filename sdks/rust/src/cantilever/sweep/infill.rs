//! Find unsampled nominal thicknesses, not interpolated solver results.
use super::{
    Grid, MAX_STUDIES, ParetoLimits, Plan, ResultOf, Search, Summary, Variation, first, microns,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub(super) const SCHEMA: &str = "kyuubiki.cantilever-sweep/infill-v1";

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InfillRequest {
    /// Original geometry, materials, loads and coarse grid, with the trial limits.
    pub plan: Plan,
    pub variation: Variation,
    pub tolerance_mm: f64,
    pub max_mass_g: Option<f64>,
    /// Sorted original coarse and refined nominal thicknesses (not lower endpoints).
    pub sampled_um: Vec<u32>,
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct InfillPlan {
    pub input: InfillRequest,
    pub points_um: Vec<u32>,
    pub solves: usize,
}

impl Summary {
    pub fn limits(&self) -> ParetoLimits {
        ParetoLimits {
            max_mass_g: self.infill.as_ref().and_then(|p| p.input.max_mass_g),
            ..self.plan.into()
        }
    }

    /// Only propose a supplement for a verified, unsuccessful original search.
    pub fn suggest_infill(&self, limits: ParetoLimits) -> ResultOf<Option<InfillPlan>> {
        if self.infill.is_some() {
            return Err("select the original sweep to plan infill".into());
        }
        if self.pareto(limits)?.feasible > 0 {
            return Ok(None);
        }
        let mut sampled_um = self
            .candidates
            .iter()
            .step_by(2)
            .map(|c| microns(c.thickness_mm))
            .collect::<ResultOf<Vec<_>>>()?;
        sampled_um.sort_unstable();
        let proposal = InfillRequest {
            plan: Plan {
                max_tip_mm: limits.max_tip_mm,
                max_stress_mpa: limits.max_stress_mpa,
                ..self.plan
            },
            variation: self.variation.unwrap_or_default(),
            tolerance_mm: self.tolerance_mm.unwrap_or_default(),
            max_mass_g: limits.max_mass_g,
            sampled_um,
        }
        .preview()?;
        Ok((proposal.solves > 0).then_some(proposal))
    }
}

impl InfillRequest {
    pub fn preview(&self) -> ResultOf<InfillPlan> {
        self.prepare().map(|(plan, _)| plan)
    }

    fn prepare(&self) -> ResultOf<(InfillPlan, Grid)> {
        let p = self.plan;
        let search = Search {
            plan: p,
            adaptive: false,
            tolerance_mm: self.tolerance_mm,
        };
        search.validate_with(self.variation)?;
        let min = microns(p.min_mm)?;
        let max = microns(p.max_mm)?;
        let delta = (self.tolerance_mm * 1000.).round() as u32;
        let seen = &self.sampled_um;
        if self.max_mass_g.is_some_and(|m| !m.is_finite() || m <= 0.)
            || seen.len() > MAX_STUDIES
            || seen.first() != Some(&min)
            || seen.last() != Some(&max)
            || seen.windows(2).any(|w| w[0] >= w[1])
            || (min..=max)
                .step_by(microns(p.step_mm)? as usize)
                .any(|t| seen.binary_search(&t).is_err())
        {
            return Err("invalid infill mass or sampled thickness grid".into());
        }
        let corner = self.variation.corner(p)?;
        let mut points = BTreeSet::new();
        // Along one material axis, mechanics improve monotonically and upper
        // mass increases. Test integer grid points rather than rounding roots.
        for (i, beam) in corner.at(min - delta)?.beams().into_iter().enumerate() {
            let force = corner.loads_n[2];
            let start = first(min, max + 1, |t| {
                let mut b = beam;
                b.thickness_mm = f64::from(t - delta) / 1000.;
                b.tip(force).abs() * 1000. <= p.max_tip_mm
                    && b.stress(force) / 1e6 <= p.max_stress_mpa
            });
            let end = first(start, max + 1, |t| {
                let thick = f64::from(t + delta) / 1000.;
                let mass = p.span_mm * p.width_mm * thick * 1e-6 * corner.density_kg_m3[i];
                self.max_mass_g.is_some_and(|cap| mass > cap)
            });
            let mut fresh = (start..end).filter(|t| seen.binary_search(t).is_err());
            points.extend(fresh.next());
            points.extend(fresh.next_back());
        }
        let mut grid = Grid::empty(search, self.variation)?;
        for &t in &points {
            grid.add(t)?;
        }
        let plan = InfillPlan {
            input: self.clone(),
            points_um: points.into_iter().collect(),
            solves: grid.studies.len() * 6,
        };
        Ok((plan, grid))
    }
}

impl InfillPlan {
    pub(super) fn checked_grid(&self) -> ResultOf<Grid> {
        let (expected, grid) = self.input.prepare()?;
        if self.solves == 0 || expected != *self {
            return Err("empty or mismatched infill proposal".into());
        }
        Ok(grid)
    }

    pub(super) fn apply(&self, summary: &mut Summary) {
        summary.infill = Some(self.clone());
        for row in &mut summary.candidates {
            let mass = row.upper_mass_g();
            row.over_mass = self.input.max_mass_g.is_some_and(|cap| mass > cap);
            // An upper mass cap cannot promote a heavier design.
            row.lightest &= !row.over_mass;
        }
    }
}
