//! Compare rectangular beams at one observed end load and one span.
//! Density is a screening assumption, never inferred from Young's modulus.
use super::{ABS_M, Parameters, REL, ResultOf, VerifiedRun};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    pub force_n: f64,
    pub span_mm: f64,
    pub max_tip_mm: f64,
    pub max_stress_mpa: f64,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Sample {
    pub job_id: String,
    pub tip_m: f64,
    pub max_stress_pa: f64,
    pub density_kg_m3: Option<f64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Pair {
    pub run_id: String,
    pub parameters: Parameters,
    pub samples: [Sample; 2],
}

#[derive(Debug, Serialize)]
pub struct Verdict {
    pub job_id: String,
    pub over_tip: bool,
    pub over_stress: bool,
    pub mass_g: Option<f64>,
    pub lightest: bool,
}

impl VerifiedRun {
    /// Select by actual force, not the position of the force in another run.
    /// A missing load is not an invitation to interpolate.
    pub fn at_load(&self, force_n: f64, density_kg_m3: [Option<f64>; 2]) -> ResultOf<Option<Pair>> {
        let Some(index) = self.parameters.loads_n.iter().position(|&n| n == force_n) else {
            return Ok(None);
        };
        let sample = |design: usize| -> ResultOf<Sample> {
            let row = self
                .rows
                .get(design * 3 + index)
                .ok_or("missing study case")?;
            let check = &row["check"];
            let stress = &check["mechanics"]["max_stress"];
            if row["downward_force_n"] != force_n
                || check["passed"] != true
                || stress["passed"] != true
                || stress["unit"] != "Pa"
            {
                return Err("invalid study case".into());
            }
            Ok(Sample {
                job_id: row["job_id"].as_str().ok_or("missing job ID")?.to_owned(),
                tip_m: check["tip_uy_m"].as_f64().ok_or("missing displacement")?,
                max_stress_pa: stress["value"].as_f64().ok_or("missing stress")?,
                density_kg_m3: density_kg_m3[design],
            })
        };
        Ok(Some(Pair {
            run_id: self.run_id.clone(),
            parameters: self.parameters,
            samples: [sample(0)?, sample(1)?],
        }))
    }
}

fn positive(value: f64) -> bool {
    value.is_finite() && value > 0.
}

/// Screen only the supplied cohort. Results keep input order (A, B for each run).
/// Any feasible candidate of unknown mass prevents a minimum from being claimed.
pub fn screen(limits: Limits, pairs: &[Pair]) -> ResultOf<Vec<Verdict>> {
    if pairs.is_empty()
        || ![
            limits.force_n,
            limits.span_mm,
            limits.max_tip_mm,
            limits.max_stress_mpa,
        ]
        .into_iter()
        .all(positive)
    {
        return Err("select cases and provide finite positive limits".into());
    }
    let mut ids = HashSet::new();
    let mut results = Vec::new();
    for pair in pairs {
        let p = pair.parameters;
        p.validate()?;
        if p.span_mm != limits.span_mm
            || !ids.insert(&pair.run_id)
            || !pair.run_id.strip_prefix("beam-").is_some_and(|s| {
                !s.is_empty() && s.len() <= 39 && s.bytes().all(|b| b.is_ascii_digit())
            })
        {
            return Err("invalid or duplicate study or different span".into());
        }
        let load = p
            .loads_n
            .iter()
            .position(|&n| n == limits.force_n)
            .ok_or("requested force not computed")?;
        for (beam, point) in p.beams().into_iter().zip(&pair.samples) {
            let id = format!("{}-{}-F{}", pair.run_id, beam.label, load + 1);
            let tip = beam.tip(limits.force_n);
            let stress = beam.stress(limits.force_n);
            if point.job_id != id
                || !point.tip_m.is_finite()
                || !positive(point.max_stress_pa)
                || (point.tip_m - tip).abs() > ABS_M + REL * tip.abs()
                || (point.max_stress_pa - stress).abs() > REL * stress
            {
                return Err("study reading does not match its case".into());
            }
            // 1 mm³ = 10^-9 m³ and 1 kg = 10^3 g.
            let volume = p.span_mm * p.width_mm * beam.thickness_mm;
            let mass_g = match point.density_kg_m3 {
                Some(rho) if positive(rho) && positive(volume * 1e-6 * rho) => {
                    Some(volume * 1e-6 * rho)
                }
                Some(_) => return Err("invalid density or mass outside numeric range".into()),
                None => None,
            };
            let over_tip = point.tip_m.abs() * 1000. > limits.max_tip_mm;
            let over_stress = point.max_stress_pa / 1e6 > limits.max_stress_mpa;
            results.push(Verdict {
                job_id: id,
                over_tip,
                over_stress,
                mass_g,
                lightest: false,
            });
        }
    }
    rank(&mut results);
    Ok(results)
}

pub(super) fn rank(results: &mut [Verdict]) {
    let minimum = results
        .iter()
        .filter(|v| !v.over_tip && !v.over_stress)
        .try_fold(f64::INFINITY, |best, v| v.mass_g.map(|m| best.min(m)));
    for item in results {
        item.lightest = !item.over_tip
            && !item.over_stress
            && item
                .mass_g
                .zip(minimum)
                .is_some_and(|(mass, best)| mass - best <= 8. * f64::EPSILON * best);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMITS: Limits = Limits {
        force_n: 3.,
        span_mm: 250.,
        max_tip_mm: 1.,
        max_stress_mpa: 15.,
    };

    fn pair(id: usize, thickness: f64) -> Pair {
        let parameters = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm: [thickness; 2],
            youngs_gpa: [69., 200.],
            loads_n: [1., 3., 4.5],
        };
        let run_id = format!("beam-{id}");
        let samples = parameters.beams().map(|beam| Sample {
            job_id: format!("{run_id}-{}-F2", beam.label),
            tip_m: beam.tip(3.),
            max_stress_pa: beam.stress(3.),
            density_kg_m3: Some(7800.),
        });
        Pair {
            run_id,
            parameters,
            samples,
        }
    }

    #[test]
    fn mass_never_overrides_a_constraint_or_an_unknown_feasible_mass() {
        let mut pairs = [pair(1, 4.), pair(2, 3.5)];
        pairs[0].samples[0].density_kg_m3 = None;
        pairs[1].samples[0].density_kg_m3 = Some(2700.);
        let verdicts = screen(LIMITS, &pairs).unwrap();
        assert_eq!(verdicts.iter().filter(|v| v.lightest).count(), 1);
        assert!(verdicts[3].lightest && verdicts[2].over_tip);
        assert!((verdicts[3].mass_g.unwrap() - 170.625).abs() < 1e-10);
        pairs[1].samples[1].density_kg_m3 = None;
        assert!(screen(LIMITS, &pairs).unwrap().iter().all(|v| !v.lightest));
        let stricter = Limits {
            max_stress_mpa: 12.,
            ..LIMITS
        };
        let verdicts = screen(stricter, &pairs).unwrap();
        assert!(verdicts[1].lightest && verdicts[3].over_stress);
        assert!(verdicts[2].over_tip && verdicts[2].over_stress);
        assert!((verdicts[1].mass_g.unwrap() - 195.).abs() < 1e-10);
    }

    #[test]
    fn exact_limits_qualify_ties_and_do_not_round_a_miss_into_a_pass() {
        let rows = [pair(1, 4.)];
        let limits = Limits {
            max_tip_mm: rows[0].samples[0].tip_m.abs() * 1000.,
            max_stress_mpa: rows[0].samples[0].max_stress_pa / 1e6,
            ..LIMITS
        };
        assert!(screen(limits, &rows).unwrap().iter().all(|v| v.lightest));
        let reduced = Limits {
            max_stress_mpa: limits.max_stress_mpa - 1e-11,
            ..limits
        };
        assert!(
            screen(reduced, &rows)
                .unwrap()
                .iter()
                .all(|v| v.over_stress && !v.lightest)
        );
    }

    #[test]
    fn rejects_incompatible_inputs_and_misbound_measurements() {
        for invalid in [0., -1., f64::NAN, f64::INFINITY] {
            let mut rows = [pair(1, 4.)];
            assert!(
                screen(
                    Limits {
                        max_tip_mm: invalid,
                        ..LIMITS
                    },
                    &rows
                )
                .is_err()
            );
            rows[0].samples[0].density_kg_m3 = Some(invalid);
            assert!(screen(LIMITS, &rows).is_err());
        }
        assert!(screen(LIMITS, &[]).is_err());
        assert!(screen(LIMITS, &[pair(1, 4.), pair(1, 4.)]).is_err());
        let mut rows = [pair(1, 4.)];
        assert!(
            screen(
                Limits {
                    span_mm: 200.,
                    ..LIMITS
                },
                &rows
            )
            .is_err()
        );
        assert!(
            screen(
                Limits {
                    force_n: 2.,
                    ..LIMITS
                },
                &rows
            )
            .is_err()
        );
        rows[0].samples.swap(0, 1);
        assert!(screen(LIMITS, &rows).is_err());
        rows[0].samples.swap(0, 1);
        rows[0].samples[0].max_stress_pa /= 1e6;
        assert!(screen(LIMITS, &rows).is_err());
    }
}
