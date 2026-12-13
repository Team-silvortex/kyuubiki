//! Design a smaller experiment by taking subsets of a pair of simulations.
//! Prices are prospective, in whole user-defined units. No generated readings.
use super::{
    JointFinding, JointRequest, Material, Region, ResultOf, SetupBudget, SpanReadings, below,
    precision::validate_pair, stiffness_factor,
};
use serde::{Deserialize, Serialize};
use std::ops::Range;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SensorQuote {
    pub sensor_nm: u32,
    /// Flat rental for the entire campaign, including both gauges if needed.
    pub fee: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceCosts {
    pub limit: u32,
    pub mount: u32,
    pub load: u32,
    pub reading: u32,
    /// Required passes over all selected spans, including the first.
    pub rounds: u8,
    pub instruments: Vec<SensorQuote>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResourceRequest {
    pub specimens: [JointRequest; 2],
    pub setup: SetupBudget,
    pub min_margin_gpa: f64,
    pub costs: ResourceCosts,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct Station {
    pub span_mm: f64,
    /// Tip is always present. A second point must exist in the archive.
    pub probe_pct: Option<u8>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ResourceChoice {
    pub instrument: SensorQuote,
    pub stations: Vec<Station>,
    pub training_n: Vec<f64>,
    pub holdout_n: f64,
    pub mounts: u32,
    pub loads: u32,
    pub readings: u32,
    pub cost: u64,
    pub costs_by_rounds: [u64; 3],
    pub modulus_gpa: [[f64; 2]; 2],
    pub margin_gpa: f64,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ResourceOutcome {
    Unverified,
    NoMatch,
    OverBudget,
    Affordable,
}

#[derive(Debug, Serialize)]
pub struct SensorSummary {
    pub instrument: SensorQuote,
    pub qualified: usize,
    pub affordable: usize,
    pub cheapest: Option<ResourceChoice>,
}

#[derive(Debug, Serialize)]
pub struct ResourceReport {
    pub input: ResourceRequest,
    pub outcome: ResourceOutcome,
    pub examined: usize,
    pub unverified: usize,
    pub qualified: usize,
    pub affordable: usize,
    pub affordable_by_rounds: [usize; 3],
    pub instruments: Vec<SensorSummary>,
    /// All qualified schedules, including over-budget ones, cheapest first.
    pub plans: Vec<ResourceChoice>,
    /// Indices of plans that strictly improve the worst clearance.
    pub frontier: Vec<usize>,
}

// A tip-only station must not leak the omitted interior reading, including
// through a displacement ratio or the holdout check.
fn tip_only(
    area: &mut Region,
    s: &SpanReadings,
    reference: f64,
    sensor: f64,
    meter: f64,
    loads: Range<usize>,
    setup: SetupBudget,
) {
    let [a, b] = [-1., 1.].map(|d| (s.span_mm + d * setup.span_mm) / reference);
    let d = setup.remount_pct / 100.;
    let mut lo = 0_f64;
    let mut hi = f64::INFINITY;
    for i in loads {
        lo = lo.max((s.tips_um[i] - sensor) / (s.loads_n[i] + meter));
        hi = hi.min((s.tips_um[i] + sensor) / (s.loads_n[i] - meter));
    }
    area.cut([a.powi(3), 1. - d, a * a * (1. - d)], hi);
    area.cut([-b.powi(3), -(1. + d), -b * b * (1. + d)], -lo);
}

enum Review {
    Unverified,
    Miss,
    Pass([f64; 2], f64),
}

fn assess(
    sample: &JointRequest,
    stations: &[Station],
    training: Range<usize>,
    quote: SensorQuote,
    setup: SetupBudget,
    floor: f64,
) -> Review {
    let obs = sample.observation;
    let sensor = f64::from(quote.sensor_nm) / 1000.;
    let meter = sample.force_error_n;
    let reference = stations.last().unwrap().span_mm;
    let mut plan = obs.search.plan;
    plan.span_mm = reference;
    let nominal = plan.youngs_gpa[usize::from(obs.material == Material::B)];
    let gauge = f64::from(obs.search.capability.error_nm) / 1e6;
    let factors = [sample.thickness_mm + gauge, sample.thickness_mm - gauge]
        .map(|t| stiffness_factor(plan, t));
    let mut fit = Region::new();
    let mut witness = Region::new();
    for station in stations {
        let s = sample
            .spans
            .iter()
            .find(|s| s.span_mm == station.span_mm)
            .unwrap();
        if station.probe_pct.is_some() {
            if setup == SetupBudget::default() {
                fit.include(s, reference, sensor, meter, training.clone());
            } else if !setup.include(&mut fit, s, reference, sensor, meter, training.clone()) {
                return Review::Unverified;
            }
            for loads in [training.clone(), 2..3] {
                witness.include(s, reference, sensor, meter, loads);
            }
        } else {
            tip_only(
                &mut fit,
                s,
                reference,
                sensor,
                meter,
                training.clone(),
                setup,
            );
            for loads in [training.clone(), 2..3] {
                tip_only(
                    &mut witness,
                    s,
                    reference,
                    sensor,
                    meter,
                    loads,
                    SetupBudget::default(),
                );
            }
        }
    }
    // Nominal geometry is an admissible witness, not a tighter fitting prior.
    // A failure here cannot prove the physical experiment impossible.
    if witness.vertices().is_none() {
        return Review::Unverified;
    }
    let Some(points) = fit.vertices() else {
        return Review::Unverified;
    };
    let (Some(band), JointFinding::BothRequired) =
        fit.classify(points.bounds([1., 0., 0.]), factors, nominal)
    else {
        return Review::Miss;
    };
    let gap = (band[0] - nominal).max(nominal - band[1]);
    if gap > 0. && !below(gap, floor) {
        Review::Pass(band, gap)
    } else {
        Review::Miss
    }
}

fn layouts(sample: &JointRequest) -> Vec<Vec<Station>> {
    let mut spans = sample.spans.clone();
    spans.sort_by(|a, b| a.span_mm.total_cmp(&b.span_mm));
    // Per span: omit / tip only / both sensors. Use the same layout on both pieces.
    (0..3usize.pow(spans.len() as u32))
        .filter_map(|mut code| {
            let mut stations = Vec::new();
            for span in &spans {
                let mode = code % 3;
                code /= 3;
                if mode != 0 {
                    stations.push(Station {
                        span_mm: span.span_mm,
                        probe_pct: (mode == 2).then_some(span.probe_pct),
                    });
                }
            }
            (stations.len() >= 2).then_some(stations)
        })
        .collect()
}

impl ResourceRequest {
    pub(super) fn validate_costs(&self) -> ResultOf<()> {
        let c = &self.costs;
        if !(1..=3).contains(&c.rounds) || !(1..=8).contains(&c.instruments.len()) {
            return Err("expected 1 to 3 mounting rounds and 1 to 8 instruments".into());
        }
        for (i, q) in c.instruments.iter().enumerate() {
            if !(1..=self.specimens[0].observation.sensor_nm).contains(&q.sensor_nm)
                || c.instruments[..i]
                    .iter()
                    .any(|v| v.sensor_nm == q.sensor_nm)
            {
                return Err(
                    "expected distinct positive sensor errors within the simulated bound".into(),
                );
            }
        }
        Ok(())
    }

    pub fn estimate(&self) -> ResultOf<ResourceReport> {
        validate_pair(&self.specimens, self.setup, self.min_margin_gpa)?;
        self.validate_costs()?;
        let [thin, thick] = &self.specimens;
        let mut forces = thin.observation.search.plan.loads_n;
        forces[1] = thin.second_n.unwrap_or(forces[1]);
        let c = &self.costs;
        let limit = u64::from(c.limit);
        let mut out = ResourceReport {
            input: self.clone(),
            outcome: ResourceOutcome::NoMatch,
            examined: 0,
            unverified: 0,
            qualified: 0,
            affordable: 0,
            affordable_by_rounds: [0; 3],
            instruments: Vec::new(),
            plans: Vec::new(),
            frontier: Vec::new(),
        };
        let layouts = layouts(thin);
        let mut choices = Vec::new();
        for &instrument in &c.instruments {
            let mut summary = SensorSummary {
                instrument,
                qualified: 0,
                affordable: 0,
                cheapest: None,
            };
            for stations in &layouts {
                let positions = stations
                    .iter()
                    .map(|s| 1 + u32::from(s.probe_pct.is_some()))
                    .sum::<u32>();
                for training in [0..1, 1..2, 0..2] {
                    out.examined += 1;
                    let [a, b] = [thin, thick].map(|s| {
                        assess(
                            s,
                            stations,
                            training.clone(),
                            instrument,
                            self.setup,
                            self.min_margin_gpa,
                        )
                    });
                    let (Review::Pass(left, dl), Review::Pass(right, dr)) = (&a, &b) else {
                        if matches!(a, Review::Unverified) || matches!(b, Review::Unverified) {
                            out.unverified += 1;
                        }
                        continue;
                    };
                    let steps = training.len() as u32 + 1;
                    let mounts = 2 * stations.len() as u32;
                    let loads = mounts * steps;
                    let readings = 2 * positions * steps;
                    let per_round = u64::from(c.mount) * u64::from(mounts)
                        + u64::from(c.load) * u64::from(loads)
                        + u64::from(c.reading) * u64::from(readings);
                    // Re-mounts cost time, but are not extra evidence. Never
                    // duplicate a measurement or divide its error by sqrt(n).
                    let costs_by_rounds =
                        [1, 2, 3].map(|n| u64::from(instrument.fee) + n * per_round);
                    for (count, price) in out.affordable_by_rounds.iter_mut().zip(costs_by_rounds) {
                        *count += usize::from(price <= limit);
                    }
                    let rounds = u32::from(c.rounds);
                    let cost = costs_by_rounds[usize::from(c.rounds) - 1];
                    let choice = ResourceChoice {
                        instrument,
                        stations: stations.clone(),
                        training_n: forces[training].to_vec(),
                        holdout_n: forces[2],
                        mounts: mounts * rounds,
                        loads: loads * rounds,
                        readings: readings * rounds,
                        cost,
                        costs_by_rounds,
                        modulus_gpa: [*left, *right],
                        margin_gpa: dl.min(*dr),
                    };
                    if summary.cheapest.as_ref().is_none_or(|best| {
                        best.cost > cost
                            || (best.cost == cost && best.margin_gpa < choice.margin_gpa)
                    }) {
                        summary.cheapest = Some(choice.clone());
                    }
                    summary.qualified += 1;
                    summary.affordable += usize::from(cost <= limit);
                    choices.push(choice);
                }
            }
            out.affordable += summary.affordable;
            out.instruments.push(summary);
        }
        out.qualified = choices.len();
        choices.sort_by(|a, b| {
            a.cost
                .cmp(&b.cost)
                .then_with(|| b.margin_gpa.total_cmp(&a.margin_gpa))
                .then_with(|| a.instrument.sensor_nm.cmp(&b.instrument.sensor_nm))
        });
        for (i, choice) in choices.iter().enumerate() {
            if out
                .frontier
                .last()
                .is_none_or(|&index| choice.margin_gpa > choices[index].margin_gpa)
            {
                out.frontier.push(i);
            }
        }
        out.plans = choices;
        out.outcome = if out.affordable > 0 {
            ResourceOutcome::Affordable
        } else if out.qualified > 0 {
            ResourceOutcome::OverBudget
        } else if out.unverified > 0 {
            ResourceOutcome::Unverified
        } else {
            ResourceOutcome::NoMatch
        };
        Ok(out)
    }
}
