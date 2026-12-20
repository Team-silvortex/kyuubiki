use super::{
    Level, Mode, PROGRAM, Program, Values, check, digest, expression::Template, graph, invalid,
};
use crate::{SdkResult, WorkflowGraphDefinition};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

pub(super) const CHUNK: usize = 32;
const MAX_POINTS: usize = 65_536;

#[derive(Debug, Clone, Serialize)]
pub struct Preview {
    pub program_sha256: String,
    pub designs: usize,
    pub cases_per_design: usize,
    /// Zero is always the nominal sample. Other levels are simultaneous deviations.
    pub samples: Vec<Values>,
    pub solves: usize,
    pub workflow_jobs: usize,
}

pub struct Plan {
    pub(super) spec: Program,
    pub(super) info: Preview,
    pub(super) templates: Vec<Template>,
}

pub(super) struct Choice {
    pub levels: BTreeMap<String, String>,
    pub values: Values,
}

pub(super) struct Point {
    pub id: String,
    pub design: usize,
    pub case: usize,
    pub sample: usize,
    pub values: Values,
}

fn name(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn claim(names: &mut BTreeSet<String>, s: &str) -> SdkResult<()> {
    check(
        name(s) && names.insert(s.into()),
        "invalid or duplicate identifier",
    )
}

fn bind(levels: &[Level], known: &mut BTreeSet<String>, design: bool) -> SdkResult<()> {
    check(
        (1..=1024).contains(&levels.len()),
        "expected 1..1024 levels",
    )?;
    let first = &levels[0].values;
    check(
        (!design || !first.is_empty()) && first.len() <= 32,
        "invalid parameter count",
    )?;
    for key in first.keys() {
        claim(known, key)?;
    }
    let mut ids = BTreeSet::new();
    for level in levels {
        claim(&mut ids, &level.id)?;
        check(
            first.keys().eq(level.values.keys()) && level.values.values().all(|v| v.is_finite()),
            "all levels of an axis must bind the same finite parameters",
        )?;
    }
    Ok(())
}

fn sample_grid(p: &Program, known: &BTreeSet<String>) -> SdkResult<Vec<Values>> {
    let mut rows = vec![Values::new()];
    let mut baseline = Values::new();
    for band in &p.uncertainties {
        let key = &band.variable;
        check(
            known.contains(key) && baseline.insert(key.clone(), 0.).is_none(),
            "unknown or repeated uncertain variable",
        )?;
        band.radius.validate(known)?;
        let interior = &band.interior;
        check(
            interior.iter().all(|v| *v > -1. && *v < 1.)
                && interior.windows(2).all(|w| w[0] < w[1]),
            "interior factors must increase within (-1,1)",
        )?;
        check(
            interior.len() <= 15 && rows.len() * (2 + interior.len()) <= 256,
            "too many deviation combinations",
        )?;
        let mut next = Vec::new();
        for row in rows {
            for &t in std::iter::once(&-1.)
                .chain(interior)
                .chain(std::iter::once(&1.))
            {
                let mut sample = row.clone();
                sample.insert(key.clone(), t);
                next.push(sample);
            }
        }
        rows = next;
    }
    rows.retain(|r| *r != baseline);
    rows.insert(0, baseline);
    Ok(rows)
}

impl Program {
    /// Validate before I/O. The caller, not a proposed document, grants operators and budget.
    pub fn compile(mut self, allowed: &[&str], max_solves: usize) -> SdkResult<Plan> {
        check(
            self.schema_version == PROGRAM && name(&self.id),
            "unsupported schema or invalid id",
        )?;
        check(
            (1..=8).contains(&self.max_parallel_solves),
            "max_parallel_solves outside 1..8",
        )?;
        check(
            (1..=16).contains(&self.variables.len())
                && self.uncertainties.len() <= 8
                && self.derived.len() <= 64
                && (1..=8).contains(&self.stages.len())
                && (1..=32).contains(&self.constraints.len()),
            "invalid program cardinality",
        )?;
        check(
            serde_json::to_vec(&self)?.len() <= 2 * 1024 * 1024,
            "program exceeds 2 MiB",
        )?;
        let mut known = BTreeSet::new();
        let mut ids = BTreeSet::new();
        let mut designs = 1usize;
        for axis in &self.variables {
            claim(&mut ids, &axis.id)?;
            bind(&axis.levels, &mut known, true)?;
            designs *= axis.levels.len();
            check(designs <= 4096, "exceeds 4096 designs")?;
        }
        bind(&self.cases, &mut known, false)?;
        check(known.len() <= 128, "too many parameters")?;
        let samples = sample_grid(&self, &known)?;
        let points = designs * self.cases.len() * samples.len();
        let solves = points
            .checked_mul(self.stages.len())
            .ok_or_else(|| invalid("solve count overflow"))?;
        check(
            solves <= max_solves.min(MAX_POINTS),
            "requested solves exceed the host budget or 65536",
        )?;
        for binding in &self.derived {
            binding.value.validate(&known)?;
            claim(&mut known, &binding.id)?;
        }
        // A downstream crate can enable serde_json/preserve_order by feature
        // unification. Keep the v1 fingerprints independent of that choice.
        for stage in &mut self.stages {
            stage.model.sort_all_objects();
        }
        let mut templates = vec![];
        let mut stages = BTreeSet::new();
        for step in &self.stages {
            claim(&mut stages, &step.id)?;
            check(
                step.operator_id
                    .strip_prefix("solve.")
                    .is_some_and(|id| !id.is_empty() && !id.contains(char::is_whitespace))
                    && allowed.contains(&step.operator_id.as_str()),
                "operator not allowed by host",
            )?;
            templates.push(Template::compile(&step.model, &known)?);
            for field in &step.fields {
                check(
                    name(field) && known.insert(format!("{}.{}", step.id, field)),
                    "invalid or duplicate stage output",
                )?;
            }
        }
        let mut ids = BTreeSet::new();
        let unit = |s: &str| {
            check(
                (1..=32).contains(&s.len()) && s.trim() == s && !s.chars().any(char::is_control),
                "invalid unit",
            )
        };
        for c in &self.constraints {
            claim(&mut ids, &c.id)?;
            unit(&c.unit)?;
            c.value.validate(&known)?;
            c.limit.validate(&known)?;
        }
        unit(&self.objective.unit)?;
        self.objective.value.validate(&known)?;
        let info = Preview {
            program_sha256: digest(&self)?,
            designs,
            cases_per_design: self.cases.len(),
            samples,
            solves,
            workflow_jobs: points.div_ceil(CHUNK) * self.stages.len(),
        };
        let plan = Plan {
            spec: self,
            info,
            templates,
        };
        for stage in 0..plan.spec.stages.len() {
            plan.graph(stage, 0)?;
        }
        // Validate every known operand, even inside a later solver stage.
        // Unknown solver fields are checked at the corresponding stage barrier.
        for i in 0..points {
            let point = plan.point(i)?;
            for t in &plan.templates {
                t.preflight(&point.values)?;
            }
            for c in &plan.spec.constraints {
                let v = c.value.partial(&point.values)?;
                let limit = c.limit.partial(&point.values)?;
                if let (Some(v), Some(limit)) = (v, limit) {
                    check((v - limit).is_finite(), "non-finite constraint margin")?;
                }
            }
            plan.spec.objective.value.partial(&point.values)?;
        }
        Ok(plan)
    }
}

impl Plan {
    pub fn program(&self) -> &Program {
        &self.spec
    }
    pub fn preview(&self) -> &Preview {
        &self.info
    }

    /// Submission order. Unlike server-issued job IDs, these keys are stable across restarts.
    pub fn workflow_ids(&self) -> impl Iterator<Item = String> + '_ {
        let count = self.info.solves / self.spec.stages.len();
        (0..count).step_by(CHUNK).flat_map(move |first| {
            (0..self.spec.stages.len())
                .map(move |step| graph::graph_id(&self.info.program_sha256, step, first))
        })
    }

    pub(super) fn choice(&self, mut index: usize) -> Choice {
        let mut levels = BTreeMap::new();
        let mut values = Values::new();
        for axis in self.spec.variables.iter().rev() {
            let level = &axis.levels[index % axis.levels.len()];
            index /= axis.levels.len();
            levels.insert(axis.id.clone(), level.id.clone());
            values.extend(level.values.clone());
        }
        Choice { levels, values }
    }

    pub(super) fn point(&self, index: usize) -> SdkResult<Point> {
        let sample = index % self.info.samples.len();
        let case = index / self.info.samples.len() % self.spec.cases.len();
        let design = index / self.info.samples.len() / self.spec.cases.len();
        let mut values = self.choice(design).values;
        values.extend(self.spec.cases[case].values.clone());

        if sample != 0 {
            let nominal = values.clone();
            for band in &self.spec.uncertainties {
                let key = &band.variable;
                let radius = band.radius.eval(&nominal)?;
                check(radius >= 0., "negative uncertainty radius")?;
                let center = nominal[key];
                let factor = self.info.samples[sample][key];
                let delta = match band.mode {
                    Mode::Absolute => radius,
                    Mode::Fraction => radius * center.abs(),
                };
                let value = center + factor * delta;
                check(
                    value.is_finite()
                        && (factor == 0.
                            || radius == 0.
                            || (matches!(band.mode, Mode::Fraction) && center == 0.)
                            || value != center),
                    "non-finite or unresolvable deviation",
                )?;
                values.insert(key.clone(), value);
            }
        }
        for def in &self.spec.derived {
            values.insert(def.id.clone(), def.value.eval(&values)?);
        }
        Ok(Point {
            id: format!("d{}-c{}-s{}", design + 1, case + 1, sample),
            design,
            case,
            sample,
            values,
        })
    }

    pub(super) fn graph(&self, step: usize, first: usize) -> SdkResult<WorkflowGraphDefinition> {
        graph::mapped(
            &self.info.program_sha256,
            &self.spec.stages[step],
            step,
            first,
            self.spec.max_parallel_solves,
        )
    }
}
