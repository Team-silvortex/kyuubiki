//! Opt-in common-input elimination for deterministic operators. Never reuse
//! across stages, runs or plans. The original Cartesian grid is still assessed.
use super::{
    Batch, Direction, Evaluation, Plan, Preview, Ranking, Receipt, Values, check,
    evaluate::rank,
    invalid,
    plan::{CHUNK, Point},
};
use crate::SdkResult;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

#[derive(Debug, Serialize)]
pub struct PointSource {
    /// Zero-based index in DistinctReport.receipts.
    pub receipt: usize,
    /// ID of the actual (first) point sent to this solver, not the logical row.
    pub case_id: String,
}

#[derive(Debug, Serialize)]
pub struct DistinctObservation<'a> {
    pub design: usize,
    pub values: &'a Values,
    pub evaluation: &'a Evaluation,
    /// One representative per stage in declaration order, even for reused rows.
    pub sources: Vec<PointSource>,
}

#[derive(Debug, Serialize)]
pub struct StageWork {
    pub stage: String,
    pub operator_id: String,
    pub evaluated: usize,
    pub submitted: usize,
    pub jobs: usize,
}

#[derive(Debug, Serialize)]
pub struct DistinctReport {
    pub schema_version: &'static str,
    pub program_id: String,
    /// The full cost before sharing. The budget is always enforced on this cost.
    pub preview: Preview,
    pub submitted_solves: usize,
    pub stages: Vec<StageWork>,
    pub direction: Direction,
    pub objective_unit: String,
    pub receipts: Vec<Receipt>,
    #[serde(flatten)]
    pub ranking: Ranking,
}

struct Measured {
    case_id: String,
    values: Vec<f64>,
}

struct Table {
    receipt_base: usize,
    fields: Vec<String>,
    slots: Vec<usize>,
    rows: Vec<Measured>,
}

impl Table {
    fn source(&self, i: usize) -> PointSource {
        let slot = self.slots[i];
        PointSource {
            receipt: self.receipt_base + slot / CHUNK,
            case_id: self.rows[slot].case_id.clone(),
        }
    }
}

impl Plan {
    fn hydrate(&self, i: usize, tables: &[Table]) -> SdkResult<Point> {
        let mut point = self.point(i)?;
        for table in tables {
            let row = &table.rows[table.slots[i]];
            point
                .values
                .extend(table.fields.iter().cloned().zip(row.values.iter().copied()));
        }
        Ok(point)
    }

    fn representatives(
        &self,
        step: usize,
        count: usize,
        tables: &[Table],
    ) -> SdkResult<(Vec<usize>, Vec<usize>)> {
        let mut slots = Vec::with_capacity(count);
        let mut firsts = Vec::new();
        let mut index = BTreeMap::new();
        for i in 0..count {
            let point = self.hydrate(i, tables)?;
            let key = self.templates[step].exact_key(&point.values)?;
            let slot = index.entry(key).or_insert_with(|| {
                firsts.push(i);
                firsts.len() - 1
            });
            slots.push(*slot);
        }
        Ok((slots, firsts))
    }

    /// As run_with, but for a caller-approved set of pure, deterministic solvers.
    /// The caller may concurrently dispatch up to `window` independent batches,
    /// returning their replies in the original order. Keep the solver build and
    /// numerical policy fixed throughout the run. No reuse for stochastic tasks.
    /// Each wave must validate before the next one starts. Only the outer caller
    /// can select sharing, window size and the operator allowlist.
    pub fn run_distinct_with(
        &self,
        deterministic: &[&str],
        window: usize,
        mut execute: impl FnMut(&[Batch]) -> SdkResult<Vec<Value>>,
        mut observe: impl FnMut(DistinctObservation<'_>) -> SdkResult<()>,
    ) -> SdkResult<DistinctReport> {
        check(
            (1..=4).contains(&window) && window * self.spec.max_parallel_solves as usize <= 16,
            "batch window must be 1..4 with at most 16 parallel solves",
        )?;
        let count = self.info.solves / self.spec.stages.len();
        for (stage, template) in self.spec.stages.iter().zip(&self.templates) {
            check(
                deterministic.contains(&stage.operator_id.as_str()),
                "shared execution requires explicit approval of deterministic operators",
            )?;
            // Upper bound before any I/O, even if every logical input differs.
            check(
                template.binding_count() <= (128 * 1024 * 1024 / 8) / count,
                "distinct input keys exceed 128 MiB; reduce grid size",
            )?;
        }
        let mut receipts = Vec::new();
        let mut seen = HashSet::new();
        let mut tables = Vec::new();
        let mut stages = Vec::new();
        let mut submitted_solves = 0usize;
        for (step, stage) in self.spec.stages.iter().enumerate() {
            let (slots, firsts) = self.representatives(step, count, &tables)?;
            let mut table = Table {
                receipt_base: receipts.len(),
                fields: stage
                    .fields
                    .iter()
                    .map(|field| format!("{}.{field}", stage.id))
                    .collect(),
                slots,
                rows: Vec::with_capacity(firsts.len()),
            };
            for (wave_index, wave) in firsts.chunks(CHUNK * window).enumerate() {
                let mut batches = Vec::new();
                let mut groups = Vec::new();
                for (within, chunk) in wave.chunks(CHUNK).enumerate() {
                    let points = chunk
                        .iter()
                        .map(|&i| self.hydrate(i, &tables))
                        .collect::<SdkResult<Vec<_>>>()?;
                    let first = (wave_index * window + within) * CHUNK;
                    let mut batch = self.batch(step, first, &points)?;
                    // A shared job must never collide with a full-grid resume ticket.
                    batch.graph.id = format!(
                        "distinct-{}-{step}-{first}",
                        &self.info.program_sha256[..32]
                    );
                    batch.graph.validate_for_execution()?;
                    batches.push(batch);
                    groups.push(points);
                }
                let replies = execute(&batches)?;
                check(
                    batches.len() == replies.len(),
                    "wrong number of replies in shared wave",
                )?;
                for ((batch, reply), mut points) in batches.iter().zip(replies).zip(groups) {
                    receipts.push(self.accept(batch, &reply, step, &mut points, &mut seen)?);
                    for point in points {
                        let values = table
                            .fields
                            .iter()
                            .map(|key| {
                                point
                                    .values
                                    .get(key)
                                    .copied()
                                    .ok_or_else(|| invalid("missing accepted stage field"))
                            })
                            .collect::<SdkResult<_>>()?;
                        table.rows.push(Measured {
                            case_id: point.id,
                            values,
                        });
                    }
                }
            }
            check(
                table.rows.len() == firsts.len(),
                "incomplete representative table",
            )?;
            submitted_solves += table.rows.len();
            stages.push(StageWork {
                stage: stage.id.clone(),
                operator_id: stage.operator_id.clone(),
                evaluated: count,
                submitted: table.rows.len(),
                jobs: receipts.len() - table.receipt_base,
            });
            tables.push(table);
        }
        let mut designs = Vec::with_capacity(self.info.designs);
        for i in 0..count {
            let point = self.hydrate(i, &tables)?;
            let sample = self.assess(&point)?;
            observe(DistinctObservation {
                design: point.design + 1,
                values: &point.values,
                evaluation: &sample,
                sources: tables.iter().map(|t| t.source(i)).collect(),
            })?;
            self.record(&mut designs, &point, sample);
        }
        Ok(DistinctReport {
            schema_version: "kyuubiki.robust-distinct-report/v1",
            program_id: self.spec.id.clone(),
            preview: self.info.clone(),
            submitted_solves,
            stages,
            direction: self.spec.objective.direction,
            objective_unit: self.spec.objective.unit.clone(),
            receipts,
            ranking: rank(designs, self.spec.objective.direction),
        })
    }
}
