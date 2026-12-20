//! A single native check of an approved grid coordinate, not a workflow
//! submission or a certificate that the rest of the design passed.
use super::{
    Evaluation, Plan, Preview, Ranking, Values, check, evaluate::rank, graph::same_input, invalid,
};
use crate::SdkResult;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeMap, btree_map::Entry};

#[derive(Debug, Serialize)]
pub struct PointProbe {
    pub design: usize,
    pub values: Values,
    pub evaluation: Evaluation,
}

/// A logical grid observation. Several observations may share one physical input.
pub struct ProbeReading<'a> {
    pub design: usize,
    pub values: &'a Values,
    pub evaluation: &'a Evaluation,
}

/// A native probe, not an Orchestra submission. Counts include only calls
/// whose complete input echo and requested metrics were verified.
#[derive(Debug, Serialize)]
pub struct GridProbe {
    pub preview: Preview,
    pub measured: BTreeMap<String, usize>,
    pub ranking: Ranking,
}

impl Plan {
    fn native_values(
        &self,
        i: usize,
        values: &Values,
        execute: &mut impl FnMut(&str, &Value) -> SdkResult<Value>,
    ) -> SdkResult<Vec<f64>> {
        let step = &self.spec.stages[i];
        let model = self.templates[i].render(values)?;
        let response = execute(&step.operator_id, &model)?;
        if !same_input(&response["input"], &model) {
            return Err(invalid(format!(
                "{}: mismatched native model echo",
                step.id
            )));
        }
        step.fields
            .iter()
            .map(|key| {
                response
                    .get(key)
                    .and_then(Value::as_f64)
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| invalid(format!("missing native metric {}.{key}", step.id)))
            })
            .collect()
    }

    /// Run one selected point without creating or impersonating Orchestra jobs.
    /// Design and case numbers start at one. Sample 0 is nominal; the remaining
    /// sample numbers index Preview.samples. Use a trusted, caller-owned adapter
    /// returning the native response (with the complete physical input echo).
    /// Dispatch always uses the operators and templates approved at compilation.
    pub fn probe_with(
        &self,
        design: usize,
        case: usize,
        sample: usize,
        mut execute: impl FnMut(&str, &Value) -> SdkResult<Value>,
    ) -> SdkResult<PointProbe> {
        let cases = self.info.cases_per_design;
        let samples = self.info.samples.len();
        check(
            (1..=self.info.designs).contains(&design)
                && (1..=cases).contains(&case)
                && sample < samples,
            "invalid probe coordinates",
        )?;
        let mut point = self.point(((design - 1) * cases + case - 1) * samples + sample)?;
        for (i, step) in self.spec.stages.iter().enumerate() {
            let outputs = self.native_values(i, &point.values, &mut execute)?;
            for (key, value) in step.fields.iter().zip(outputs) {
                point.values.insert(format!("{}.{key}", step.id), value);
            }
        }
        Ok(PointProbe {
            design,
            evaluation: self.assess(&point)?,
            values: point.values,
        })
    }
    /// Stream an approved grid to a trusted native adapter, sharing only exact
    /// inputs to explicitly declared deterministic stages in this invocation.
    /// No synthetic workflow tickets are issued. A failed measurement or sink
    /// aborts the entire grid; callers should publish only after success.
    pub fn probe_grid_with(
        &self,
        deterministic: &[&str],
        mut execute: impl FnMut(&str, &Value) -> SdkResult<Value>,
        mut observe: impl FnMut(ProbeReading<'_>) -> SdkResult<()>,
    ) -> SdkResult<GridProbe> {
        let count = self.info.solves / self.spec.stages.len();
        let mut values_per_row = 0;
        let mut caches = Vec::new();
        for (stage, template) in self.spec.stages.iter().zip(&self.templates) {
            check(
                deterministic.contains(&stage.operator_id.as_str()),
                "native sharing requires explicit approval of deterministic operators",
            )?;
            values_per_row += template.binding_count() + stage.fields.len();
            caches.push(BTreeMap::new());
        }
        check(
            values_per_row <= (128 * 1024 * 1024 / 8) / count,
            "native key and metric payload exceeds 128 MiB; reduce grid size",
        )?;
        let mut designs = Vec::with_capacity(self.info.designs);
        for j in 0..count {
            let mut point = self.point(j)?;
            for (i, cache) in caches.iter_mut().enumerate() {
                let stage = &self.spec.stages[i];
                let key = self.templates[i].exact_key(&point.values)?;
                let metrics = match cache.entry(key) {
                    Entry::Occupied(o) => o.into_mut(),
                    Entry::Vacant(v) => {
                        v.insert(self.native_values(i, &point.values, &mut execute)?)
                    }
                };
                for (field, &value) in stage.fields.iter().zip(metrics.iter()) {
                    point.values.insert(format!("{}.{field}", stage.id), value);
                }
            }
            let evaluation = self.assess(&point)?;
            observe(ProbeReading {
                design: point.design + 1,
                values: &point.values,
                evaluation: &evaluation,
            })?;
            self.record(&mut designs, &point, evaluation);
        }
        let measured = self
            .spec
            .stages
            .iter()
            .zip(caches)
            .map(|(stage, cache)| (stage.id.clone(), cache.len()))
            .collect();
        Ok(GridProbe {
            preview: self.info.clone(),
            measured,
            ranking: rank(designs, self.spec.objective.direction),
        })
    }
}
