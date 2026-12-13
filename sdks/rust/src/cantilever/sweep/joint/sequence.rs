//! Online, bounded-cost cantilever study. Only the replay adapter has access
//! to archived measurements. One acquisition = both gauges at one force.
use super::{
    JointFinding, JointRequest, Material, ReadingSource, Region, ResultOf, SetupBudget, below,
    precision::validate_layout_pair,
    region::slopes,
    resources::{ResourceCosts, ResourceRequest, SensorQuote},
    stiffness_factor,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SequenceState {
    Next,
    Complete,
    BudgetStop,
    Exhausted,
    CheckFit,
    CheckHoldout,
}

pub(crate) mod baseline;
pub(crate) mod batch;
pub(crate) mod log;
pub(crate) mod stress;
pub(crate) mod supplement;

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SequenceAction {
    pub target_nm: u32,
    pub span_mm: f64,
    pub probe_pct: u8,
    /// 1 and 2 fit; 3 independently vetoes but cannot improve the fit.
    pub level: u8,
    pub load_n: f64,
    pub cost: u64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SequenceReading {
    pub force_n: f64,
    pub probe_um: f64,
    pub tip_um: f64,
}

#[derive(Debug, Clone, Copy, Default, Serialize)]
pub struct SequenceEvidence {
    pub checked_spans: usize,
    pub modulus_gpa: Option<[f64; 2]>,
    pub margin_gpa: Option<f64>,
    pub finding: Option<JointFinding>,
    pub passed: bool,
}

#[derive(Debug, Serialize)]
pub struct SequenceStep {
    pub action: SequenceAction,
    pub reading: SequenceReading,
    pub spent: u64,
    pub evidence: SequenceEvidence,
}

#[derive(Debug, Serialize)]
pub struct SequenceReport {
    pub instrument: SensorQuote,
    pub limit: u32,
    pub min_margin_gpa: f64,
    pub state: SequenceState,
    pub spent: u64,
    pub remaining: u64,
    /// Extra units needed to fund the next mandatory block, not a promise
    /// of success: later evidence may require further spans.
    pub shortfall: u64,
    pub next: Option<SequenceAction>,
    pub history: Vec<SequenceStep>,
    /// Thin, then thick.
    pub evidence: [SequenceEvidence; 2],
    /// Only for specimens split into multiple independent fixture batches.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub batches: Vec<batch::BatchEstimate>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub supplements: Vec<supplement::SupplementReceipt>,
}

pub struct SequentialStudy {
    samples: [JointRequest; 2],
    setup: SetupBudget,
    costs: ResourceCosts,
    report: SequenceReport,
    closed: [Vec<batch::ClosedBatch>; 2],
    sensors: [StationSensors; 2],
}

// Upgrading an instrument cannot improve observations already on disk.
#[derive(Default)]
struct StationSensors(Vec<(f64, u32)>);

impl StationSensors {
    fn nm(&self, s: &JointRequest, span: f64) -> u32 {
        self.0
            .iter()
            .find(|e| e.0 == span)
            .map_or(s.observation.sensor_nm, |e| e.1)
    }

    fn um(&self, s: &JointRequest, span: f64) -> f64 {
        f64::from(self.nm(s, span)) / 1000.
    }
}

struct Fit {
    evidence: SequenceEvidence,
    sufficient: bool,
    next_span: Option<f64>,
    problem: Option<SequenceState>,
}

struct Training {
    area: Region,
    exact: Region,
    acquired: usize,
    held: usize,
}

impl Training {
    fn combine(&mut self, closed: &[batch::ClosedBatch]) -> Option<[f64; 2]> {
        let mut rigid = self.area.rigid();
        for batch in closed.iter().filter_map(|b| b.projection.as_ref()) {
            batch::restrict(&mut self.area, batch.training);
            batch::restrict(&mut self.exact, batch.nominal);
            rigid = rigid.and_then(|r| {
                batch
                    .rigid
                    .and_then(|b| super::super::repeats::intersect(r, b))
            });
        }
        rigid
    }
}

fn training(
    s: &JointRequest,
    setup: SetupBudget,
    closed: bool,
    sensors: &StationSensors,
) -> Option<Training> {
    let reference = s.spans.last()?.span_mm;
    let meter = s.force_error_n;
    let mut area = Region::new();
    let mut exact = Region::new();
    let mut acquired = 0;
    let mut held = 0;
    for row in &s.spans {
        if closed && row.loads_n[2] == 0. {
            continue;
        }
        let Some(start) = row.loads_n[..2].iter().position(|v| *v > 0.) else {
            continue;
        };
        acquired += 1;
        held += usize::from(row.loads_n[2] > 0.);
        let end = if row.loads_n[1] > 0. { 2 } else { 1 };
        let sensor = sensors.um(s, row.span_mm);
        exact.include(row, reference, sensor, meter, start..end);
        if setup == SetupBudget::default() {
            area.include(row, reference, sensor, meter, start..end);
        } else if !setup.include(&mut area, row, reference, sensor, meter, start..end) {
            return None;
        }
    }
    Some(Training {
        area,
        exact,
        acquired,
        held,
    })
}

fn add_checks(exact: &mut Region, s: &JointRequest, sensors: &StationSensors) {
    let reference = s.spans.last().unwrap().span_mm;
    for row in s.spans.iter().filter(|r| r.loads_n[2] > 0.) {
        let sensor = sensors.um(s, row.span_mm);
        exact.include(row, reference, sensor, s.force_error_n, 2..3);
    }
}

fn classify(s: &JointRequest, bounds: [f64; 2], rigid: Option<[f64; 2]>) -> SequenceEvidence {
    let obs = s.observation;
    let reference = s.spans.last().unwrap().span_mm;
    let mut plan = obs.search.plan;
    plan.span_mm = reference;
    let nominal = plan.youngs_gpa[usize::from(obs.material == Material::B)];
    let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
    let k = [s.thickness_mm + gauge, s.thickness_mm - gauge].map(|t| stiffness_factor(plan, t));
    let (band, finding) = Region::classify_projected(bounds, rigid, k, nominal);
    SequenceEvidence {
        modulus_gpa: band,
        margin_gpa: band.map(|[lo, hi]| (lo - nominal).max(nominal - hi).max(0.)),
        finding: Some(finding),
        ..Default::default()
    }
}

impl SequenceEvidence {
    fn clears(&self, floor: f64) -> bool {
        self.finding == Some(JointFinding::BothRequired)
            && self.margin_gpa.is_some_and(|v| v > 0. && !below(v, floor))
    }
}

fn fit(
    s: &JointRequest,
    setup: SetupBudget,
    floor: f64,
    closed: &[batch::ClosedBatch],
    estimates: &mut [batch::BatchEstimate],
    sensors: &StationSensors,
) -> Fit {
    let reference = s.spans.last().unwrap().span_mm;
    let mut result = Fit {
        evidence: SequenceEvidence::default(),
        sufficient: false,
        next_span: None,
        problem: Some(SequenceState::CheckFit),
    };
    let Some(mut data) = training(s, setup, false, sensors) else {
        return result;
    };
    let rigid = data.combine(closed);
    let Training {
        area,
        mut exact,
        acquired,
        held,
    } = data;
    let Some(points) = area.vertices() else {
        return result;
    };
    if exact.vertices().is_none() {
        return result;
    }
    let bounds = points.bounds([1., 0., 0.]);
    if !closed.is_empty() {
        for (estimate, batch) in estimates.iter_mut().zip(closed) {
            if let Some(p) = &batch.projection {
                let mut previous = p.area.clone();
                batch::restrict(&mut previous, bounds);
                let Some(vertices) = previous.vertices() else {
                    return result;
                };
                estimate.fixture(&vertices);
            }
        }
        estimates.last_mut().unwrap().fixture(&points);
    }
    result.evidence = classify(s, bounds, rigid);
    let sufficient = acquired >= 2 && result.evidence.clears(floor);
    // Require a single compatible nominal-geometry witness for every check.
    // Never rank future locations using the holdout-constrained region.
    add_checks(&mut exact, s, sensors);
    for batch in closed.iter().filter_map(|b| b.projection.as_ref()) {
        batch::restrict(&mut exact, batch.checked);
    }
    if (held > 0 || !closed.is_empty()) && exact.vertices().is_none() {
        result.problem = Some(SequenceState::CheckHoldout);
        return result;
    }
    result.problem = None;
    result.sufficient = sufficient;
    result.evidence.checked_spans = held;
    result.evidence.passed = sufficient && held == acquired;
    // A supplement can introduce a new span without consuming one of the
    // original unused locations. The four-station limit still applies.
    if held >= 4 {
        return result;
    }
    let mut best = -1.;
    for row in s.spans.iter().filter(|r| r.loads_n == [0.; 3]) {
        // Prefer the pair of gauges with the largest marginal prediction
        // spread per newton. All remaining mounts have equal cost.
        let spread = slopes(row.span_mm / reference, row.probe_pct)
            .map(|a| {
                let [lo, hi] = points.bounds(a);
                hi - lo
            })
            .into_iter()
            .sum::<f64>();
        if spread > best {
            best = spread;
            result.next_span = Some(row.span_mm);
        }
    }
    result
}

impl ResourceRequest {
    /// Start with a fixed quote, without first screening the archived answers.
    pub fn sequence(&self, sensor_nm: u32) -> ResultOf<SequentialStudy> {
        validate_layout_pair(
            &self.specimens,
            self.setup,
            self.min_margin_gpa,
            self.specimens[0].source,
        )?;
        self.validate_costs()?;
        if self.costs.rounds != 1 {
            return Err("one independent mount per recorded span is available".into());
        }
        let instrument = *self
            .costs
            .instruments
            .iter()
            .find(|q| q.sensor_nm == sensor_nm)
            .ok_or("select a quoted instrument")?;
        let mut samples = self.specimens.clone();
        for s in &mut samples {
            s.observation.sensor_nm = sensor_nm;
            s.spans.sort_by(|a, b| a.span_mm.total_cmp(&b.span_mm));
            // Zero is not a legal acquisition. Empty slots never enter a fit.
            for row in &mut s.spans {
                row.loads_n = [0.; 3];
                row.probe_um = [0.; 3];
                row.tips_um = [0.; 3];
            }
        }
        let mut study = SequentialStudy {
            samples,
            closed: Default::default(),
            sensors: Default::default(),
            setup: self.setup,
            costs: self.costs.clone(),
            report: SequenceReport {
                instrument,
                limit: self.costs.limit,
                min_margin_gpa: self.min_margin_gpa,
                state: SequenceState::Next,
                spent: 0,
                remaining: self.costs.limit.into(),
                shortfall: 0,
                next: None,
                history: Vec::new(),
                batches: Vec::new(),
                supplements: Vec::new(),
                evidence: [SequenceEvidence::default(); 2],
            },
        };
        let span = study.samples[0].spans.last().unwrap().span_mm;
        study.propose_mount(0, span);
        Ok(study)
    }

    fn simulated_pair(&self, a: SequenceAction) -> ResultOf<SequenceReading> {
        let sample = self
            .specimens
            .iter()
            .find(|s| s.target_nm == a.target_nm)
            .ok_or("missing simulated beam")?;
        if sample.source != ReadingSource::Simulation {
            return Err("manual session requires an explicit measurement".into());
        }
        let row = sample
            .spans
            .iter()
            .find(|s| s.span_mm == a.span_mm)
            .ok_or("missing simulated station")?;
        let i = usize::from(a.level - 1);
        Ok(SequenceReading {
            force_n: row.loads_n[i],
            probe_um: row.probe_um[i],
            tip_um: row.tips_um[i],
        })
    }

    /// Replay only the requested prefix. This adapter never actuates hardware.
    pub fn replay_sequence(&self, sensor_nm: u32, steps: usize) -> ResultOf<SequenceReport> {
        if self.specimens[0].source != ReadingSource::Simulation {
            return Err("cannot replay a manual session".into());
        }
        let mut study = self.sequence(sensor_nm)?;
        for _ in 0..steps {
            let Some(a) = study.report.next else { break };
            study.observe(a, self.simulated_pair(a)?)?;
        }
        Ok(study.report)
    }
}

impl SequentialStudy {
    pub fn report(&self) -> &SequenceReport {
        &self.report
    }

    fn step_cost(&self) -> u64 {
        u64::from(self.costs.load) + 2 * u64::from(self.costs.reading)
    }

    fn action(&self, beam: usize, span: f64, level: u8, extra: u64) -> SequenceAction {
        let sample = &self.samples[beam];
        let row = sample.spans.iter().find(|s| s.span_mm == span).unwrap();
        let mut loads = sample.observation.search.plan.loads_n;
        loads[1] = sample.second_n.unwrap_or(loads[1]);
        SequenceAction {
            target_nm: sample.target_nm,
            span_mm: span,
            probe_pct: row.probe_pct,
            level,
            load_n: loads[usize::from(level - 1)],
            cost: extra + self.step_cost(),
        }
    }

    fn propose_mount(&mut self, beam: usize, span: f64) {
        let step = self.step_cost();
        let mount = u64::from(self.costs.mount);
        let fee = if self.report.history.is_empty() {
            u64::from(self.report.instrument.fee)
        } else {
            0
        };
        // Reserve a high training load and a holdout at each still-required
        // station, including two stations on the other beam if not started.
        let required = 2usize
            .saturating_sub(self.report.evidence[beam].checked_spans)
            .max(1)
            + if beam == 0 { 2 } else { 0 };
        let reserve = fee + required as u64 * (mount + 2 * step);
        if self.report.remaining < reserve {
            self.report.state = SequenceState::BudgetStop;
            self.report.shortfall = reserve - self.report.remaining;
            return;
        }
        let level = if self.report.remaining >= reserve + step {
            1
        } else {
            2
        };
        self.report.next = Some(self.action(beam, span, level, fee + mount));
    }

    /// An out-of-order, duplicate or invalid submission cannot advance the
    /// study. A valid but conflicting observation is charged and stops it.
    pub fn observe(&mut self, action: SequenceAction, reading: SequenceReading) -> ResultOf<()> {
        if self.report.next != Some(action) || action.cost > self.report.remaining {
            return Err("no matching pending acquisition".into());
        }
        let beam = usize::from(action.target_nm != self.samples[0].target_nm);
        let sample = &mut self.samples[beam];
        let pos = sample
            .spans
            .iter()
            .position(|s| s.span_mm == action.span_mm)
            .unwrap();
        let mut row = sample.spans[pos];
        let i = usize::from(action.level - 1);
        if row.loads_n[..i].iter().any(|&f| f >= reading.force_n) {
            return Err("expected increasing measured forces".into());
        }
        row.loads_n[i] = reading.force_n;
        row.probe_um[i] = reading.probe_um;
        row.tips_um[i] = reading.tip_um;
        for u in [row.probe_um, row.tips_um] {
            let mut request = sample.gauge_request(&row, u);
            request.observation.sensor_nm = self.sensors[beam].nm(sample, row.span_mm);
            request.validate_point(i, row.span_mm)?;
        }
        sample.spans[pos] = row;
        let report = &mut self.report;
        report.next = None;
        report.spent += action.cost;
        report.remaining -= action.cost;
        let closed = &self.closed[beam];
        let mut estimates = batch::estimates(closed, sample, report.history.len() + 1);
        let result = fit(
            sample,
            self.setup,
            report.min_margin_gpa,
            closed,
            &mut estimates,
            &self.sensors[beam],
        );
        if !closed.is_empty() {
            report.batches.retain(|b| b.target_nm != action.target_nm);
            report.batches.extend(estimates);
        }
        let evidence = result.evidence;
        report.evidence[beam] = evidence;
        report.history.push(SequenceStep {
            action,
            reading,
            spent: report.spent,
            evidence,
        });
        if let Some(reason) = result.problem {
            report.state = reason;
            return Ok(());
        }
        if action.level < 3 {
            self.report.next = Some(self.action(
                beam,
                action.span_mm,
                if action.level == 1 && !result.sufficient {
                    2
                } else {
                    3
                },
                0,
            ));
        } else if evidence.passed {
            if beam == 1 {
                report.state = SequenceState::Complete;
            } else {
                self.propose_mount(1, self.samples[1].spans.last().unwrap().span_mm);
            }
        } else if let Some(span) = result.next_span {
            self.propose_mount(beam, span);
        } else {
            report.state = SequenceState::Exhausted;
        }
        Ok(())
    }
}
