//! Bounded process and gauge errors for already verified thicknesses.
//! No distribution, yield, or independence assumption. Integer nanometres
//! keep contact between the closed reading intervals distinguishable from a gap.
use super::{MAX_STUDIES, Material, ResultOf, Summary, microns};
use serde::{Deserialize, Serialize};

const NM_PER_UM: u32 = 1000;
const MAX_UM: u32 = 100_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Capability {
    /// Machine setpoint increment, referenced to zero thickness.
    pub step_nm: u32,
    /// Maximum absolute deviation from a setpoint, not added to design tolerance.
    pub process_nm: u32,
    /// Absolute error bound for one reading, including quantization.
    pub error_nm: u32,
}

pub(super) fn nm(v: f64) -> ResultOf<u32> {
    let n = (v * 1000.).round() as u32;
    if f64::from(n) / 1000. != v {
        return Err("use nonnegative whole nanometres".into());
    }
    Ok(n)
}

impl Capability {
    /// Convenience for micron-based clients. Reject rather than round a
    /// finer bound onto the passing side of the separation threshold.
    pub fn from_um(step: f64, process: f64, error: f64) -> ResultOf<Self> {
        let value = Self {
            step_nm: nm(step)?,
            process_nm: nm(process)?,
            error_nm: nm(error)?,
        };
        value.validate()?;
        Ok(value)
    }

    pub(super) fn validate(self) -> ResultOf<()> {
        if self.step_nm == 0
            || self.step_nm.max(self.process_nm).max(self.error_nm) > MAX_UM * NM_PER_UM
        {
            return Err("expected a positive step and bounds up to 100 mm".into());
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Target {
    pub material: Material,
    pub thickness_um: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManufacturingRequest {
    pub verified_um: u32,
    /// Only include candidates that met the original constraints.
    pub targets: Vec<Target>,
    pub capability: Capability,
}

#[derive(Debug, Serialize)]
pub struct Window {
    pub target: Target,
    pub on_grid: bool,
    pub part_nm: [i64; 2],
    pub reading_nm: [i64; 2],
}

#[derive(Debug, Serialize)]
pub struct Separation {
    pub material: Material,
    pub lower_um: u32,
    pub upper_um: u32,
    /// Positive: separated. Zero: touching (ambiguous). Negative: overlap.
    pub part_gap_nm: i64,
    pub reading_gap_nm: i64,
}

#[derive(Debug, Serialize)]
pub struct ManufacturingScreen {
    pub input: ManufacturingRequest,
    pub covered: bool,
    pub rows: Vec<Window>,
    /// Neighbours among covered, settable targets of the same material.
    pub pairs: Vec<Separation>,
}

impl Summary {
    pub fn manufacturing(&self, capability: Capability) -> ResultOf<ManufacturingScreen> {
        let mut targets = Vec::new();
        for row in &self.candidates {
            if row.over_tip || row.over_stress || row.over_mass {
                continue;
            }
            let material = match row.material {
                "A" => Material::A,
                "B" => Material::B,
                _ => return Err("unknown material".into()),
            };
            targets.push(Target {
                material,
                thickness_um: microns(row.thickness_mm)?,
            });
        }
        ManufacturingRequest {
            verified_um: self
                .tolerance_mm
                .map(microns)
                .transpose()?
                .unwrap_or_default(),
            targets,
            capability,
        }
        .screen()
    }
}

impl ManufacturingRequest {
    /// Geometry-only preview. A narrower process fits the verified interval;
    /// a wider one needs a fresh mechanical study, not an extrapolation.
    pub fn screen(self) -> ResultOf<ManufacturingScreen> {
        let c = self.capability;
        c.validate()?;
        if self.verified_um > MAX_UM || self.targets.len() > MAX_STUDIES * 2 {
            return Err("invalid manufacturing sweep".into());
        }
        let covered = c.process_nm <= self.verified_um * NM_PER_UM;
        let mut targets = self.targets.clone();
        targets.sort_unstable_by_key(|t| (t.material == Material::B, t.thickness_um));
        let mut rows = Vec::new();
        let mut pairs = Vec::new();
        let mut previous: Option<Target> = None;
        for (i, &t) in targets.iter().enumerate() {
            if !(100..=MAX_UM).contains(&t.thickness_um)
                || self.verified_um > t.thickness_um - 100
                || self.verified_um > MAX_UM - t.thickness_um
                || (i > 0 && targets[i - 1] == t)
            {
                return Err("invalid or duplicate manufacturing target".into());
            }
            let center = t.thickness_um * NM_PER_UM;
            if c.process_nm >= center {
                return Err("process bound must be smaller than thickness".into());
            }
            let on_grid = center.is_multiple_of(c.step_nm);
            let window = |half: u32| {
                [
                    i64::from(center) - i64::from(half),
                    i64::from(center) + i64::from(half),
                ]
            };
            rows.push(Window {
                target: t,
                on_grid,
                part_nm: window(c.process_nm),
                reading_nm: window(c.process_nm + c.error_nm),
            });
            if !covered || !on_grid {
                continue;
            }
            if let Some(low) = previous.filter(|low| low.material == t.material) {
                let delta = (t.thickness_um - low.thickness_um) * NM_PER_UM;
                let part_gap_nm = i64::from(delta) - 2 * i64::from(c.process_nm);
                pairs.push(Separation {
                    material: t.material,
                    lower_um: low.thickness_um,
                    upper_um: t.thickness_um,
                    part_gap_nm,
                    reading_gap_nm: part_gap_nm - 2 * i64::from(c.error_nm),
                });
            }
            previous = Some(t);
        }
        pairs.sort_by_key(|pair| pair.reading_gap_nm);
        Ok(ManufacturingScreen {
            input: self,
            covered,
            rows,
            pairs,
        })
    }
}
