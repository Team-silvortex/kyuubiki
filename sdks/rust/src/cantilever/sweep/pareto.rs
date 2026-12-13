//! Trade-offs among sampled material/thickness pairs, never interpolated designs.
use super::{Candidate, Plan, ResultOf, Summary};
use serde::Serialize;

#[derive(Clone, Copy, Debug, Serialize)]
pub struct ParetoLimits {
    pub max_tip_mm: f64,
    pub max_stress_mpa: f64,
    pub max_mass_g: Option<f64>,
}

impl From<Plan> for ParetoLimits {
    fn from(plan: Plan) -> Self {
        Self {
            max_tip_mm: plan.max_tip_mm,
            max_stress_mpa: plan.max_stress_mpa,
            max_mass_g: None,
        }
    }
}

#[derive(Debug, Serialize)]
pub struct TradePoint<'a> {
    /// Index in Summary::candidates, also usable with Summary::budget_request.
    pub index: usize,
    pub run_id: &'a str,
    pub lower_run_id: Option<&'a str>,
    pub material: &'static str,
    pub thickness_mm: f64,
    pub max_mass_g: f64,
    pub peak_tip_mm: f64,
    pub peak_stress_mpa: f64,
}

#[derive(Debug, Serialize)]
pub struct Frontier<'a> {
    pub agent_id: &'a str,
    pub limits: ParetoLimits,
    pub total: usize,
    pub feasible: usize,
    /// Sorted by increasing upper mass, then displacement, stress and index.
    pub points: Vec<TradePoint<'a>>,
}

impl Candidate {
    fn objectives(&self) -> [f64; 3] {
        [self.upper_mass_g(), self.peak_tip_mm, self.peak_stress_mpa]
    }
}

impl Summary {
    /// Original indices on the unconstrained frontier in receipt order. Every
    /// dominator of a feasible point also satisfies all three upper bounds,
    /// so interactive clients can filter this set without re-solving the beam.
    pub fn nondominated_indices(&self) -> Vec<usize> {
        let scores: Vec<_> = self.candidates.iter().map(Candidate::objectives).collect();
        (0..scores.len())
            .filter(|&i| {
                let current = scores[i];
                !scores.iter().any(|&other| {
                    other != current && (0..3).all(|axis| other[axis] <= current[axis])
                })
            })
            .collect()
    }

    /// Re-screen the verified grid at full precision. Original flags and the
    /// original lightest design describe the old limits and are not reused.
    pub fn pareto(&self, limits: ParetoLimits) -> ResultOf<Frontier<'_>> {
        let finite = |v: f64| v.is_finite() && v > 0.;
        if ![limits.max_tip_mm, limits.max_stress_mpa]
            .into_iter()
            .chain(limits.max_mass_g)
            .all(finite)
        {
            return Err("positive finite Pareto limits required".into());
        }
        if self.candidates.is_empty()
            || self
                .candidates
                .iter()
                .any(|r| !r.objectives().into_iter().all(finite))
        {
            return Err("missing or invalid sweep objectives".into());
        }
        let feasible = |row: &Candidate| {
            let [mass, tip, stress] = row.objectives();
            tip <= limits.max_tip_mm
                && stress <= limits.max_stress_mpa
                && limits.max_mass_g.is_none_or(|max| mass <= max)
        };
        let mut points = Vec::new();
        for index in self.nondominated_indices() {
            let row = &self.candidates[index];
            if feasible(row) {
                let [max_mass_g, peak_tip_mm, peak_stress_mpa] = row.objectives();
                points.push(TradePoint {
                    index,
                    run_id: &row.run_id,
                    lower_run_id: row.envelope.as_ref().map(|e| e.lower_run_id.as_str()),
                    material: row.material,
                    thickness_mm: row.thickness_mm,
                    max_mass_g,
                    peak_tip_mm,
                    peak_stress_mpa,
                });
            }
        }
        points.sort_by(|a, b| {
            a.max_mass_g
                .total_cmp(&b.max_mass_g)
                .then_with(|| a.peak_tip_mm.total_cmp(&b.peak_tip_mm))
                .then_with(|| a.peak_stress_mpa.total_cmp(&b.peak_stress_mpa))
        });
        Ok(Frontier {
            agent_id: &self.agent_id,
            limits,
            total: self.candidates.len(),
            feasible: self.candidates.iter().filter(|r| feasible(r)).count(),
            points,
        })
    }
}
