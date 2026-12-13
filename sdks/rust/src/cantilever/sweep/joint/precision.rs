//! Inverse instrument planning on a fixed pair of simulated records.
//! Scores measure weighted halvings of error bounds, not currency.
use super::{JointFinding, JointReport, JointRequest, ReadingSource, ResultOf, SetupBudget, below};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrecisionRequest {
    /// Thin and thick endpoints of one observable pair, in that order.
    pub specimens: [JointRequest; 2],
    pub budget: SetupBudget,
    pub start_sensor_nm: u32,
    pub min_margin_gpa: f64,
    /// Displacement, probe position, effective span, remount compliance.
    pub weights: [f64; 4],
}

#[derive(Debug, Serialize)]
pub struct PrecisionCandidate {
    pub sensor_nm: u32,
    pub budget: SetupBudget,
    pub modulus_gpa: [[f64; 2]; 2],
    pub margin_gpa: f64,
    pub effort: f64,
}

#[derive(Debug, Serialize)]
pub struct PrecisionReport {
    pub input: PrecisionRequest,
    pub nominal_gpa: f64,
    pub examined: usize,
    pub passed: usize,
    /// No exact three-load witness even before introducing setup uncertainty.
    pub unverified: usize,
    /// No other passing choice relaxes an axis without tightening another.
    /// Lowest weighted effort first; ties prefer larger minimum clearance.
    pub frontier: Vec<PrecisionCandidate>,
}

impl PrecisionCandidate {
    fn no_tighter_than(&self, other: &Self) -> bool {
        self.sensor_nm >= other.sensor_nm
            && self.budget.probe_mm >= other.budget.probe_mm
            && self.budget.span_mm >= other.budget.span_mm
            && self.budget.remount_pct >= other.budget.remount_pct
    }
}

fn levels(top: f64) -> Vec<f64> {
    let mut values = vec![top, top / 2., top / 5., top / 10.];
    values.dedup();
    values
}

fn cost(start: f64, end: f64, weight: f64) -> f64 {
    if start == end {
        0.
    } else {
        weight * (start / end).log2()
    }
}

fn check(report: &JointReport, budget: SetupBudget, floor: f64) -> Option<([f64; 2], f64)> {
    let case = report.setup_case(budget);
    let band = case.modulus_gpa?;
    let gap = (band[0] - report.nominal_gpa).max(report.nominal_gpa - band[1]);
    (case.finding == JointFinding::BothRequired && gap > 0. && !below(gap, floor))
        .then_some((band, gap))
}

pub(super) fn validate_pair(
    specimens: &[JointRequest; 2],
    budget: SetupBudget,
    margin: f64,
) -> ResultOf<()> {
    validate_layout_pair(specimens, budget, margin, ReadingSource::Simulation)?;
    for sample in specimens {
        sample.validate_points()?;
    }
    Ok(())
}

pub(super) fn validate_layout_pair(
    specimens: &[JointRequest; 2],
    budget: SetupBudget,
    margin: f64,
    source: ReadingSource,
) -> ResultOf<()> {
    let [a, b] = specimens;
    if !margin.is_finite() || margin < 0. {
        return Err("expected a nonnegative minimum margin".into());
    }
    if a.source != source || b.source != source {
        return Err("expected a pair from the required reading source".into());
    }
    if serde_json::to_value(a.observation)? != serde_json::to_value(b.observation)?
        || a.target_nm >= b.target_nm
        || a.force_error_n != b.force_error_n
        || a.second_n.unwrap_or(a.observation.search.plan.loads_n[1])
            != b.second_n.unwrap_or(b.observation.search.plan.loads_n[1])
        || a.spans.len() != b.spans.len()
        || a.spans.iter().any(|s| {
            !b.spans
                .iter()
                .any(|v| v.span_mm == s.span_mm && v.probe_pct == s.probe_pct)
        })
    {
        return Err("expected the thin and thick specimens of the same setup".into());
    }
    for specimen in specimens {
        specimen.validate_layout()?;
        budget.validate(specimen)?;
    }
    Ok(())
}

impl PrecisionRequest {
    fn validate(&self) -> ResultOf<()> {
        validate_pair(&self.specimens, self.budget, self.min_margin_gpa)?;
        if !self.weights.iter().all(|v| (0.000001..=1e6).contains(v))
            || !(1..=self.specimens[0].observation.sensor_nm).contains(&self.start_sensor_nm)
        {
            return Err("invalid precision weights or initial displacement error".into());
        }
        for v in [
            self.budget.probe_mm,
            self.budget.span_mm,
            self.budget.remount_pct,
        ] {
            if v != 0. && v / 10. == 0. {
                return Err("setup resolution below numeric range".into());
            }
        }
        Ok(())
    }

    pub fn estimate(&self) -> ResultOf<PrecisionReport> {
        self.validate()?;
        let b = self.budget;
        let probes = levels(b.probe_mm);
        let spans = levels(b.span_mm);
        let mounts = levels(b.remount_pct);
        let count = probes.len() * spans.len() * mounts.len();
        let mut result = PrecisionReport {
            input: self.clone(),
            nominal_gpa: 0.,
            examined: 0,
            passed: 0,
            unverified: 0,
            frontier: Vec::new(),
        };
        let [ws, wp, wl, wm] = self.weights;
        let ceiling = self.start_sensor_nm;
        let sensors = std::iter::once(ceiling).chain(
            [750, 500, 400, 300, 250, 200, 150, 100]
                .into_iter()
                .filter(|v| *v < ceiling),
        );
        for sensor_nm in sensors {
            let [thin, thick] = self.specimens.each_ref().map(|record| {
                let mut sample = record.clone();
                sample.observation.sensor_nm = sensor_nm;
                sample.estimate()
            });
            let reports = [thin?, thick?];
            result.nominal_gpa = reports[0].nominal_gpa;
            result.examined += count;
            // An exact setup lies within every uncertainty box. If that
            // setup alone cannot exclude E0 and a rigid mount, none can.
            if reports.iter().any(|r| {
                matches!(
                    r.finding,
                    JointFinding::InconsistentFit | JointFinding::HoldoutMismatch
                )
            }) {
                result.unverified += count;
                continue;
            }
            if reports.iter().any(|r| {
                r.finding != JointFinding::BothRequired
                    || r.fit
                        .as_ref()
                        .and_then(|f| f.modulus_gpa)
                        .is_none_or(|[lo, hi]| {
                            below(
                                (lo - r.nominal_gpa).max(r.nominal_gpa - hi),
                                self.min_margin_gpa,
                            )
                        })
            }) {
                continue;
            }
            // Within a sensor level the exact witness stays valid as setup
            // tolerances shrink. A tighter box below a pass can only add to
            // the count, never to the frontier.
            let mut passing = Vec::<SetupBudget>::new();
            for &probe_mm in &probes {
                for &span_mm in &spans {
                    for &remount_pct in &mounts {
                        let budget = SetupBudget {
                            probe_mm,
                            span_mm,
                            remount_pct,
                        };
                        if passing.iter().any(|other| {
                            other.probe_mm >= probe_mm
                                && other.span_mm >= span_mm
                                && other.remount_pct >= remount_pct
                        }) {
                            result.passed += 1;
                            continue;
                        }
                        let Some((thick, dh)) = check(&reports[1], budget, self.min_margin_gpa)
                        else {
                            continue;
                        };
                        let Some((thin, dt)) = check(&reports[0], budget, self.min_margin_gpa)
                        else {
                            continue;
                        };
                        passing.push(budget);
                        result.passed += 1;
                        let choice = PrecisionCandidate {
                            sensor_nm,
                            budget,
                            modulus_gpa: [thin, thick],
                            margin_gpa: dt.min(dh),
                            effort: cost(ceiling.into(), sensor_nm.into(), ws)
                                + cost(b.probe_mm, probe_mm, wp)
                                + cost(b.span_mm, span_mm, wl)
                                + cost(b.remount_pct, remount_pct, wm),
                        };
                        if !result.frontier.iter().any(|x| x.no_tighter_than(&choice)) {
                            result.frontier.push(choice);
                        }
                    }
                }
            }
        }
        result.frontier.sort_by(|a, b| {
            a.effort
                .total_cmp(&b.effort)
                .then_with(|| b.margin_gpa.total_cmp(&a.margin_gpa))
        });
        Ok(result)
    }
}
