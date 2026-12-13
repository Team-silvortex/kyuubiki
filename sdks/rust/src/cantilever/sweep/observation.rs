//! Analytical experiment planning for two same-material cantilevers.
//! A thickness measurement certifies a part, not its displacement signal.
use super::{Material, OptimizationRequest, ResultOf, Variation, first, manufacturing, microns};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ObservationRequest {
    pub search: OptimizationRequest,
    pub material: Material,
    /// Absolute error of each tip reading, including quantization.
    pub sensor_nm: u32,
    /// Experiment-only bounds; cannot widen the original design envelope.
    pub load_pct: f64,
    pub youngs_pct: f64,
}

#[derive(Debug, Serialize)]
pub struct ObservationPlan {
    pub input: ObservationRequest,
    /// Widest pair with disjoint thickness readings, or no eligible pair.
    pub pair_nm: Option<[u32; 2]>,
    pub readings: Vec<Observation>,
}

#[derive(Debug, Serialize)]
pub struct Observation {
    pub force_n: f64,
    /// Difference in absolute tip displacements at the nominal setpoints.
    pub nominal_gap_um: f64,
    /// Thin minimum minus thick maximum, before and after sensor errors.
    /// Non-positive values do not certify separation.
    pub min_gap_nm: i64,
    pub reading_gap_nm: i64,
    /// Largest whole-nm error still giving a strictly positive gap.
    pub sensor_limit_nm: Option<u32>,
    /// Minimum combined nominal mass at this force, not the widest pair.
    pub lightest_nm: Option<[u32; 2]>,
    /// Lower bound on the reading gap for that pair, not the widest pair.
    pub lightest_gap_nm: Option<i64>,
}

fn index(material: Material) -> usize {
    usize::from(material == Material::B)
}

impl OptimizationRequest {
    pub fn observation(self, material: Material, sensor_um: f64) -> ResultOf<ObservationRequest> {
        Ok(ObservationRequest {
            search: self,
            material,
            sensor_nm: manufacturing::nm(sensor_um)?,
            load_pct: self.variation.load_pct,
            youngs_pct: self.variation.youngs_pct[index(material)],
        })
    }
}

impl ObservationRequest {
    pub fn estimate(self) -> ResultOf<ObservationPlan> {
        let i = index(self.material);
        let search = self.search;
        let original = search.variation;
        let design = &search.optimize()?.materials[i];
        if self.load_pct > original.load_pct || self.youngs_pct > original.youngs_pct[i] {
            return Err("experiment exceeds the design variation bounds".into());
        }
        let mut experiment = Variation {
            load_pct: self.load_pct,
            ..original
        };
        experiment.youngs_pct[i] = self.youngs_pct;
        let p = search.plan;
        experiment.corner(p)?;
        let mut result = ObservationPlan {
            input: self,
            pair_nm: None,
            readings: Vec::new(),
        };
        let Some(grid) = design
            .assured
            .as_ref()
            .filter(|_| design.distinguishable >= 2)
        else {
            return Ok(result);
        };
        let (thin, thick) = (grid.first_nm, grid.last_nm);
        result.pair_nm = Some([thin, thick]);
        let beam = p.at(microns(p.min_mm)?)?.beams()[i];
        let c = search.capability;
        let f = self.load_pct / 100.;
        let e = self.youngs_pct / 100.;
        for force_n in p.loads_n {
            let tip = |nm: u32, df: f64, de: f64| {
                let mut b = beam;
                b.thickness_mm = f64::from(nm) / 1e6;
                b.young *= 1. + de;
                b.tip(force_n * (1. + df)).abs() * 1e9
            };
            // Independent deviations for each part; never cancel common-looking
            // terms. Round each endpoint outwards before testing contact.
            let lower = tip(thin + c.process_nm, -f, e).floor() as i64;
            let gap = |t| lower - tip(t - c.process_nm, f, -e).ceil() as i64;
            let min_gap_nm = gap(thick);
            let errors = 2 * i64::from(self.sensor_nm);
            // Moving the thin part down improves both separation and mass.
            // With it fixed, both separation tests are monotone in thickness.
            let at = |k| thin + k * c.step_nm;
            let k = first(1, grid.count, |k| {
                let t = at(k);
                t - thin > 2 * (c.process_nm + c.error_nm) && gap(t) > errors
            });
            result.readings.push(Observation {
                force_n,
                nominal_gap_um: (tip(thin, 0., 0.) - tip(thick, 0., 0.)) / 1000.,
                min_gap_nm,
                reading_gap_nm: min_gap_nm - errors,
                sensor_limit_nm: (min_gap_nm > 0).then(|| ((min_gap_nm - 1) / 2) as u32),
                lightest_nm: (k < grid.count).then(|| [thin, at(k)]),
                lightest_gap_nm: (k < grid.count).then(|| gap(at(k)) - errors),
            });
        }
        Ok(result)
    }
}
