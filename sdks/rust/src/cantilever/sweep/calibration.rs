//! A zero-corrected, through-origin fit on two load levels. Never estimate
//! stiffness from the third level: it is a held-out consistency check.
use super::{Material, ObservationRequest, ResultOf, microns};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReadingSource {
    Simulation,
    Manual,
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TipReadings {
    pub source: ReadingSource,
    pub target_nm: u32,
    pub thickness_mm: f64,
    /// Absolute force meter bound, not variation in commanded load.
    pub force_error_n: f64,
    pub loads_n: [f64; 3],
    /// Positive downward increments after zeroing the fixture.
    pub tips_um: [f64; 3],
}

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CalibrationRequest {
    pub observation: ObservationRequest,
    pub sample: TipReadings,
}

#[derive(Debug, Serialize)]
pub struct Calibration {
    pub input: CalibrationRequest,
    pub original_gpa: f64,
    /// Original material, evaluated at the entered thickness and loads.
    pub original_um: [f64; 3],
    /// None when no common compliance explains both fitting readings.
    pub fit: Option<EffectiveModulus>,
}

#[derive(Debug, Serialize)]
pub struct EffectiveModulus {
    pub effective_gpa: f64,
    pub bounds_gpa: [f64; 2],
    pub change_pct: f64,
    pub predicted_um: f64,
    /// Possible third *readings*, including that reading's sensor error.
    pub holdout_um: [f64; 2],
    pub consistent: bool,
}

// Treat coincident closed bounds as touching despite floating point
// noise in conversion between N, mm, um and GPa.
pub(super) fn below(a: f64, b: f64) -> bool {
    a < b && b - a > 16. * f64::EPSILON * a.abs().max(b.abs())
}

impl TipReadings {
    pub(super) fn compliance(self, i: usize, sensor: f64) -> [f64; 2] {
        let (f, u, a) = (self.loads_n[i], self.tips_um[i], self.force_error_n);
        [(u - sensor) / (f + a), (u + sensor) / (f - a)]
    }
}

pub(super) fn stiffness_factor(p: super::Plan, thickness_mm: f64) -> f64 {
    4. * (p.span_mm / thickness_mm).powi(3) / p.width_mm
}

impl CalibrationRequest {
    pub fn estimate(self) -> ResultOf<Calibration> {
        let obs = self.observation;
        let plan = obs.estimate()?;
        self.for_pair(plan.pair_nm.ok_or("no observable thickness pair")?)
    }

    pub(super) fn validate_specimen(self, pair: [u32; 2]) -> ResultOf<()> {
        let obs = self.observation;
        let s = self.sample;
        if !pair.contains(&s.target_nm) {
            return Err("select an endpoint of the observable thickness pair".into());
        }
        let c = obs.search.capability;
        let t = s.thickness_mm;
        let target = f64::from(s.target_nm) / 1e6;
        let radius = f64::from(c.process_nm + c.error_nm) / 1e6;
        if !(0.1..=100.).contains(&t) || below(t, target - radius) || below(target + radius, t) {
            return Err("thickness reading outside the selected specimen window".into());
        }
        if !s.force_error_n.is_finite() || s.force_error_n < 0. {
            return Err("expected a nonnegative force error bound".into());
        }
        Ok(())
    }

    pub(super) fn validate_point(self, i: usize, span: f64) -> ResultOf<()> {
        let obs = self.observation;
        let error = self.sample.force_error_n;
        let sensor = f64::from(obs.sensor_nm) / 1000.;
        let nominal = obs.search.plan.loads_n[i];
        let f = self.sample.loads_n[i];
        let u = self.sample.tips_um[i];
        let half = nominal * obs.load_pct / 100. + error;
        if !(0.001..=10000.).contains(&(f - error))
            || f + error > 10000.
            || below(f, nominal - half)
            || below(nominal + half, f)
            || !u.is_finite()
            || u <= sensor
            || u + sensor > 50. * span
        {
            return Err("check load alignment, tip magnitude, error bounds and beam domain".into());
        }
        Ok(())
    }

    pub(super) fn validate_readings(self, pair: [u32; 2], span: f64) -> ResultOf<()> {
        self.validate_specimen(pair)?;
        self.validate_series(span)
    }

    pub(super) fn validate_series(self, span: f64) -> ResultOf<()> {
        if !self.sample.loads_n.windows(2).all(|w| w[0] < w[1]) {
            return Err("expected increasing loads and a nonnegative error bound".into());
        }
        for i in 0..3 {
            self.validate_point(i, span)?;
        }
        Ok(())
    }

    pub(super) fn for_pair(self, pair: [u32; 2]) -> ResultOf<Calibration> {
        let obs = self.observation;
        let p = obs.search.plan;
        self.validate_readings(pair, p.span_mm)?;
        let s = self.sample;
        let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
        let t = s.thickness_mm;
        let error = s.force_error_n;
        let sensor = f64::from(obs.sensor_nm) / 1000.;
        let i = usize::from(obs.material == Material::B);
        let mut beam = p.at(microns(p.min_mm)?)?.beams()[i];
        beam.thickness_mm = t;
        let original_gpa = p.youngs_gpa[i];
        let mut result = Calibration {
            input: self,
            original_gpa,
            original_um: s.loads_n.map(|f| beam.tip(f).abs() * 1e6),
            fit: None,
        };
        let [f1, f2, f3] = s.loads_n;
        let [u1, u2, u3] = s.tips_um;
        // One physical specimen: intersect u/F before propagating its one
        // shared thickness. Independent thicknesses could hide nonlinearity.
        let [a, b] = s.compliance(0, sensor);
        let [c, d] = s.compliance(1, sensor);
        let lo = a.max(c);
        let hi = b.min(d);
        if below(hi, lo) {
            return Ok(result);
        }
        let hi = hi.max(lo);
        let slope = ((f1 * u1 + f2 * u2) / (f1 * f1 + f2 * f2)).clamp(lo, hi);
        // N, mm, um -> GPa. Gauge uncertainty enters E once and cancels
        // for a prediction on this same specimen at the third load.
        let modulus = |t, compliance: f64| stiffness_factor(p, t) / compliance;
        let effective_gpa = modulus(t, slope);
        let bounds_gpa = [modulus(t + gauge, hi), modulus(t - gauge, lo)];
        let change_pct = (effective_gpa / original_gpa - 1.) * 100.;
        if !bounds_gpa.iter().all(|e| e.is_finite() && *e > 0.) || !change_pct.is_finite() {
            return Err("effective modulus outside numeric range".into());
        }
        let holdout_um = [lo * (f3 - error) - sensor, hi * (f3 + error) + sensor];
        result.fit = Some(EffectiveModulus {
            effective_gpa,
            bounds_gpa,
            change_pct,
            predicted_um: slope * f3,
            holdout_um,
            consistent: !below(u3, holdout_um[0]) && !below(holdout_um[1], u3),
        });
        Ok(result)
    }
}
