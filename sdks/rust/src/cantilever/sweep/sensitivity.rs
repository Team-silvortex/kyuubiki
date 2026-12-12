//! One-at-a-time finite changes, not derivatives, probabilities or additive shares.
use super::{Candidate, Summary};
use serde::Serialize;

/// Percent increases from the nominal peak displacement magnitude, bending
/// stress and mass. The adverse mass corner uses the *upper* thickness.
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Impact {
    pub tip_pct: f64,
    pub stress_pct: f64,
    pub mass_pct: f64,
}

/// The four individual effects use the end-loaded rectangular beam law.
/// `combined` instead uses the actual verified envelope and nominal readings.
#[derive(Debug, Serialize)]
pub struct Sensitivity {
    pub run_id: String,
    pub material: &'static str,
    pub thickness_mm: f64,
    pub thickness: Impact,
    pub youngs: Impact,
    pub density: Impact,
    pub load: Impact,
    pub combined: Impact,
}

impl Summary {
    /// Derived on demand, including after offline reopen. Does not change the
    /// evidence format, rerun cases or participate in qualification/ranking.
    /// An unbounded (nominal-only) study has no sensitivity rows.
    pub fn sensitivities(&self) -> Vec<Sensitivity> {
        self.candidates
            .iter()
            .filter_map(|row| self.effects(row))
            .collect()
    }

    fn effects(&self, row: &Candidate) -> Option<Sensitivity> {
        let e = row.envelope.as_ref()?;
        let bands = self.variation.unwrap_or_default();
        let i = usize::from(row.material == "B");
        let delta = self.tolerance_mm.unwrap_or_default();
        // t / t_min = 1 + x. Expand the difference to avoid subtracting
        // nearly equal powers when the tolerance is small.
        let x = delta / e.lower_mm;
        let modulus = bands.youngs_pct[i];
        let change = |peak: f64, nominal: f64| (peak - nominal) / nominal * 100.;
        Some(Sensitivity {
            run_id: row.run_id.clone(),
            material: row.material,
            thickness_mm: row.thickness_mm,
            thickness: Impact {
                tip_pct: 100. * x * (3. + x * (3. + x)),
                stress_pct: 100. * x * (2. + x),
                mass_pct: 100. * delta / row.thickness_mm,
            },
            youngs: Impact {
                tip_pct: modulus / (1. - modulus / 100.),
                ..Impact::default()
            },
            density: Impact {
                mass_pct: bands.density_pct[i],
                ..Impact::default()
            },
            load: Impact {
                tip_pct: bands.load_pct,
                stress_pct: bands.load_pct,
                ..Impact::default()
            },
            combined: Impact {
                tip_pct: change(row.peak_tip_mm, e.nominal_tip_mm),
                stress_pct: change(row.peak_stress_mpa, e.nominal_stress_mpa),
                mass_pct: change(e.max_mass_g, row.mass_g),
            },
        })
    }
}
