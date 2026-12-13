//! Check a still-mounted specimen after an interruption. These observations
//! test continuity only: they are never used to tighten the material fit.
use super::{ReadingSource, ResultOf, SequenceReading, SequentialStudy};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum BaselineReading {
    ChangedMount,
    /// Unloaded readings before and after reloading, relative to the original
    /// zero. Order is interior probe, tip. Loaded values have NOT been re-zeroed.
    SameMount {
        before_um: [f64; 2],
        loaded: SequenceReading,
        after_um: [f64; 2],
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BaselineSubmission {
    pub revision: String,
    pub after_step: usize,
    pub baseline: BaselineReading,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BaselineVerdict {
    Compatible,
    Rezero,
    Inconclusive,
    Remount,
}

#[derive(Debug, Serialize)]
pub struct BaselineReceipt {
    pub after_step: usize,
    pub baseline: BaselineReading,
    pub verdict: BaselineVerdict,
    pub cost: u64,
    pub spent: u64,
    /// Change from the previous reading at the measured force, after
    /// subtracting the midpoint of the two observed zeros. Not a fit input.
    pub residual_um: Option<[f64; 2]>,
}

#[derive(Debug, Serialize)]
pub struct BaselineGate {
    pub after_step: usize,
    pub cost: u64,
    pub reserve: u64,
    pub shortfall: u64,
    pub remount: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart: Option<super::batch::BatchPlan>,
}

fn exceeds(a: f64, b: f64) -> bool {
    a - b > 32. * f64::EPSILON * a.abs().max(b.abs()).max(1.)
}

impl SequentialStudy {
    pub(super) fn baseline_gate(&self, receipts: &[BaselineReceipt]) -> Option<BaselineGate> {
        let r = &self.report;
        let next = r.next?;
        let last = &r.history.last()?.action;
        if self.samples[0].source != ReadingSource::Manual
            || next.target_nm != last.target_nm
            || next.span_mm != last.span_mm
        {
            return None;
        }
        let i = usize::from(next.target_nm != self.samples[0].target_nm);
        let other = if i == 0 { 2 } else { 0 };
        let mounts = 1usize.saturating_sub(r.evidence[i].checked_spans) + other;
        let step = self.step_cost();
        // Never consume money reserved for fitting and independent checks.
        let reserve = u64::from(4 - next.level) * step
            + mounts as u64 * (u64::from(self.costs.mount) + 2 * step);
        let cost = step + 4 * u64::from(self.costs.reading);
        Some(BaselineGate {
            after_step: r.history.len(),
            cost,
            reserve,
            shortfall: (cost + reserve).saturating_sub(r.remaining),
            remount: receipts.last().is_some_and(|c| {
                c.after_step == r.history.len() && c.verdict == BaselineVerdict::Remount
            }),
            restart: self.restart_plan(receipts),
        })
    }

    pub(super) fn recheck(
        &mut self,
        receipts: &mut Vec<BaselineReceipt>,
        entry: &BaselineSubmission,
    ) -> ResultOf<()> {
        let gate = self
            .baseline_gate(receipts)
            .ok_or("no unfinished manual mount")?;
        if gate.remount || gate.after_step != entry.after_step || receipts.len() >= 64 {
            return Err("cannot recheck this mount".into());
        }
        let (verdict, residual_um, cost) = match entry.baseline {
            BaselineReading::ChangedMount => (BaselineVerdict::Remount, None, 0),
            BaselineReading::SameMount {
                before_um,
                loaded,
                after_um,
            } => {
                if gate.shortfall != 0 {
                    return Err("insufficient budget for continuity check".into());
                }
                let last = self.report.history.last().unwrap();
                let i = usize::from(self.samples[0].target_nm != last.action.target_nm);
                let meter = self.samples[i].force_error_n;
                let sensor = self.sensors[i].um(&self.samples[i], last.action.span_mm);
                let (status, residual) = compare(
                    last.reading,
                    before_um,
                    loaded,
                    after_um,
                    sensor,
                    meter,
                    last.action.span_mm,
                )?;
                (status, Some(residual), gate.cost)
            }
        };
        self.report.remaining -= cost;
        self.report.spent += cost;
        receipts.push(BaselineReceipt {
            after_step: gate.after_step,
            baseline: entry.baseline,
            verdict,
            cost,
            spent: self.report.spent,
            residual_um,
        });
        Ok(())
    }
}

fn compare(
    original: SequenceReading,
    before: [f64; 2],
    loaded: SequenceReading,
    after: [f64; 2],
    sensor: f64,
    meter: f64,
    span: f64,
) -> ResultOf<(BaselineVerdict, [f64; 2])> {
    use BaselineVerdict::*;
    let raw = [loaded.probe_um, loaded.tip_um];
    let old = [original.probe_um, original.tip_um];
    let f = loaded.force_n;
    let f0 = original.force_n;
    if !(0.001..=10000.).contains(&(f - meter))
        || f + meter > 10000.
        || before
            .into_iter()
            .chain(after)
            .chain(raw)
            .any(|v| !v.is_finite() || v.abs() > 50. * span)
    {
        return Err("invalid reference force or gauge range".into());
    }
    let mut unstable = exceeds((f - f0).abs(), 2. * meter);
    let mut shifted = false;
    let mut residual = [0.; 2];
    // The same true force ratio must explain BOTH channels. Intersect
    // [Fnew/Fold] with each zero-corrected displacement ratio interval.
    let mut lo = (f - meter) / (f0 + meter);
    let mut hi = (f + meter) / (f0 - meter);
    for i in 0..2 {
        let excursion = (after[i] - before[i]).abs();
        unstable |= exceeds(excursion, 2. * sensor);
        shifted |= exceeds(before[i].abs().max(after[i].abs()), sensor);
        let u = raw[i] - (before[i] + after[i]) * 0.5;
        residual[i] = u - old[i] * (f / f0);
        // Loaded sensor error plus the envelope of the two unloaded zeros.
        let radius = 2. * sensor + 0.5 * excursion;
        unstable |= u <= radius;
        lo = lo.max((u - radius) / (old[i] + sensor));
        hi = hi.min((u + radius) / (old[i] - sensor));
    }
    let verdict = if unstable {
        Inconclusive
    } else if exceeds(lo, hi) {
        Remount
    } else if shifted {
        Rezero
    } else {
        Compatible
    };
    Ok((verdict, residual))
}
