//! Sensitivity to setup tolerances. These are outer bounds, not confidence
//! intervals: a parameter outside the envelope is excluded, not vice versa.
use super::{
    JointFinding, JointReport, JointRequest, Region, ResultOf, SpanReadings, below,
    stiffness_factor,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct SetupBudget {
    /// Absolute error in the interior gauge distance from the clamp (mm).
    pub probe_mm: f64,
    /// Error in the effective free length; the tip sensor follows the end.
    pub span_mm: f64,
    /// Independent relative variation in translation and rotation compliance
    /// between mounts, shared by both sensors and all loads within one mount.
    pub remount_pct: f64,
}

#[derive(Debug, Serialize)]
pub struct SetupCase {
    pub modulus_gpa: Option<[f64; 2]>,
    pub finding: JointFinding,
}

#[derive(Debug, Serialize)]
pub struct SetupReport {
    pub input: JointRequest,
    pub budget: SetupBudget,
    pub nominal_gpa: f64,
    pub baseline: SetupCase,
    pub probe: SetupCase,
    pub span: SetupCase,
    pub remount: SetupCase,
    pub combined: SetupCase,
}

type Band = [f64; 2];

// Min/max coefficients of probe - q * tip. Both bending and rotation
// increase with probe distance. At fixed distance each is concave in length,
// so the maximum may be INSIDE the interval, not just at a corner.
fn support(x: Band, l: Band, d: f64, q: f64) -> [[f64; 3]; 2] {
    let [a, b] = l;
    let bend = |x: f64, y: f64| x * x * (3. * y - x) / 2. - q * y.powi(3);
    let turn = |x: f64, y: f64| y * (x - q * y);
    let yb = if q == 0. {
        b
    } else {
        (x[1] / (2. * q).sqrt()).clamp(a, b)
    };
    let yr = if q == 0. {
        b
    } else {
        (x[1] / (2. * q)).clamp(a, b)
    };
    let low = |v: f64| v - d * v.abs();
    let high = |v: f64| v + d * v.abs();
    [
        [
            bend(x[0], a).min(bend(x[0], b)),
            low(1. - q),
            low(turn(x[0], a).min(turn(x[0], b))),
        ],
        [bend(x[1], yb), high(1. - q), high(turn(x[1], yr))],
    ]
}

impl SetupBudget {
    pub(super) fn validate(self, input: &JointRequest) -> ResultOf<()> {
        if !(0.0..100.0).contains(&self.remount_pct)
            || ![self.span_mm, self.probe_mm]
                .iter()
                .all(|e| e.is_finite() && *e >= 0.)
        {
            return Err("setup errors must be nonnegative and remount variation below 100%".into());
        }
        for s in &input.spans {
            let x = s.span_mm * f64::from(s.probe_pct) / 100.;
            let shortest = s.span_mm - self.span_mm;
            if shortest < 10_f64.max(10. * input.thickness_mm)
                || s.span_mm + self.span_mm > 5000.
                || x <= self.probe_mm
                || x + self.probe_mm >= shortest
            {
                return Err(
                    "setup range exceeds beam domain or moves the probe off the span".into(),
                );
            }
        }
        Ok(())
    }

    pub(super) fn include(
        self,
        area: &mut Region,
        s: &SpanReadings,
        reference: f64,
        sensor: f64,
        meter: f64,
        loads: std::ops::Range<usize>,
    ) -> bool {
        let [p, t, ratio] = Region::ranges(s, sensor, meter, loads.clone());
        // The same two compliances must explain every load at this mount.
        if [p, t, ratio].iter().any(|v| below(v[1], v[0]))
            || below(p[1], ratio[0] * t[0])
            || below(ratio[1] * t[1], p[0])
        {
            return false;
        }
        let r = f64::from(s.probe_pct) / 100.;
        let x = [-1., 1.].map(|sign| (r * s.span_mm + sign * self.probe_mm) / reference);
        let l = [-1., 1.].map(|sign| (s.span_mm + sign * self.span_mm) / reference);
        let d = self.remount_pct / 100.;
        let tip = |y: f64, k: f64| [y.powi(3), k, k * y * y];
        area.cut(tip(l[0], 1. - d), t[1]);
        area.cut(tip(l[1], 1. + d).map(|v| -v), -t[0]);
        let slack = 16. * f64::EPSILON;
        let [_, high] = support(x, l, d, ratio[0] * (1. - slack));
        area.cut(high.map(|v| -v), 0.);
        let [low, _] = support(x, l, d, ratio[1] * (1. + slack));
        area.cut(low, 0.);
        // Keep correlated differences as well as individual gauges. At
        // q=1 translation cancels exactly; q=r cancels nominal rotation.
        for q in [0., 1., r, 0.5 * r, 0.5 * r * r] {
            let [low, high] = support(x, l, d, q);
            let mut lo = p[0] - q * t[1];
            let mut hi = p[1] - q * t[0];
            for i in loads.clone() {
                let difference = s.probe_um[i] - q * s.tips_um[i];
                let err = sensor * (1. + q) + slack * (s.probe_um[i] + q * s.tips_um[i]);
                let [a, b] = [s.loads_n[i] - meter, s.loads_n[i] + meter];
                lo = lo.max(((difference - err) / a).min((difference - err) / b));
                hi = hi.min(((difference + err) / a).max((difference + err) / b));
            }
            area.cut(low, hi);
            area.cut(high.map(|v| -v), -lo);
        }
        true
    }
}

impl JointReport {
    /// For validated budgets only. A successful exact fit already witnesses
    /// consistency of all loads in every larger box.
    pub(in crate::cantilever::sweep) fn setup_case(&self, b: SetupBudget) -> SetupCase {
        if b == SetupBudget::default() {
            return SetupCase {
                modulus_gpa: self.fit.as_ref().and_then(|fit| fit.modulus_gpa),
                finding: self.finding,
            };
        }
        let input = &self.input;
        let reference = self.reference_mm;
        let sensor = f64::from(input.observation.sensor_nm) / 1000.;
        let gauge = f64::from(input.observation.search.capability.error_nm) / 1e6;
        let mut plan = input.observation.search.plan;
        plan.span_mm = reference;
        let k = [input.thickness_mm + gauge, input.thickness_mm - gauge]
            .map(|t| stiffness_factor(plan, t));
        let build = |n| {
            let mut region = Region::new();
            for s in &input.spans {
                if !b.include(&mut region, s, reference, sensor, input.force_error_n, 0..n) {
                    return None;
                }
            }
            let points = region.vertices()?;
            Some((region, points))
        };
        let Some((area, points)) = build(2) else {
            return SetupCase {
                modulus_gpa: None,
                finding: JointFinding::InconsistentFit,
            };
        };
        let (modulus_gpa, mut finding) =
            area.classify(points.bounds([1., 0., 0.]), k, self.nominal_gpa);
        if matches!(
            self.finding,
            JointFinding::InconsistentFit | JointFinding::HoldoutMismatch
        ) && build(3).is_none()
        {
            finding = JointFinding::HoldoutMismatch;
        }
        SetupCase {
            modulus_gpa,
            finding,
        }
    }
}

impl JointRequest {
    /// Reassess the same archived readings, without changing the record or
    /// choosing another pair of specimens. Load 3 may veto, never narrow.
    pub fn assess_setup(&self, budget: SetupBudget) -> ResultOf<SetupReport> {
        let report = self.estimate()?;
        budget.validate(self)?;
        let assess = |b| report.setup_case(b);
        Ok(SetupReport {
            input: self.clone(),
            budget,
            nominal_gpa: report.nominal_gpa,
            baseline: assess(SetupBudget::default()),
            probe: assess(SetupBudget {
                probe_mm: budget.probe_mm,
                ..Default::default()
            }),
            span: assess(SetupBudget {
                span_mm: budget.span_mm,
                ..Default::default()
            }),
            remount: assess(SetupBudget {
                remount_pct: budget.remount_pct,
                ..Default::default()
            }),
            combined: assess(budget),
        })
    }
}
