//! Bounded two-material thickness sweeps. Every thickness is an ordinary
//! six-case study; only a fully rechecked set can publish a ranking.
use super::{
    Parameters, ResultOf, VerifiedRun, journal, local_agent, run_with_parameters, screening,
    verified_run,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, net::SocketAddr, path::Path};
mod bias;
mod budget;
mod calibration;
mod infill;
mod joint;
mod manufacturing;
mod margins;
mod observation;
mod optimization;
mod pareto;
mod repeats;
mod sensitivity;
mod tolerance;
pub use bias::{BiasCheck, BiasRanges, NextCheck};
pub use budget::{Boundary, Budget, BudgetRequest, Constraint, Material};
pub use calibration::{
    Calibration, CalibrationRequest, EffectiveModulus, ReadingSource, TipReadings,
};
pub use infill::{InfillPlan, InfillRequest};
pub use joint::design::{ExperimentDesign, ExperimentLayout, ExperimentRequest};
pub use joint::precision::{PrecisionCandidate, PrecisionReport, PrecisionRequest};
pub use joint::resources::{
    ResourceChoice, ResourceCosts, ResourceOutcome, ResourceReport, ResourceRequest, SensorQuote,
    SensorSummary, Station,
};
pub use joint::sequence::baseline::{
    BaselineGate, BaselineReading, BaselineReceipt, BaselineSubmission, BaselineVerdict,
};
pub use joint::sequence::batch::{BatchEstimate, BatchPlan, RemountSubmission};
pub use joint::sequence::log::{
    ManualSetup, SequenceCheckpoint, SequenceEvent, SequenceSubmission, SequenceWriter,
};
pub use joint::sequence::stress::{SupplementStress, SupplementStressResult};
pub use joint::sequence::supplement::{
    Supplement, SupplementForecast, SupplementPlan, SupplementReceipt, SupplementSubmission,
};
pub use joint::sequence::{
    SequenceAction, SequenceEvidence, SequenceReading, SequenceReport, SequenceState, SequenceStep,
    SequentialStudy,
};
pub use joint::{JointCheck, JointFinding, JointFit, JointReport, JointRequest, SpanReadings};
pub use joint::{SetupBudget, SetupCase, SetupReport};
pub use manufacturing::{
    Capability, ManufacturingRequest, ManufacturingScreen, Separation, Target, Window,
};
pub use margins::{DesignMargins, MarginRow, Slack, Widening};
pub use observation::{Observation, ObservationPlan, ObservationRequest};
pub use optimization::{ManufacturingOptimum, OptimizationRequest, ProcessDesign, Setpoints};
pub use pareto::{Frontier, ParetoLimits, TradePoint};
pub use repeats::{
    CrossCheck, Dispersion, Mount, MountReview, RepeatReport, RepeatRequest, SpecimenReview,
};
pub use sensitivity::{Impact, Sensitivity};
use tolerance::Grid;
pub use tolerance::{Envelope, Search, Variation};

pub const MAX_STEPS: usize = 12;
const PARTS: u32 = 10;
pub const MAX_STUDIES: usize = MAX_STEPS + 2 * (PARTS as usize - 1);
const INTENT: &str = "sweep-intent.json";
const REFINEMENT: &str = "refinement-intent.json";
const RESULT: &str = "sweep-result.json";
const SCHEMA: &str = "kyuubiki.cantilever-sweep/v1";
const ADAPTIVE: &str = "kyuubiki.cantilever-sweep/adaptive-v1";
const TOLERANCED: &str = "kyuubiki.cantilever-sweep/tolerance-v1";

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub span_mm: f64,
    pub width_mm: f64,
    pub min_mm: f64,
    pub max_mm: f64,
    pub step_mm: f64,
    pub youngs_gpa: [f64; 2],
    pub density_kg_m3: [f64; 2],
    pub loads_n: [f64; 3],
    pub max_tip_mm: f64,
    pub max_stress_mpa: f64,
}

// First true in [lo, end), or end if no value qualifies.
fn first(mut lo: u32, mut end: u32, test: impl Fn(u32) -> bool) -> u32 {
    while lo < end {
        let mid = lo + (end - lo) / 2;
        if test(mid) {
            end = mid;
        } else {
            lo = mid + 1;
        }
    }
    lo
}

fn microns(mm: f64) -> ResultOf<u32> {
    let n = (mm * 1000.).round();
    if !(1.0..=100_000.).contains(&n) || n / 1000. != mm {
        return Err("use positive thickness increments in whole micrometres".into());
    }
    Ok(n as u32)
}

impl Plan {
    fn at(&self, microns: u32) -> ResultOf<Parameters> {
        let p = Parameters {
            span_mm: self.span_mm,
            width_mm: self.width_mm,
            thickness_mm: [microns as f64 / 1000.; 2],
            youngs_gpa: self.youngs_gpa,
            loads_n: self.loads_n,
        };
        p.validate()?;
        for density in self.density_kg_m3 {
            let mass = self.span_mm * self.width_mm * p.thickness_mm[0] * 1e-6 * density;
            if !mass.is_finite() || mass <= 0. {
                return Err("mass outside numeric range".into());
            }
        }
        Ok(p)
    }

    /// Validate the entire inclusive grid before picking a directory or contacting the Agent.
    pub fn studies(&self) -> ResultOf<Vec<Parameters>> {
        let (start, end, step) = (
            microns(self.min_mm)?,
            microns(self.max_mm)?,
            microns(self.step_mm)?,
        );
        if end <= start
            || !(end - start).is_multiple_of(step)
            || (end - start) / step >= MAX_STEPS as u32
        {
            return Err("choose 2 to 12 evenly spaced thicknesses including both endpoints".into());
        }
        if ![self.max_tip_mm, self.max_stress_mpa]
            .into_iter()
            .chain(self.density_kg_m3)
            .all(|v| v.is_finite() && v > 0.)
        {
            return Err("positive density, displacement and stress limits required".into());
        }
        (start..=end)
            .step_by(step as usize)
            .map(|n| self.at(n))
            .collect()
    }
}

#[derive(Clone, Serialize)]
pub struct Candidate {
    pub run_id: String,
    pub material: &'static str,
    pub thickness_mm: f64,
    /// Peaks and constraint flags refer to the lower endpoint when toleranced.
    pub peak_tip_mm: f64,
    pub peak_stress_mpa: f64,
    /// Nominal mass. With an envelope, ranking uses max_mass_g instead.
    pub mass_g: f64,
    pub over_tip: bool,
    pub over_stress: bool,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub over_mass: bool,
    pub lightest: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub envelope: Option<Envelope>,
}

impl Candidate {
    pub fn upper_mass_g(&self) -> f64 {
        self.envelope.as_ref().map_or(self.mass_g, |e| e.max_mass_g)
    }
}

#[derive(Serialize)]
pub struct Summary {
    pub plan: Plan,
    pub agent_id: String,
    pub candidates: Vec<Candidate>,
    /// One digest per physical six-case study, including unique lower endpoints.
    pub run_sha256: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tolerance_mm: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub variation: Option<Variation>,
    /// None for a uniform sweep, Some([]) when no interior points were needed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub refinement_um: Option<Vec<u32>>,
    /// Independent supplemental receipts, not a union with the original sweep.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub infill: Option<InfillPlan>,
}

#[cfg(test)]
fn evaluate(plan: Plan, agent: &str, runs: &[VerifiedRun]) -> ResultOf<Summary> {
    evaluate_grid(plan, agent, runs, &plan.studies()?)
}

fn evaluate_grid(
    plan: Plan,
    agent: &str,
    runs: &[VerifiedRun],
    studies: &[Parameters],
) -> ResultOf<Summary> {
    if runs.len() != studies.len() || agent.trim().is_empty() {
        return Err("incomplete sweep".into());
    }
    let mut run_sha256 = Vec::new();
    let mut ids = std::collections::HashSet::new();
    for (run, expected) in runs.iter().zip(studies) {
        if run.parameters != *expected
            || !ids.insert(&run.run_id)
            || run.rows.len() != 6
            || run.rows.iter().any(|row| row["agent_id"] != agent)
        {
            return Err("study does not match sweep intent".into());
        }
        run_sha256.push(format!("{:x}", Sha256::digest(serde_json::to_vec(run)?)));
    }

    // Nominal and adverse runs can have different force triples. Check each
    // against its own verified loads before combining the constraints.
    let mut peaks = Vec::with_capacity(runs.len() * 2);
    let mut combined = Vec::with_capacity(runs.len() * 2);
    for run in runs {
        let mut peak = [(0_f64, 0_f64); 2];
        let mut verdicts: Vec<screening::Verdict> = Vec::new();
        for force_n in run.parameters.loads_n {
            let pair = run
                .at_load(force_n, plan.density_kg_m3.map(Some))?
                .ok_or("missing sweep load")?;
            let limits = screening::Limits {
                force_n,
                span_mm: plan.span_mm,
                max_tip_mm: plan.max_tip_mm,
                max_stress_mpa: plan.max_stress_mpa,
            };
            let checks = screening::screen(limits, std::slice::from_ref(&pair))?;
            for (max, point) in peak.iter_mut().zip(&pair.samples) {
                max.0 = max.0.max(point.tip_m.abs() * 1000.);
                max.1 = max.1.max(point.max_stress_pa / 1e6);
            }
            if verdicts.is_empty() {
                verdicts = checks;
            } else {
                for (overall, check) in verdicts.iter_mut().zip(checks) {
                    overall.over_tip |= check.over_tip;
                    overall.over_stress |= check.over_stress;
                }
            }
        }
        combined.extend(verdicts);
        peaks.extend(peak);
    }
    // Re-rank the intersection, never retain a winner from one load alone.
    screening::rank(&mut combined);
    let mut candidates = Vec::new();
    for (i, (check, (peak_tip_mm, peak_stress_mpa))) in combined.into_iter().zip(peaks).enumerate()
    {
        let run = &runs[i / 2];
        candidates.push(Candidate {
            run_id: run.run_id.clone(),
            material: ["A", "B"][i % 2],
            thickness_mm: run.parameters.thickness_mm[i % 2],
            peak_tip_mm,
            peak_stress_mpa,
            mass_g: check.mass_g.ok_or("missing mass")?,
            over_tip: check.over_tip,
            over_stress: check.over_stress,
            over_mass: false,
            lightest: check.lightest,
            envelope: None,
        });
    }
    Ok(Summary {
        plan,
        agent_id: agent.into(),
        candidates,
        run_sha256,
        tolerance_mm: None,
        variation: None,
        refinement_um: None,
        infill: None,
    })
}

// At fixed span, width and force, deflection and stress decrease with thickness.
// Inspect both materials: the runner-up on the coarse grid can win after refinement.
fn interior(coarse: &Summary) -> ResultOf<Vec<u32>> {
    let mut points = std::collections::BTreeSet::new();
    for material in 0..2 {
        let mut previous = None;
        let mut feasible = false;
        for row in coarse.candidates.iter().skip(material).step_by(2) {
            let t = microns(row.thickness_mm)?;
            let passes = !row.over_tip && !row.over_stress;
            if feasible && !passes {
                return Err("non-monotone cantilever feasibility".into());
            }
            if !feasible
                && passes
                && let Some(lo) = previous
            {
                // Never round onto an endpoint, even for steps below ten microns.
                let parts = PARTS.min(t - lo);
                for k in 1..parts {
                    points.insert(lo + k * (t - lo) / parts);
                }
            }
            feasible = passes;
            previous = Some(t);
        }
    }
    Ok(points.into_iter().collect())
}

fn study_name(i: usize) -> String {
    format!("Kyuubiki-beam-{:02}", i + 1)
}

fn read_studies(root: &Path, runs: &mut Vec<VerifiedRun>, total: usize) -> ResultOf<()> {
    for i in runs.len()..total {
        let path = root.join(study_name(i));
        if !fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_dir()) {
            return Err(format!("missing sweep study: {}", study_name(i)).into());
        }
        runs.push(verified_run(&path).map_err(|e| format!("{}: {e}", study_name(i)))?);
    }
    Ok(())
}

fn refinement_record(digest: &str, coarse: &Summary, points: &[u32]) -> serde_json::Value {
    json!({"intent_sha256":digest, "coarse_sha256":coarse.run_sha256, "refinement_um":points})
}

pub enum SweepJob {
    Scan(Search, Variation),
    Infill(InfillPlan),
}

impl SweepJob {
    fn grid(&self) -> ResultOf<Grid> {
        match self {
            Self::Scan(search, variation) => Grid::bounded(*search, *variation),
            Self::Infill(plan) => plan.checked_grid(),
        }
    }

    pub fn validate(&self) -> ResultOf<()> {
        self.grid().map(|_| ())
    }

    fn adaptive(&self) -> bool {
        matches!(self, Self::Scan(search, _) if search.adaptive)
    }

    fn intent(&self, agent: &str) -> serde_json::Value {
        match self {
            Self::Scan(search, variation) => search.intent(agent, *variation),
            Self::Infill(plan) => json!({"schema":infill::SCHEMA,"agent_id":agent,"infill":plan}),
        }
    }
}

fn review(
    root: &Path,
    job: &SweepJob,
    agent: &str,
    digest: &str,
) -> ResultOf<(Summary, Vec<VerifiedRun>)> {
    let mut runs = Vec::new();
    let mut grid = job.grid()?;
    read_studies(root, &mut runs, grid.studies.len())?;
    let mut coarse = grid.evaluate(agent, &runs)?;
    if let SweepJob::Infill(plan) = job {
        plan.apply(&mut coarse);
    }
    if !job.adaptive() {
        return Ok((coarse, runs));
    }
    let points = interior(&coarse)?;
    if journal::read(&root.join(REFINEMENT))?.0 != refinement_record(digest, &coarse, &points) {
        return Err("refinement does not match coarse receipts".into());
    }
    for &t in &points {
        grid.add(t)?;
    }
    read_studies(root, &mut runs, grid.studies.len())?;
    let mut summary = grid.evaluate(agent, &runs)?;
    summary.refinement_um = Some(points);
    Ok((summary, runs))
}

/// Create a new sweep. Existing directories are never overwritten. Stopping,
/// solver failure or a rejected receipt leaves the intent but no final ranking.
pub fn run(
    addr: SocketAddr,
    agent: &str,
    root: &Path,
    plan: Plan,
    stop: impl FnMut() -> bool,
    mut progress: impl FnMut(usize),
) -> ResultOf<Summary> {
    run_with_mode(addr, agent, root, plan, false, stop, |done, _| {
        progress(done)
    })
}

/// Optional second pass. The exact number of cases is unknown until all coarse
/// receipts have been checked. Progress is cumulative across both passes.
pub fn run_with_mode(
    addr: SocketAddr,
    agent: &str,
    root: &Path,
    plan: Plan,
    adaptive: bool,
    stop: impl FnMut() -> bool,
    progress: impl FnMut(usize, Option<usize>),
) -> ResultOf<Summary> {
    run_search(
        addr,
        agent,
        root,
        Search {
            plan,
            adaptive,
            tolerance_mm: 0.,
        },
        stop,
        progress,
    )
}

/// Evaluate nominal thicknesses and, for nonzero tolerances, each distinct
/// lower endpoint. Only publish after checking both sets of physical receipts.
pub fn run_search(
    addr: SocketAddr,
    agent: &str,
    root: &Path,
    search: Search,
    stop: impl FnMut() -> bool,
    progress: impl FnMut(usize, Option<usize>),
) -> ResultOf<Summary> {
    run_bounded(
        addr,
        agent,
        root,
        search,
        Variation::default(),
        stop,
        progress,
    )
}

/// Screen independent symmetric intervals for material properties and loads.
/// No probability distribution or reliability level is assumed.
pub fn run_bounded(
    addr: SocketAddr,
    agent: &str,
    root: &Path,
    search: Search,
    variation: Variation,
    stop: impl FnMut() -> bool,
    progress: impl FnMut(usize, Option<usize>),
) -> ResultOf<Summary> {
    run_job(
        addr,
        agent,
        root,
        &SweepJob::Scan(search, variation),
        stop,
        progress,
    )
}

/// Validate the complete job again before acquiring a directory or dispatching.
pub fn run_job(
    addr: SocketAddr,
    agent: &str,
    root: &Path,
    job: &SweepJob,
    mut stop: impl FnMut() -> bool,
    mut progress: impl FnMut(usize, Option<usize>),
) -> ResultOf<Summary> {
    let mut grid = job.grid()?;
    if local_agent(addr)? != agent {
        return Err("unexpected sweep Agent".into());
    }
    fs::create_dir(root)?;
    let digest = journal::retain(root, INTENT, &job.intent(agent))?;
    let mut count = 0;
    let mut dispatch = |i, p, total| -> ResultOf<()> {
        if stop() {
            return Err("sweep stopped before next study".into());
        }
        run_with_parameters(addr, agent, &root.join(study_name(i)), p, &mut stop, |_| {
            count += 1;
            progress(count, total);
        })?;
        Ok(())
    };
    let coarse_count = grid.studies.len();
    for (i, &p) in grid.studies.iter().enumerate() {
        dispatch(i, p, (!job.adaptive()).then_some(coarse_count * 6))?;
    }
    if job.adaptive() {
        let mut runs = Vec::new();
        read_studies(root, &mut runs, coarse_count)?;
        let coarse = grid.evaluate(agent, &runs)?;
        let points = interior(&coarse)?;
        for &t in &points {
            grid.add(t)?;
        }
        journal::retain(
            root,
            REFINEMENT,
            &refinement_record(&digest, &coarse, &points),
        )?;
        let total = grid.studies.len() * 6;
        for (i, &p) in grid.studies.iter().enumerate().skip(coarse_count) {
            dispatch(i, p, Some(total))?;
        }
    }
    let (summary, _) = review(root, job, agent, &digest)?;
    journal::retain(
        root,
        RESULT,
        &json!({"intent_sha256":digest, "summary": summary}),
    )?;
    Ok(summary)
}

/// Recompute the comparison from all durable receipts without resubmitting work.
/// An interrupted sweep is not a smaller, successful design space.
pub fn reopen(root: &Path) -> ResultOf<Summary> {
    Ok(checked_sweep(root)?.0)
}

/// Distinguish an ordinary collection from a sweep. Never present a partial
/// sweep as a smaller set of independent manual runs.
pub fn collection(root: &Path) -> ResultOf<Option<Vec<(String, VerifiedRun)>>> {
    Ok(nominal_collection(root)?.map(|collection| collection.entries))
}

pub struct NominalCollection {
    pub entries: Vec<(String, VerifiedRun)>,
    pub tolerance_mm: Option<f64>,
    pub variation: Option<Variation>,
}

/// Auxiliary endpoint solves are evidence, not extra choices in nominal history.
pub fn nominal_collection(root: &Path) -> ResultOf<Option<NominalCollection>> {
    if !root.join(INTENT).try_exists()?
        && !root.join(RESULT).try_exists()?
        && !root.join(REFINEMENT).try_exists()?
    {
        return Ok(None);
    }
    let (summary, runs) = checked_sweep(root)?;
    let mut records: std::collections::HashMap<_, _> = runs
        .into_iter()
        .enumerate()
        .map(|(i, run)| (run.run_id.clone(), (study_name(i), run)))
        .collect();
    let entries = summary
        .candidates
        .iter()
        .step_by(2)
        .map(|row| records.remove(&row.run_id).ok_or("missing nominal study"))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Some(NominalCollection {
        entries,
        tolerance_mm: summary.tolerance_mm,
        variation: summary.variation,
    }))
}

fn checked_sweep(root: &Path) -> ResultOf<(Summary, Vec<VerifiedRun>)> {
    let (intent, digest) = journal::read(&root.join(INTENT))?;
    if !root.join(RESULT).try_exists()? {
        return Err(
            "incomplete sweep: no final ranking was published; original records retained".into(),
        );
    }
    let (saved, _) = journal::read(&root.join(RESULT))?;
    let agent = intent["agent_id"].as_str().ok_or("missing sweep Agent")?;
    let job = if intent["schema"] == infill::SCHEMA {
        SweepJob::Infill(serde_json::from_value(intent["infill"].clone())?)
    } else {
        let search = Search {
            plan: serde_json::from_value(intent["plan"].clone())?,
            adaptive: intent["adaptive"]
                .as_bool()
                .unwrap_or(intent["schema"] == ADAPTIVE),
            tolerance_mm: intent["tolerance_mm"].as_f64().unwrap_or_default(),
        };
        let variation = intent
            .get("variation")
            .cloned()
            .map(serde_json::from_value)
            .transpose()?
            .unwrap_or_default();
        SweepJob::Scan(search, variation)
    };
    if intent != job.intent(agent) || saved["intent_sha256"] != digest {
        return Err("missing or mismatched sweep intent".into());
    }
    let (summary, runs) = review(root, &job, agent, &digest)?;
    if saved != json!({"intent_sha256":digest, "summary":summary}) {
        return Err("sweep ranking differs from verified receipts".into());
    }
    Ok((summary, runs))
}

#[cfg(test)]
mod tests;
