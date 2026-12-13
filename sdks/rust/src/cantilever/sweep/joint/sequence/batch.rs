//! A batch boundary changes fixture parameters, never the specimen. Only
//! fully checked stations from a closed batch may constrain a later batch.
use super::super::region::Vertices;
use super::{
    JointRequest, Region, ResultOf, SequenceAction, SequenceReading, SequentialStudy,
    baseline::{BaselineReceipt, BaselineVerdict},
};
use serde::{Deserialize, Serialize};

pub(super) const MAX_RESTARTS: usize = 8;
type Band = [f64; 2];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RemountSubmission {
    pub revision: String,
    pub after_step: usize,
    /// Explicit confirmation, not an ordinary reading for the old mount.
    pub restart: SequenceAction,
    pub reading: SequenceReading,
}

#[derive(Debug, Serialize)]
pub struct BatchPlan {
    pub batch: usize,
    pub retained: usize,
    pub excluded: usize,
    pub reserve: u64,
    pub shortfall: u64,
    pub first: Option<SequenceAction>,
}

#[derive(Debug, Clone, Serialize)]
pub struct BatchEstimate {
    pub target_nm: u32,
    pub batch: usize,
    pub first_step: usize,
    /// Formal readings only, including independent checks. The last
    /// 'excluded' readings remain in the ledger but enter neither fit.
    pub included: usize,
    pub excluded: usize,
    pub reference_mm: f64,
    pub translation_um_per_n: Option<Band>,
    pub rotation_tip_um_per_n: Option<Band>,
}

impl BatchEstimate {
    fn from_sample(s: &JointRequest, batch: usize, last: usize, closed: bool) -> Self {
        let mut included = 0;
        let mut excluded = 0;
        for row in &s.spans {
            let n = row.loads_n.iter().filter(|&&v| v > 0.).count();
            if closed && row.loads_n[2] == 0. {
                excluded += n;
            } else {
                included += n;
            }
        }
        Self {
            target_nm: s.target_nm,
            batch,
            first_step: last + 1 - included - excluded,
            included,
            excluded,
            reference_mm: s.spans.last().unwrap().span_mm,
            translation_um_per_n: None,
            rotation_tip_um_per_n: None,
        }
    }

    pub(super) fn fixture(&mut self, points: &Vertices) {
        self.translation_um_per_n = Some(points.bounds([0., 1., 0.]));
        self.rotation_tip_um_per_n = Some(points.bounds([0., 0., 1.]));
    }
}

pub(super) struct ClosedBatch {
    estimate: BatchEstimate,
    pub(super) projection: Option<Projection>,
}

// At fixed thickness the only shared unknown is beam compliance at
// reference_mm. A convex region projects to an interval on this axis.
// Intersect these before converting to E, so thickness uncertainty is
// applied once. Keep the holdout projection separate and veto-only.
pub(super) struct Projection {
    pub(super) area: Region,
    pub(super) training: Band,
    pub(super) rigid: Option<Band>,
    pub(super) nominal: Band,
    pub(super) checked: Band,
}

pub(super) fn restrict(region: &mut Region, [lo, hi]: Band) {
    region.cut([1., 0., 0.], hi);
    region.cut([-1., 0., 0.], -lo);
}

pub(super) fn estimates(
    closed: &[ClosedBatch],
    s: &JointRequest,
    last: usize,
) -> Vec<BatchEstimate> {
    if closed.is_empty() {
        return Vec::new();
    }
    let mut rows: Vec<_> = closed.iter().map(|b| b.estimate.clone()).collect();
    rows.push(BatchEstimate::from_sample(s, rows.len() + 1, last, false));
    rows
}

impl SequentialStudy {
    fn freeze(&self, beam: usize) -> ResultOf<ClosedBatch> {
        let s = &self.samples[beam];
        let estimate = BatchEstimate::from_sample(
            s,
            self.closed[beam].len() + 1,
            self.report.history.len(),
            true,
        );
        if estimate.included == 0 {
            return Ok(ClosedBatch {
                estimate,
                projection: None,
            });
        }
        let super::Training {
            area, mut exact, ..
        } = super::training(s, self.setup, true, &self.sensors[beam])
            .ok_or("invalid prior batch")?;
        let project = |region: &Region| {
            region
                .vertices()
                .map(|v| v.bounds([1., 0., 0.]))
                .ok_or("no admissible prior batch")
        };
        let nominal = project(&exact)?;
        super::add_checks(&mut exact, s, &self.sensors[beam]);
        let projection = Some(Projection {
            nominal,
            checked: project(&exact)?,
            training: project(&area)?,
            rigid: area.rigid(),
            area,
        });
        Ok(ClosedBatch {
            estimate,
            projection,
        })
    }

    pub(super) fn restart_plan(&self, checks: &[BaselineReceipt]) -> Option<BatchPlan> {
        let r = &self.report;
        let last = checks.last()?;
        if last.verdict != BaselineVerdict::Remount
            || last.after_step != r.history.len()
            || self.closed.iter().map(Vec::len).sum::<usize>() >= MAX_RESTARTS
        {
            return None;
        }
        let beam = usize::from(r.next?.target_nm != self.samples[0].target_nm);
        let s = &self.samples[beam];
        let closed = &self.closed[beam];
        let old = BatchEstimate::from_sample(s, closed.len() + 1, r.history.len(), true);
        // Do not reuse the old fixture's validation to waive the new
        // fixture's two independent stations. Rental has already been paid.
        let mount = u64::from(self.costs.mount);
        let step = self.step_cost();
        let reserve = (if beam == 0 { 4 } else { 2 }) * (mount + 2 * step);
        let level = if r.remaining >= reserve + step { 1 } else { 2 };
        Some(BatchPlan {
            batch: old.batch + 1,
            retained: old.included + closed.iter().map(|b| b.estimate.included).sum::<usize>(),
            excluded: old.excluded + closed.iter().map(|b| b.estimate.excluded).sum::<usize>(),
            reserve,
            shortfall: reserve.saturating_sub(r.remaining),
            first: (r.remaining >= reserve)
                .then(|| self.action(beam, old.reference_mm, level, mount)),
        })
    }

    pub(super) fn restart(
        &mut self,
        checks: &[BaselineReceipt],
        entry: &RemountSubmission,
    ) -> ResultOf<()> {
        if entry.after_step != self.report.history.len()
            || self.restart_plan(checks).and_then(|p| p.first) != Some(entry.restart)
        {
            return Err("no matching new batch".into());
        }
        let beam = usize::from(entry.restart.target_nm != self.samples[0].target_nm);
        let previous = self.freeze(beam)?;
        self.closed[beam].push(previous);
        self.sensors[beam].0.clear();
        for row in &mut self.samples[beam].spans {
            row.loads_n = [0.; 3];
            row.probe_um = [0.; 3];
            row.tips_um = [0.; 3];
        }
        self.report.next = Some(entry.restart);
        self.observe(entry.restart, entry.reading)
    }
}
