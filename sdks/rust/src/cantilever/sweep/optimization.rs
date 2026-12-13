//! Zero-origin machine grid search for a force-controlled rectangular beam.
//! Search nominal thicknesses, not just previously sampled points. Retain
//! continuous physical constraints to 1 nm, rounded into the feasible set.
use super::{Capability, Material, Plan, ResultOf, Search, Summary, Variation, first, microns};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OptimizationRequest {
    pub plan: Plan,
    pub variation: Variation,
    pub max_mass_g: Option<f64>,
    pub capability: Capability,
}

#[derive(Debug, Serialize)]
pub struct ManufacturingOptimum {
    pub input: OptimizationRequest,
    pub materials: [ProcessDesign; 2],
}

/// Compact representation even when the machine grid has millions of points.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Setpoints {
    pub first_nm: u32,
    pub last_nm: u32,
    pub count: u32,
}

#[derive(Debug, Serialize)]
pub struct ProcessDesign {
    pub material: Material,
    /// True thickness and acceptable readings (not nominal setpoints).
    pub part_nm: Option<[u32; 2]>,
    pub accept_nm: Option<[u32; 2]>,
    /// All parts conform when the process bound holds.
    pub physical: Option<Setpoints>,
    /// Every possible reading also fits inside the acceptance interval.
    pub assured: Option<Setpoints>,
    /// Maximum number of assured setpoints with disjoint reading windows.
    pub distinguishable: u32,
    /// Maximum two-sided thickness room; lower mass wins an exact tie.
    /// Conditional on inspection when 'assured' is empty.
    pub balanced_nm: Option<u32>,
    /// One-at-a-time capability limits at the best grid point, fixing the
    /// other bound. None means that even zero would not suffice.
    pub max_process_nm: Option<u32>,
    pub max_error_nm: Option<u32>,
}

impl Summary {
    /// Reuse the recorded limits and material/load variations. The new
    /// process bound replaces (does not add to) the old thickness tolerance.
    pub fn optimize_manufacturing(&self, capability: Capability) -> ResultOf<ManufacturingOptimum> {
        OptimizationRequest {
            plan: self.plan,
            variation: self.variation.unwrap_or_default(),
            max_mass_g: self.limits().max_mass_g,
            capability,
        }
        .optimize()
    }
}

fn inset([lo, hi]: [u32; 2], amount: u32) -> Option<[u32; 2]> {
    (lo <= hi && amount <= (hi - lo) / 2).then(|| [lo + amount, hi - amount])
}

fn grid([lo, hi]: [u32; 2], [min, max]: [u32; 2], step: u32) -> Option<Setpoints> {
    let start = lo.max(min).div_ceil(step);
    let end = hi.min(max) / step;
    (start <= end).then(|| Setpoints {
        first_nm: start * step,
        last_nm: end * step,
        count: end - start + 1,
    })
}

fn design(material: Material, range: [u32; 2], nominal: [u32; 2], c: Capability) -> ProcessDesign {
    let step = c.step_nm;
    let part_nm = inset(range, 0);
    let accept_nm = inset(range, c.error_nm);
    let physical = inset(range, c.process_nm).and_then(|r| grid(r, nominal, step));
    // From a reading r alone we can certify [r-U,r+U] inside the allowed
    // part range. Readings themselves range over x ± (P+U), hence P+2U
    // for this stronger guarantee only. U never changes the mechanics.
    let reading_radius = c.process_nm + c.error_nm;
    let assured = accept_nm
        .and_then(|r| inset(r, reading_radius))
        .and_then(|r| grid(r, nominal, step));
    let distinguishable = assured.as_ref().map_or(0, |r| {
        let stride = 2 * reading_radius / step + 1;
        (r.count - 1) / stride + 1
    });
    let best = part_nm.and_then(|r| grid(r, nominal, step)).map(|r| {
        // Round midpoint to nearest machine increment, ties down. Clip the
        // setpoint, not the physical interval, to the nominal search range.
        let index = (range[0] + range[1] + step - 1) / (2 * step);
        let t = (index * step).clamp(r.first_nm, r.last_nm);
        (t, (t - range[0]).min(range[1] - t))
    });
    ProcessDesign {
        material,
        part_nm,
        accept_nm,
        physical,
        assured,
        distinguishable,
        balanced_nm: best
            .filter(|&(_, room)| room >= c.process_nm)
            .map(|(t, _)| t),
        max_process_nm: best.and_then(|(_, room)| room.checked_sub(2 * c.error_nm)),
        max_error_nm: best
            .and_then(|(_, room)| room.checked_sub(c.process_nm))
            .map(|left| left / 2),
    }
}

impl OptimizationRequest {
    pub fn optimize(self) -> ResultOf<ManufacturingOptimum> {
        self.capability.validate()?;
        if self.max_mass_g.is_some_and(|m| !m.is_finite() || m <= 0.) {
            return Err("expected a finite positive mass limit".into());
        }
        let p = self.plan;
        Search {
            plan: p,
            adaptive: false,
            tolerance_mm: 0.,
        }
        .validate_with(self.variation)?;
        let lower = microns(p.min_mm)?;
        let nominal = [lower * 1000, microns(p.max_mm)? * 1000];
        let adverse = self.variation.corner(p)?;
        let beams = adverse.at(lower)?.beams();
        let mm = |nm: u32| f64::from(nm) / 1e6;
        let materials = std::array::from_fn(|i| {
            let material = [Material::A, Material::B][i];
            // Only setpoints are restricted to the original nominal sweep.
            // Endpoints of actual parts may extend beyond it, subject to the
            // same beam domain guards as the original tolerance sweep.
            let start = first(100_000, 100_000_001, |nm| {
                let mut beam = beams[i];
                beam.thickness_mm = mm(nm);
                let tip = beam.tip(adverse.loads_n[2]).abs();
                tip <= 0.05 * beam.span
                    && tip * 1000. <= p.max_tip_mm
                    && beam.stress(adverse.loads_n[2]) / 1e6 <= p.max_stress_mpa
            });
            let end = first(100_000, 100_000_001, |nm| {
                let mass = p.span_mm * p.width_mm * mm(nm) * 1e-6 * adverse.density_kg_m3[i];
                10. * mm(nm) > p.span_mm
                    || !mass.is_finite()
                    || self.max_mass_g.is_some_and(|limit| mass > limit)
            });
            design(material, [start, end - 1], nominal, self.capability)
        });
        Ok(ManufacturingOptimum {
            input: self,
            materials,
        })
    }
}
