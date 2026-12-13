//! Finite stress screen for one proposed station, not a probability or an
//! interval certificate. Only the training prefix is visible to the planner.
use super::super::SpanReadings;
use super::supplement::{Supplement, station};
use super::{JointRequest, ResultOf, SequenceEvidence, SetupBudget, Training, classify};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SupplementStress {
    /// Half-width of simulated readout fluctuation as % of each sensor's
    /// error bound. This is not additional noise on top of that bound.
    pub reading_pct: f64,
    pub setup: SetupBudget,
}

impl SupplementStress {
    pub(super) fn validate(self, limit: SetupBudget) -> ResultOf<()> {
        if !(0.0..=100.).contains(&self.reading_pct)
            || !(0.0..=limit.probe_mm).contains(&self.setup.probe_mm)
            || !(0.0..=limit.span_mm).contains(&self.setup.span_mm)
            || !(0.0..=limit.remount_pct).contains(&self.setup.remount_pct)
        {
            return Err("perturbations must stay within the recorded error budget".into());
        }
        Ok(())
    }
}

#[derive(Debug, Default, Serialize)]
pub struct SupplementStressResult {
    pub cases: u32,
    pub passed: u32,
    pub fit_conflicts: u32,
    pub holdout_conflicts: u32,
    pub below_target: u32,
    /// Lowest identifiable training margin. A conflict is never a pass,
    /// even if every identifiable trial has a large margin.
    pub worst_margin_gpa: Option<f64>,
}

pub(super) struct ForecastModel<'a> {
    pub sample: &'a JointRequest,
    pub data: &'a Training,
    pub rigid: Option<[f64; 2]>,
    pub centre: [f64; 3],
    pub reference: f64,
    pub setup: SetupBudget,
    pub floor: f64,
}

fn ends(half: f64) -> impl Iterator<Item = f64> {
    [half, -half]
        .into_iter()
        .take(if half == 0. { 1 } else { 2 })
}

fn pairs(half: f64) -> impl Iterator<Item = [f64; 2]> {
    ends(half).flat_map(move |p| ends(half).map(move |t| [p, t]))
}

impl ForecastModel<'_> {
    fn valid(&self, row: &SpanReadings, nm: u32, index: usize) -> bool {
        [row.probe_um, row.tips_um].into_iter().all(|u| {
            let mut request = self.sample.gauge_request(row, u);
            request.observation.sensor_nm = nm;
            request.validate_point(index, row.span_mm).is_ok()
        })
    }

    pub(super) fn project(&self, row: &SpanReadings, nm: u32) -> Option<SequenceEvidence> {
        if !self.valid(row, nm, 1) {
            return None;
        }
        let mut area = self.data.area.clone();
        let sensor = f64::from(nm) / 1000.;
        let meter = self.sample.force_error_n;
        if self.setup == SetupBudget::default() {
            area.include(row, self.reference, sensor, meter, 1..2);
        } else if !self
            .setup
            .include(&mut area, row, self.reference, sensor, meter, 1..2)
        {
            return None;
        }
        let fixed = self.rigid.and_then(|r| {
            area.rigid()
                .and_then(|b| super::super::super::repeats::intersect(r, b))
        });
        Some(classify(
            self.sample,
            area.vertices()?.bounds([1., 0., 0.]),
            fixed,
        ))
    }

    pub(super) fn evaluate(
        &self,
        option: Supplement,
        stress: SupplementStress,
        nominal: SequenceEvidence,
    ) -> SupplementStressResult {
        let mut out = SupplementStressResult::default();
        let a = option.fit;
        let mut row = station(a.span_mm, a.probe_pct);
        row.loads_n[1] = a.load_n;
        row.loads_n[2] = option.holdout_n;
        let x = a.span_mm * f64::from(a.probe_pct) / 100.;
        let sensor = f64::from(option.sensor_nm) / 1000.;
        let noise = sensor * stress.reading_pct / 100.;
        let [beam, shift, rotation] = self.centre;
        // The nominal prediction already passed. At zero perturbation the
        // same centre witnesses both loads; still validate the second gauge pair.
        let predict = |l: f64, p: f64, [dt, dr]: [f64; 2]| {
            let l = l / self.reference;
            [p / self.reference, l].map(|z| {
                beam * z * z * (3. * l - z) / 2. + shift * (1. + dt) + rotation * l * z * (1. + dr)
            })
        };
        [row.probe_um[2], row.tips_um[2]] =
            predict(a.span_mm, x, [0.; 2]).map(|v| v * option.holdout_n);
        out.cases = 1;
        out.worst_margin_gpa = nominal.margin_gpa;
        if self.valid(&row, option.sensor_nm, 2) {
            out.passed = 1;
        } else {
            out.holdout_conflicts = 1;
        }
        let b = stress.setup;
        if b == SetupBudget::default() && noise == 0. {
            return out;
        }
        // A station has one geometry and fixture for both loads. Readout
        // errors are independent between gauges AND between the two loads.
        for dl in ends(b.span_mm) {
            for dx in ends(b.probe_mm) {
                for drift in pairs(b.remount_pct / 100.) {
                    let rate = predict(a.span_mm + dl, x + dx, drift);
                    self.station_trials(&mut out, &mut row, option.sensor_nm, rate, noise);
                }
            }
        }
        out
    }

    fn station_trials(
        &self,
        out: &mut SupplementStressResult,
        row: &mut SpanReadings,
        nm: u32,
        [probe, tip]: [f64; 2],
        noise: f64,
    ) {
        let sensor = f64::from(nm) / 1000.;
        let meter = self.sample.force_error_n;
        let trials = if noise > 0. { 4 } else { 1 };
        for [dp, dt] in pairs(noise) {
            out.cases += trials;
            row.probe_um[1] = row.loads_n[1] * probe + dp;
            row.tips_um[1] = row.loads_n[1] * tip + dt;
            let mut exact = self.data.exact.clone();
            exact.include(row, self.reference, sensor, meter, 1..2);
            if !exact.feasible() {
                out.fit_conflicts += trials;
                continue;
            }
            let Some(fit) = self.project(row, nm) else {
                out.fit_conflicts += trials;
                continue;
            };
            if let Some(gap) = fit.margin_gpa {
                out.worst_margin_gpa = Some(out.worst_margin_gpa.map_or(gap, |v| v.min(gap)));
            }
            if !fit.clears(self.floor) {
                out.below_target += trials;
                continue;
            }
            for [dp, dt] in pairs(noise) {
                row.probe_um[2] = row.loads_n[2] * probe + dp;
                row.tips_um[2] = row.loads_n[2] * tip + dt;
                let mut veto = exact.clone();
                veto.include(row, self.reference, sensor, meter, 2..3);
                if self.valid(row, nm, 2) && veto.feasible() {
                    out.passed += 1;
                } else {
                    out.holdout_conflicts += 1;
                }
            }
        }
    }
}
