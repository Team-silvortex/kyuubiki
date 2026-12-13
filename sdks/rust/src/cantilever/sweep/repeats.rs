//! Re-clamping trials of one physical specimen per thickness. Neither the
//! held-out load nor the other specimen is allowed to tighten the fit.
use super::calibration::{below, stiffness_factor};
use super::{BiasCheck, BiasRanges, CalibrationRequest, ObservationRequest, ResultOf, TipReadings};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_MOUNTS: usize = 12;
const SCHEMA: &str = "kyuubiki.cantilever-mounts/v1";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    schema: String,
    input: RepeatRequest,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Mount {
    /// Unique within the specimen; different thicknesses can reuse an ID.
    pub id: u32,
    pub sample: TipReadings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RepeatRequest {
    pub observation: ObservationRequest,
    pub mounts: Vec<Mount>,
}

#[derive(Debug, Serialize)]
pub struct RepeatReport {
    pub input: RepeatRequest,
    pub specimens: [SpecimenReview; 2],
    /// One value of the same single-factor explanation must fit both specimens.
    pub shared_bias: Option<BiasRanges>,
}

#[derive(Debug, Serialize)]
pub struct SpecimenReview {
    pub target_nm: u32,
    pub rows: Vec<MountReview>,
    /// Descriptive only. Includes every fit, even if its third load disagrees.
    pub dispersion: Option<Dispersion>,
    /// Only available after three compatible mounts, all holdouts included.
    pub common_gpa: Option<[f64; 2]>,
    /// Independent post-check using all three loads, never used for prediction.
    pub bias: Option<BiasCheck>,
}

#[derive(Debug, Serialize)]
pub struct Dispersion {
    pub count: usize,
    pub mean_gpa: f64,
    pub sample_sd_gpa: Option<f64>,
    pub cv_pct: Option<f64>,
}

#[derive(Debug, Serialize)]
pub struct MountReview {
    pub id: u32,
    pub effective_gpa: Option<f64>,
    pub holdout_ok: Option<bool>,
    /// Would removing just this row restore compatibility? Never auto-exclude.
    pub review: bool,
    /// Predict this third reading from the opposite specimen alone.
    pub cross: Option<CrossCheck>,
}

#[derive(Debug, Serialize)]
pub struct CrossCheck {
    pub predicted_um: [f64; 2],
    pub consistent: bool,
}

fn dispersion(rows: &[MountReview]) -> ResultOf<Option<Dispersion>> {
    let mut count = 0;
    let (mut mean, mut m2) = (0., 0.);
    for x in rows.iter().filter_map(|r| r.effective_gpa) {
        count += 1;
        let diff = x - mean;
        mean += diff / count as f64;
        m2 += diff * (x - mean);
    }
    if count == 0 {
        return Ok(None);
    }
    if !m2.is_finite() || m2 < 0. {
        return Err("modulus dispersion outside numeric range".into());
    }
    let sd = (count > 1).then(|| (m2 / (count - 1) as f64).sqrt());
    Ok(Some(Dispersion {
        count,
        mean_gpa: mean,
        sample_sd_gpa: sd,
        cv_pct: sd.map(|s| 100. * (s / mean)),
    }))
}

pub(super) fn intersect(a: [f64; 2], b: [f64; 2]) -> Option<[f64; 2]> {
    let lo = a[0].max(b[0]);
    let hi = a[1].min(b[1]);
    (!below(hi, lo)).then_some([lo, hi.max(lo)])
}

fn common(obs: ObservationRequest, mounts: &[Mount], omit: Option<u32>) -> Option<[f64; 2]> {
    let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
    let sensor = f64::from(obs.sensor_nm) / 1000.;
    let mut t = [0., f64::INFINITY];
    let mut fit = t;
    let mut check = t;
    for m in mounts.iter().filter(|m| Some(m.id) != omit) {
        let s = m.sample;
        // A single part must have one true thickness and one compliance.
        // Intersecting per-run E ranges alone would allow different thicknesses.
        t = intersect(t, [s.thickness_mm - gauge, s.thickness_mm + gauge])?;
        fit = intersect(fit, s.compliance(0, sensor))?;
        fit = intersect(fit, s.compliance(1, sensor))?;
        check = intersect(check, s.compliance(2, sensor))?;
    }
    intersect(fit, check)?;
    let p = obs.search.plan;
    Some([
        stiffness_factor(p, t[1]) / fit[1],
        stiffness_factor(p, t[0]) / fit[0],
    ])
}

fn predict(obs: ObservationRequest, s: TipReadings, e: [f64; 2]) -> ResultOf<CrossCheck> {
    let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
    let sensor = f64::from(obs.sensor_nm) / 1000.;
    let (t, f, u, a) = (s.thickness_mm, s.loads_n[2], s.tips_um[2], s.force_error_n);
    let p = obs.search.plan;
    let lo = stiffness_factor(p, t + gauge) * (f - a) / e[1] - sensor;
    let hi = stiffness_factor(p, t - gauge) * (f + a) / e[0] + sensor;
    if !lo.is_finite() || !hi.is_finite() {
        return Err("cross prediction outside numeric range".into());
    }
    Ok(CrossCheck {
        predicted_um: [lo, hi],
        consistent: !below(u, lo) && !below(hi, u),
    })
}

impl RepeatRequest {
    /// Publish only validated inputs, never cached conclusions or local paths.
    pub fn save_new(&self, folder: &Path) -> ResultOf<String> {
        self.estimate()?;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
        let name = format!("Kyuubiki-mounts-{stamp}.json");
        super::journal::retain(
            folder,
            &name,
            &serde_json::json!({"schema":SCHEMA,"input":self}),
        )?;
        Ok(name)
    }

    /// Re-evaluate an archive only under the observation conditions it recorded.
    pub fn reopen(path: &Path, observation: ObservationRequest) -> ResultOf<RepeatReport> {
        let (value, _) = super::journal::read(path)?;
        let archive: Archive = serde_json::from_value(value)?;
        if archive.schema != SCHEMA
            || serde_json::to_value(archive.input.observation)?
                != serde_json::to_value(observation)?
        {
            return Err("mount archive does not match the observation settings".into());
        }
        archive.input.estimate()
    }

    pub fn estimate(&self) -> ResultOf<RepeatReport> {
        if self.mounts.is_empty() || self.mounts.len() > 2 * MAX_MOUNTS {
            return Err("expected one to twelve mounts per specimen".into());
        }
        let obs = self.observation;
        let pair = obs
            .estimate()?
            .pair_nm
            .ok_or("no observable thickness pair")?;
        let mut groups = [Vec::new(), Vec::new()];
        for &m in &self.mounts {
            if m.id == 0
                || m.sample.source != self.mounts[0].sample.source
                || !pair.contains(&m.sample.target_nm)
            {
                return Err("check mount identity, source and thickness target".into());
            }
            groups[usize::from(m.sample.target_nm == pair[1])].push(m);
        }
        let review = |i: usize| -> ResultOf<SpecimenReview> {
            let mounts = &groups[i];
            if mounts.len() > MAX_MOUNTS {
                return Err("at most twelve mounts per specimen".into());
            }
            let mut rows = Vec::new();
            for m in mounts {
                if rows.iter().any(|row: &MountReview| row.id == m.id) {
                    return Err("duplicate mount for one specimen".into());
                }
                let calibration = CalibrationRequest {
                    observation: obs,
                    sample: m.sample,
                }
                .for_pair(pair)?;
                rows.push(MountReview {
                    id: m.id,
                    effective_gpa: calibration.fit.as_ref().map(|f| f.effective_gpa),
                    holdout_ok: calibration.fit.map(|f| f.consistent),
                    review: false,
                    cross: None,
                });
            }
            let mut common_gpa = None;
            if mounts.len() >= 3 {
                common_gpa = common(obs, mounts, None);
                if common_gpa.is_none() {
                    for row in &mut rows {
                        row.review = common(obs, mounts, Some(row.id)).is_some();
                    }
                }
            }
            Ok(SpecimenReview {
                target_nm: pair[i],
                dispersion: dispersion(&rows)?,
                rows,
                common_gpa,
                bias: (mounts.len() >= 3).then(|| BiasCheck::analyze(obs, mounts)),
            })
        };
        let mut specimens = [review(0)?, review(1)?];
        for i in 0..2 {
            if let Some(e) = specimens[1 - i].common_gpa {
                for (row, m) in specimens[i].rows.iter_mut().zip(&groups[i]) {
                    row.cross = Some(predict(obs, m.sample, e)?);
                }
            }
        }
        let [a, b] = &specimens;
        let shared_bias = a
            .bias
            .as_ref()
            .and_then(|v| v.ranges)
            .zip(b.bias.as_ref().and_then(|v| v.ranges))
            .map(|(a, b)| a.shared(b));
        Ok(RepeatReport {
            input: self.clone(),
            specimens,
            shared_bias,
        })
    }
}
