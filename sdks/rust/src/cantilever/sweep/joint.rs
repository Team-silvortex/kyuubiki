//! End-loaded beam with a translating and rotating root. All spans belong to
//! one specimen, with the same zero-corrected sensors and fixture stiffness.
use super::calibration::{below, stiffness_factor};
use super::{
    CalibrationRequest, Material, ObservationRequest, ReadingSource, ResultOf, TipReadings,
};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

pub(super) mod design;
pub(super) mod precision;
mod region;
pub(super) mod resources;
pub(super) mod sequence;
mod setup;
use region::{Region, slopes};
pub use setup::{SetupBudget, SetupCase, SetupReport};

const SCHEMA: &str = "kyuubiki.cantilever-joint/v2";

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SpanReadings {
    /// Independently measured free length; both sensors reference a fixed frame.
    pub span_mm: f64,
    pub loads_n: [f64; 3],
    /// Measured from the clamp, not from the free end.
    pub probe_pct: u8,
    pub probe_um: [f64; 3],
    pub tips_um: [f64; 3],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct JointRequest {
    pub observation: ObservationRequest,
    pub source: ReadingSource,
    pub target_nm: u32,
    pub thickness_mm: f64,
    pub force_error_n: f64,
    /// Declared second setpoint. Never infer it from observed forces.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub second_n: Option<f64>,
    pub spans: Vec<SpanReadings>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    schema: String,
    input: JointRequest,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum JointFinding {
    InconsistentFit,
    HoldoutMismatch,
    Unresolved,
    NominalCompatible,
    Ambiguous,
    ModulusRequired,
    FixtureRequired,
    BothRequired,
}

#[derive(Debug, Serialize)]
pub struct JointFit {
    /// Marginal bounds, not independently selectable parameter values.
    pub modulus_gpa: Option<[f64; 2]>,
    pub translation_um_per_n: [f64; 2],
    /// Tip displacement per newton from root rotation at the longest span.
    pub rotation_tip_um_per_n: [f64; 2],
}

#[derive(Debug, Serialize)]
pub struct JointCheck {
    pub span_mm: f64,
    pub probe_um: [f64; 2],
    pub tip_um: [f64; 2],
    /// This pair must be possible at one force, not just inside both bands.
    pub consistent: bool,
}

#[derive(Debug, Serialize)]
pub struct JointReport {
    pub input: JointRequest,
    pub reference_mm: f64,
    pub nominal_gpa: f64,
    pub fit: Option<JointFit>,
    pub checks: Vec<JointCheck>,
    pub finding: JointFinding,
}

impl JointRequest {
    pub fn save_new(&self, folder: &Path) -> ResultOf<String> {
        self.estimate()?;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let name = format!("Kyuubiki-joint-{stamp}.json");
        super::journal::retain(
            folder,
            &name,
            &serde_json::json!({"schema":SCHEMA, "input":self}),
        )?;
        Ok(name)
    }

    pub fn reopen(path: &Path, observation: ObservationRequest) -> ResultOf<JointReport> {
        Self::read_archive(path, observation)?.estimate()
    }

    /// Decode the archive without fitting it. Sequential replay validates
    /// the design up front and each selected reading only when acquired.
    pub fn read_archive(path: &Path, observation: ObservationRequest) -> ResultOf<Self> {
        let (mut value, _) = super::journal::read(path)?;
        if value["schema"] == "kyuubiki.cantilever-joint/v1" {
            let input = &mut value["input"];
            if input.get("second_n").is_some() {
                return Err("legacy joint record cannot override load levels".into());
            }
            for row in input
                .get_mut("spans")
                .and_then(|v| v.as_array_mut())
                .ok_or("missing spans")?
            {
                let fields = row.as_object_mut().ok_or("expected span readings")?;
                if fields.contains_key("probe_pct") || fields.contains_key("probe_um") {
                    return Err("legacy joint record must use the midpoint".into());
                }
                let values = fields.remove("mid_um").ok_or("missing midpoint")?;
                fields.insert("probe_pct".into(), 50.into());
                fields.insert("probe_um".into(), values);
            }
            value["schema"] = SCHEMA.into();
        }
        let archive: Archive = serde_json::from_value(value)?;
        if archive.schema != SCHEMA
            || serde_json::to_value(archive.input.observation)?
                != serde_json::to_value(observation)?
        {
            return Err("joint archive does not match observation settings".into());
        }
        archive.input.validate_layout()?;
        Ok(archive.input)
    }

    fn gauge_request(&self, s: &SpanReadings, tips_um: [f64; 3]) -> CalibrationRequest {
        let mut observation = self.observation;
        if let Some(second) = self.second_n {
            observation.search.plan.loads_n[1] = second;
        }
        CalibrationRequest {
            observation,
            sample: TipReadings {
                source: self.source,
                target_nm: self.target_nm,
                thickness_mm: self.thickness_mm,
                force_error_n: self.force_error_n,
                loads_n: s.loads_n,
                tips_um,
            },
        }
    }

    fn validate_layout(&self) -> ResultOf<()> {
        let pair = self
            .observation
            .estimate()?
            .pair_nm
            .ok_or("no observable pair")?;
        if !(2..=4).contains(&self.spans.len()) {
            return Err("use two to four measured spans for one specimen".into());
        }
        let mut observation = self.observation;
        if self.thickness_mm <= f64::from(observation.search.capability.error_nm) / 1e6 {
            return Err("measurement uncertainty must be smaller than thickness".into());
        }
        if let Some(second) = self.second_n {
            let loads = &mut observation.search.plan.loads_n;
            if !(loads[1]..loads[2]).contains(&second) {
                return Err("second setpoint outside the tested load envelope".into());
            }
            loads[1] = second;
            if !design::separated(*loads, observation.load_pct, self.force_error_n) {
                return Err("joint load windows overlap".into());
            }
        }
        for (k, s) in self.spans.iter().enumerate() {
            if !(10..=90).contains(&s.probe_pct) {
                return Err("interior probe must be at 10 to 90 percent of free span".into());
            }
            if !(10.0..=5000.).contains(&s.span_mm)
                || s.span_mm < 10. * self.thickness_mm
                || self.spans[..k]
                    .iter()
                    .any(|r| !below(r.span_mm.min(s.span_mm), r.span_mm.max(s.span_mm)))
            {
                return Err("use different free spans with L >= 10 t".into());
            }
        }
        self.gauge_request(&self.spans[0], self.spans[0].tips_um)
            .validate_specimen(pair)
    }

    fn validate(&self) -> ResultOf<()> {
        self.validate_layout()?;
        self.validate_points()
    }

    fn validate_points(&self) -> ResultOf<()> {
        for s in &self.spans {
            for values in [s.probe_um, s.tips_um] {
                self.gauge_request(s, values).validate_series(s.span_mm)?;
            }
        }
        Ok(())
    }

    pub fn estimate(&self) -> ResultOf<JointReport> {
        self.validate()?;
        let obs = self.observation;
        let sensor = f64::from(obs.sensor_nm) / 1000.;
        let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
        let reference_mm = self.spans.iter().map(|s| s.span_mm).fold(0., f64::max);
        let mut plan = obs.search.plan;
        plan.span_mm = reference_mm;
        let nominal_gpa = plan.youngs_gpa[usize::from(obs.material == Material::B)];
        let mut report = JointReport {
            input: self.clone(),
            nominal_gpa,
            reference_mm,
            fit: None,
            checks: Vec::new(),
            finding: JointFinding::InconsistentFit,
        };
        let mut training = Region::new();
        for s in &self.spans {
            training.include(s, reference_mm, sensor, self.force_error_n, 0..2);
        }
        let Some(vertices) = training.vertices() else {
            return Ok(report);
        };
        let k = [self.thickness_mm + gauge, self.thickness_mm - gauge]
            .map(|t| stiffness_factor(plan, t));
        let (modulus_gpa, finding) =
            training.classify(vertices.bounds([1., 0., 0.]), k, nominal_gpa);
        report.fit = Some(JointFit {
            modulus_gpa,
            translation_um_per_n: vertices.bounds([0., 1., 0.]),
            rotation_tip_um_per_n: vertices.bounds([0., 0., 1.]),
        });
        let mut all = training.clone();
        for s in &self.spans {
            let predict = |row| {
                let [a, b] = vertices.bounds(row);
                [
                    a * (s.loads_n[2] - self.force_error_n) - sensor,
                    b * (s.loads_n[2] + self.force_error_n) + sensor,
                ]
            };
            let [probe, tip] = slopes(s.span_mm / reference_mm, s.probe_pct);
            let mut one = training.clone();
            for region in [&mut one, &mut all] {
                region.include(s, reference_mm, sensor, self.force_error_n, 2..3);
            }
            report.checks.push(JointCheck {
                span_mm: s.span_mm,
                probe_um: predict(probe),
                tip_um: predict(tip),
                consistent: one.vertices().is_some(),
            });
        }
        // A third reading may veto the whole result, but cannot tighten a
        // training bound or change which effects the first two loads require.
        report.finding = if report.checks.iter().any(|c| !c.consistent) || all.vertices().is_none()
        {
            JointFinding::HoldoutMismatch
        } else {
            finding
        };
        Ok(report)
    }
}

impl Region {
    fn classify(
        &self,
        bounds: [f64; 2],
        k: [f64; 2],
        nominal_gpa: f64,
    ) -> (Option<[f64; 2]>, JointFinding) {
        Self::classify_projected(bounds, self.rigid(), k, nominal_gpa)
    }

    fn classify_projected(
        [lo, hi]: [f64; 2],
        rigid: Option<[f64; 2]>,
        k: [f64; 2],
        nominal_gpa: f64,
    ) -> (Option<[f64; 2]>, JointFinding) {
        if !below(0., lo) || !(k[1] / lo).is_finite() {
            return (None, JointFinding::Unresolved);
        }
        let nominal = k.map(|x| x / nominal_gpa);
        let fixture_only = !below(hi, nominal[0]) && !below(nominal[1], lo);
        let finding = match (rigid, fixture_only) {
            (Some(r), true) if super::repeats::intersect(r, nominal).is_some() => {
                JointFinding::NominalCompatible
            }
            (Some(_), true) => JointFinding::Ambiguous,
            (Some(_), false) => JointFinding::ModulusRequired,
            (None, true) => JointFinding::FixtureRequired,
            (None, false) => JointFinding::BothRequired,
        };
        (Some([k[0] / hi, k[1] / lo]), finding)
    }
}
