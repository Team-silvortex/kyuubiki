//! Post-hoc compatibility checks, not a ranking of causes. Each explanation
//! changes just one nominal quantity and must fit every load of every mount.
use super::calibration::{below, stiffness_factor};
use super::repeats::intersect;
use super::{Material, Mount, ObservationRequest};
use serde::Serialize;

type Band = [f64; 2];

#[derive(Debug, Clone, Copy, Serialize)]
pub struct BiasRanges {
    /// Residual constant in the downward reading after zeroing.
    pub zero_um: Option<Band>,
    /// Effective free length minus nominal length at nominal E.
    pub span_delta_mm: Option<Band>,
    /// Additional passive linear compliance, not total compliance.
    pub fixture_um_per_n: Option<Band>,
    /// All-load explanatory range, not the two-level calibration.
    pub modulus_gpa: Option<Band>,
}

impl BiasRanges {
    pub(super) fn shared(self, other: Self) -> Self {
        fn both(a: Option<Band>, b: Option<Band>) -> Option<Band> {
            intersect(a?, b?)
        }
        Self {
            zero_um: both(self.zero_um, other.zero_um),
            span_delta_mm: both(self.span_delta_mm, other.span_delta_mm),
            fixture_um_per_n: both(self.fixture_um_per_n, other.fixture_um_per_n),
            modulus_gpa: both(self.modulus_gpa, other.modulus_gpa),
        }
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NextCheck {
    RemeasureThickness,
    NominalCompatible,
    UnloadAndZero,
    CheckMounts,
    MeasureSpan,
    MeasureSpanAndFixture,
}

#[derive(Debug, Serialize)]
pub struct BiasCheck {
    pub next_check: NextCheck,
    /// Absent if there is no single possible thickness for the specimen.
    pub ranges: Option<BiasRanges>,
}

struct Reading {
    force: Band,
    tip: Band,
}

// u = z + c F. For each possible nominal compliance c, every lower bound on
// z must be <= every upper bound. Clip c by these pairwise linear constraints
// before projecting onto z: each mount cannot pick its own true thickness.
fn constant_zero(mut c: Band, readings: &[Reading]) -> Option<Band> {
    for a in readings {
        for b in readings {
            let df = a.force[1] - b.force[0];
            let fits = |slope: f64| !below(df.mul_add(slope, b.tip[1]), a.tip[0]);
            match (fits(c[0]), fits(c[1])) {
                (false, false) => return None,
                (true, true) => continue,
                (lo_ok, _) => {
                    let limit = (a.tip[0] - b.tip[1]) / df;
                    c[usize::from(lo_ok)] = limit.clamp(c[0], c[1]);
                }
            }
        }
    }
    // Both envelopes decrease because even the smallest admissible F is positive.
    let mut lo = f64::NEG_INFINITY;
    let mut hi = f64::INFINITY;
    for r in readings {
        lo = lo.max((-r.force[1]).mul_add(c[1], r.tip[0]));
        hi = hi.min((-r.force[0]).mul_add(c[0], r.tip[1]));
    }
    // The intercept subtracts two tip-scale quantities. Round out on that
    // scale, not relative to the tiny residual, so closed endpoints survive.
    let scale = readings.iter().map(|r| r.tip[1]).fold(0., f64::max);
    let rounding = 16. * f64::EPSILON * scale;
    (lo <= hi + 2. * rounding).then_some([lo - rounding, hi + rounding])
}

impl BiasCheck {
    pub(super) fn analyze(obs: ObservationRequest, mounts: &[Mount]) -> Self {
        let p = obs.search.plan;
        let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
        let sensor = f64::from(obs.sensor_nm) / 1000.;
        let mut t = [0., f64::INFINITY];
        let mut slope = Some(t);
        let mut readings = Vec::with_capacity(3 * mounts.len());
        for m in mounts {
            let s = m.sample;
            let Some(thickness) = intersect(t, [s.thickness_mm - gauge, s.thickness_mm + gauge])
            else {
                return Self {
                    next_check: NextCheck::RemeasureThickness,
                    ranges: None,
                };
            };
            t = thickness;
            for i in 0..3 {
                let (f, u, a) = (s.loads_n[i], s.tips_um[i], s.force_error_n);
                slope = slope.and_then(|c| intersect(c, s.compliance(i, sensor)));
                readings.push(Reading {
                    force: [f - a, f + a],
                    tip: [u - sensor, u + sensor],
                });
            }
        }
        let e = p.youngs_gpa[usize::from(obs.material == Material::B)];
        let k = [stiffness_factor(p, t[1]), stiffness_factor(p, t[0])];
        let nominal = k.map(|v| v / e);
        let zero_um = constant_zero(nominal, &readings);
        let modulus_gpa = slope.map(|[lo, hi]| [k[0] / hi, k[1] / lo]);
        let span_delta_mm = slope.map(|[lo, hi]| {
            [lo / nominal[1], hi / nominal[0]].map(|ratio| p.span_mm * (ratio.cbrt() - 1.))
        });
        let fixture_um_per_n = slope.and_then(|[lo, hi]| {
            (!below(hi, nominal[0])).then(|| [(lo - nominal[1]).max(0.), (hi - nominal[0]).max(0.)])
        });
        let next_check = if slope.and_then(|s| intersect(s, nominal)).is_some() {
            NextCheck::NominalCompatible
        } else if zero_um.is_some() {
            NextCheck::UnloadAndZero
        } else if slope.is_none() {
            NextCheck::CheckMounts
        } else if fixture_um_per_n.is_some() {
            NextCheck::MeasureSpanAndFixture
        } else {
            NextCheck::MeasureSpan
        };
        Self {
            next_check,
            ranges: Some(BiasRanges {
                zero_um,
                span_delta_mm,
                fixture_um_per_n,
                modulus_gpa,
            }),
        }
    }
}
