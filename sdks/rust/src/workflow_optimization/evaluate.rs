use super::{
    Batch, Direction, Plan, Preview, REPORT, Receipt, Relation, Values, check,
    plan::{CHUNK, Point},
};
use crate::{ControlPlaneClient, SdkResult};
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Clone, Serialize)]
pub struct Extreme {
    pub point_id: String,
    pub case: String,
    pub sample: usize,
    pub value: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConstraintResult {
    pub limit: f64,
    /// Positive for slack, zero on the boundary, negative on a violation.
    pub margin: f64,
    pub governing: Extreme,
}

impl ConstraintResult {
    /// Diagnostic only: equality or one adjacent representable value from the
    /// limit. This is not a physical uncertainty estimate and never relaxes a gate.
    pub fn at_numeric_boundary(&self) -> bool {
        let v = self.governing.value;
        self.limit >= v.next_down() && self.limit <= v.next_up()
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Evaluation {
    pub passed: bool,
    pub objective: Extreme,
    pub constraints: BTreeMap<String, ConstraintResult>,
}

/// Can be streamed to a trace sink; the aggregate need not retain every observation.
#[derive(Debug, Serialize)]
pub struct Observation<'a> {
    pub design: usize,
    pub values: &'a Values,
    pub evaluation: &'a Evaluation,
    pub jobs: &'a [Receipt],
}

#[derive(Debug, Serialize)]
pub struct DesignResult {
    pub design: usize,
    pub selection: BTreeMap<String, String>,
    pub parameters: Values,
    pub nominal: Evaluation,
    pub worst: Evaluation,
}

#[derive(Debug, Serialize)]
pub struct Report {
    pub schema_version: &'static str,
    pub program_id: String,
    pub preview: Preview,
    pub direction: Direction,
    pub objective_unit: String,
    pub outcome: &'static str,
    pub nominal_feasible: usize,
    pub feasible: usize,
    pub winners: Vec<usize>,
    pub designs: Vec<DesignResult>,
    pub receipts: Vec<Receipt>,
}

impl Evaluation {
    fn include(&mut self, other: &Evaluation, direction: Direction) {
        self.passed &= other.passed;
        if better(direction, self.objective.value, other.objective.value) {
            self.objective = other.objective.clone();
        }
        for (key, row) in &other.constraints {
            if row.margin < self.constraints[key].margin {
                self.constraints.insert(key.clone(), row.clone());
            }
        }
    }
}

fn better(direction: Direction, a: f64, b: f64) -> bool {
    match direction {
        Direction::Minimize => a < b,
        Direction::Maximize => a > b,
    }
}

impl Plan {
    pub(super) fn assess(&self, point: &Point) -> SdkResult<Evaluation> {
        let metric = |value| Extreme {
            point_id: point.id.clone(),
            case: self.spec.cases[point.case].id.clone(),
            sample: point.sample,
            value,
        };
        let mut constraints = BTreeMap::new();
        let mut passed = true;
        for c in &self.spec.constraints {
            let value = c.value.eval(&point.values)?;
            let limit = c.limit.eval(&point.values)?;
            let margin = match c.relation {
                Relation::Le => limit - value,
                Relation::Ge => value - limit,
            };
            check(margin.is_finite(), "non-finite constraint margin")?;
            passed &= margin >= 0.;
            constraints.insert(
                c.id.clone(),
                ConstraintResult {
                    limit,
                    margin,
                    governing: metric(value),
                },
            );
        }
        Ok(Evaluation {
            passed,
            objective: metric(self.spec.objective.value.eval(&point.values)?),
            constraints,
        })
    }

    pub fn run(&self, client: &ControlPlaneClient) -> SdkResult<Report> {
        self.run_with(|batch| batch.submit(client, |_| Ok(())), |_| Ok(()))
    }

    /// Hosts may supply live or archived graph replies. A failed batch, metric,
    /// or trace sink aborts the run, never producing a ranking for a partial grid.
    pub fn run_with(
        &self,
        execute: impl FnMut(&Batch) -> SdkResult<Value>,
        observe: impl FnMut(Observation<'_>) -> SdkResult<()>,
    ) -> SdkResult<Report> {
        self.walk(execute, observe, |_| Ok(()))
    }

    /// Replay original replies once, derive an independent ranking, and return
    /// the original report as well so a host can verify its exact archived bytes.
    /// A decision-only change cannot alter any operator inputs or dispatch hints.
    pub fn rescore_with(
        &self,
        revised: &Plan,
        read: impl FnMut(&Batch) -> SdkResult<Value>,
        observe_original: impl FnMut(Observation<'_>) -> SdkResult<()>,
    ) -> SdkResult<(Report, Rescore)> {
        let mut allowed = self.spec.clone();
        allowed.objective = revised.spec.objective.clone();
        allowed.constraints = revised.spec.constraints.clone();
        check(
            super::digest(&allowed)? == revised.info.program_sha256,
            "only constraints and objective may change; new solves required",
        )?;
        let mut designs = Vec::with_capacity(self.info.designs);
        let mut numeric_boundaries = 0;
        let source = self.walk(read, observe_original, |point| {
            let evaluation = revised.assess(point)?;
            numeric_boundaries += evaluation
                .constraints
                .values()
                .filter(|c| c.at_numeric_boundary())
                .count();
            revised.record(&mut designs, point, evaluation);
            Ok(())
        })?;
        let decision = Rescore {
            schema_version: "kyuubiki.robust-rescore/v1",
            source_program_sha256: self.info.program_sha256.clone(),
            source_report_sha256: super::digest(&source)?,
            revised_program_sha256: revised.info.program_sha256.clone(),
            ranking: rank(designs, allowed.objective.direction),
            constraints: allowed.constraints,
            objective: allowed.objective,
            numeric_boundaries,
        };
        Ok((source, decision))
    }

    fn walk(
        &self,
        mut execute: impl FnMut(&Batch) -> SdkResult<Value>,
        mut observe: impl FnMut(Observation<'_>) -> SdkResult<()>,
        mut inspect: impl FnMut(&Point) -> SdkResult<()>,
    ) -> SdkResult<Report> {
        let mut designs: Vec<DesignResult> = Vec::with_capacity(self.info.designs);
        let mut receipts = Vec::with_capacity(self.info.workflow_jobs);
        let mut seen = HashSet::new();
        let direction = self.spec.objective.direction;
        let count = self.info.solves / self.spec.stages.len();
        for first in (0..count).step_by(CHUNK) {
            let mut points = (first..(first + CHUNK).min(count))
                .map(|i| self.point(i))
                .collect::<SdkResult<Vec<_>>>()?;
            let start = receipts.len();
            for stage in 0..self.spec.stages.len() {
                let batch = self.batch(stage, first, &points)?;
                let reply = execute(&batch)?;
                receipts.push(self.accept(&batch, &reply, stage, &mut points, &mut seen)?);
            }
            for point in points {
                let sample = self.assess(&point)?;
                observe(Observation {
                    design: point.design + 1,
                    values: &point.values,
                    evaluation: &sample,
                    jobs: &receipts[start..],
                })?;
                inspect(&point)?;
                self.record(&mut designs, &point, sample);
            }
        }
        let Ranking {
            outcome,
            nominal_feasible,
            feasible,
            winners,
            designs,
        } = rank(designs, direction);
        Ok(Report {
            schema_version: REPORT,
            program_id: self.spec.id.clone(),
            preview: self.info.clone(),
            direction,
            objective_unit: self.spec.objective.unit.clone(),
            outcome,
            nominal_feasible,
            feasible,
            winners,
            designs,
            receipts,
        })
    }

    pub(super) fn record(
        &self,
        designs: &mut Vec<DesignResult>,
        point: &Point,
        sample: Evaluation,
    ) {
        let direction = self.spec.objective.direction;
        // A design can straddle arbitrarily many case-map boundaries.
        if point.design == designs.len() {
            let choice = self.choice(point.design);
            designs.push(DesignResult {
                design: point.design + 1,
                selection: choice.levels,
                parameters: choice.values,
                nominal: sample.clone(),
                worst: sample,
            });
        } else {
            let d = &mut designs[point.design];
            if point.sample == 0 {
                d.nominal.include(&sample, direction);
            }
            d.worst.include(&sample, direction);
        }
    }
}

/// Derived decision; these are not jobs submitted under the revised program.
#[derive(Debug, Serialize)]
pub struct Rescore {
    pub schema_version: &'static str,
    pub source_program_sha256: String,
    pub source_report_sha256: String,
    pub revised_program_sha256: String,
    pub constraints: Vec<super::Constraint>,
    pub objective: super::Objective,
    pub numeric_boundaries: usize,
    #[serde(flatten)]
    pub ranking: Ranking,
}

#[derive(Debug, Serialize)]
pub struct Ranking {
    pub outcome: &'static str,
    pub nominal_feasible: usize,
    pub feasible: usize,
    pub winners: Vec<usize>,
    pub designs: Vec<DesignResult>,
}

pub(super) fn rank(designs: Vec<DesignResult>, direction: Direction) -> Ranking {
    let mut best = None;
    let mut winners = Vec::new();
    let mut feasible = 0;
    for d in designs.iter().filter(|d| d.worst.passed) {
        feasible += 1;
        let score = d.worst.objective.value;
        if best.is_none_or(|b| better(direction, score, b)) {
            winners.clear();
            best = Some(score);
        }
        if best == Some(score) {
            winners.push(d.design);
        }
    }

    Ranking {
        outcome: if feasible == 0 {
            "infeasible"
        } else {
            "feasible"
        },
        nominal_feasible: designs.iter().filter(|d| d.nominal.passed).count(),
        feasible,
        winners,
        designs,
    }
}
