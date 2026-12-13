//! One-station look-ahead after the first specimen passed. Forecast from
//! training readings only. No generated observations enter the journal.
use super::super::SpanReadings;
use super::stress::{ForecastModel, SupplementStress, SupplementStressResult};
use super::{
    ReadingSource, ResultOf, SensorQuote, SequenceAction, SequenceReading, SequenceState,
    SequentialStudy, below, slopes, training,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Supplement {
    pub fit: SequenceAction,
    pub holdout_n: f64,
    pub sensor_nm: u32,
    /// Incremental quote only. Never refund the original rental.
    pub fee: u32,
    pub cost: u64,
    pub top_up: u32,
}

#[derive(Debug, Serialize)]
pub struct SupplementForecast {
    pub option: Supplement,
    pub margin_gpa: Option<f64>,
    /// Nominal only. For a stress request use robust_pass, even for rank 1.
    pub projected_pass: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub robust_pass: Option<bool>,
    /// Only nominal passes proceed to the corner screen.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stress_test: Option<SupplementStressResult>,
}

impl SupplementForecast {
    pub fn qualifies(&self) -> bool {
        self.robust_pass.unwrap_or(self.projected_pass)
    }

    fn ranking_margin(&self) -> f64 {
        self.stress_test
            .as_ref()
            .and_then(|r| r.worst_margin_gpa)
            .or(self.margin_gpa)
            .unwrap_or(-1.)
    }
}

#[derive(Debug, Serialize)]
pub struct SupplementPlan {
    pub revision: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stress: Option<SupplementStress>,
    pub original: Option<SequenceAction>,
    /// Qualifying options first, by additional funding, cost, then worst margin.
    /// If none pass there is no recommended purchase.
    pub ranked: Vec<SupplementForecast>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SupplementSubmission {
    pub revision: String,
    pub supplement: Supplement,
    pub reading: SequenceReading,
}

#[derive(Debug, Serialize)]
pub struct SupplementReceipt {
    pub first_step: usize,
    pub option: Supplement,
}

pub(super) fn station(span_mm: f64, probe_pct: u8) -> SpanReadings {
    SpanReadings {
        span_mm,
        probe_pct,
        loads_n: [0.; 3],
        probe_um: [0.; 3],
        tips_um: [0.; 3],
    }
}

impl SequentialStudy {
    fn options(&self, upgrade: Option<SensorQuote>) -> ResultOf<Vec<Supplement>> {
        let r = &self.report;
        let s = &self.samples[1];
        if s.source != ReadingSource::Manual
            || !r.evidence[0].passed
            || r.evidence[1].passed
            || !(2..4).contains(&r.evidence[1].checked_spans)
            || !matches!(
                r.state,
                SequenceState::BudgetStop | SequenceState::Exhausted
            )
            || !r
                .history
                .last()
                .is_some_and(|h| h.action.level == 3 && h.action.target_nm == s.target_nm)
        {
            return Err("no eligible completed stations for supplemental design".into());
        }
        let mut quotes = vec![SensorQuote {
            sensor_nm: r.instrument.sensor_nm,
            fee: 0,
        }];
        if let Some(q) = upgrade {
            if q.sensor_nm == 0
                || q.sensor_nm >= r.instrument.sensor_nm
                || (q.fee != 0
                    && r.supplements
                        .iter()
                        .any(|h| h.option.sensor_nm == q.sensor_nm))
            {
                return Err("supply a finer sensor and only its additional fee".into());
            }
            quotes.push(q);
        }
        let first = s.spans.first().unwrap().span_mm;
        let last = s.spans.last().unwrap().span_mm;
        let mut lengths: Vec<_> = s.spans.iter().map(|row| row.span_mm).collect();
        for j in 1..6 {
            let l = first + (last - first) * f64::from(j) / 6.;
            if lengths.iter().all(|&v| below(v.min(l), v.max(l))) {
                lengths.push(l);
            }
        }
        let mut result = Vec::new();
        let step = self.step_cost();
        for l in lengths {
            let existing = s.spans.iter().find(|row| row.span_mm == l);
            if existing.is_some_and(|row| row.loads_n != [0.; 3]) {
                continue;
            }
            let mut probes: Vec<u8> = (10..=90).step_by(10).collect();
            if let Some(row) = existing
                && !probes.contains(&row.probe_pct)
            {
                probes.push(row.probe_pct);
            }
            for pct in probes {
                let mut layout = s.clone();
                layout.spans = vec![station(l, pct)];
                if self.setup.validate(&layout).is_err() {
                    continue;
                }
                for q in &quotes {
                    let upfront = u64::from(self.costs.mount) + u64::from(q.fee);
                    let cost = upfront + 2 * step;
                    let extra = cost.saturating_sub(r.remaining);
                    if extra > u64::from(u32::MAX - r.limit) {
                        continue;
                    }
                    let mut fit = self.action(1, last, 2, upfront);
                    fit.span_mm = l;
                    fit.probe_pct = pct;
                    result.push(Supplement {
                        fit,
                        holdout_n: s.observation.search.plan.loads_n[2],
                        sensor_nm: q.sensor_nm,
                        fee: q.fee,
                        cost,
                        top_up: extra as u32,
                    });
                }
            }
        }
        Ok(result)
    }

    pub(super) fn plan_supplement(
        &self,
        revision: String,
        upgrade: Option<SensorQuote>,
        stress: Option<SupplementStress>,
    ) -> ResultOf<SupplementPlan> {
        if let Some(stress) = stress {
            stress.validate(self.setup)?;
        }
        let options = self.options(upgrade)?;
        let s = &self.samples[1];
        let reference = s.spans.last().unwrap().span_mm;
        let mut data =
            training(s, self.setup, false, &self.sensors[1]).ok_or("invalid training data")?;
        let rigid = data.combine(&self.closed[1]);
        let centre = data
            .exact
            .vertices()
            .ok_or("no common training region")?
            .centre();
        let current = data.area.vertices().ok_or("empty training bounds")?;
        let spread = |row: &SpanReadings| {
            slopes(row.span_mm / reference, row.probe_pct)
                .map(|a| {
                    let [lo, hi] = current.bounds(a);
                    hi - lo
                })
                .into_iter()
                .sum::<f64>()
        };
        let original = s
            .spans
            .iter()
            .filter(|r| r.loads_n == [0.; 3])
            .reduce(|a, b| if spread(b) > spread(a) { b } else { a })
            .map(|r| self.action(1, r.span_mm, 2, u64::from(self.costs.mount)));
        let mut ranked = Vec::new();
        let model = ForecastModel {
            sample: s,
            data: &data,
            rigid,
            centre,
            reference,
            setup: self.setup,
            floor: self.report.min_margin_gpa,
        };
        for option in options {
            let a = option.fit;
            let mut row = station(a.span_mm, a.probe_pct);
            // No fictitious gain from choosing a favourable rounding phase.
            let [probe, tip] = slopes(a.span_mm / reference, a.probe_pct)
                .map(|v| a.load_n * (v[0] * centre[0] + v[1] * centre[1] + v[2] * centre[2]));
            row.loads_n[1] = a.load_n;
            row.probe_um[1] = probe;
            row.tips_um[1] = tip;
            let projected = model.project(&row, option.sensor_nm);
            let pass = projected.filter(|e| e.clears(model.floor));
            let stress_test = stress.zip(pass).map(|(b, e)| model.evaluate(option, b, e));
            ranked.push(SupplementForecast {
                option,
                margin_gpa: projected.and_then(|e| e.margin_gpa),
                projected_pass: pass.is_some(),
                robust_pass: stress
                    .map(|_| stress_test.as_ref().is_some_and(|t| t.cases == t.passed)),
                stress_test,
            });
        }
        ranked.sort_by(|a, b| {
            b.qualifies()
                .cmp(&a.qualifies())
                .then(b.projected_pass.cmp(&a.projected_pass))
                .then_with(|| {
                    b.stress_test
                        .as_ref()
                        .map(|s| s.passed)
                        .cmp(&a.stress_test.as_ref().map(|s| s.passed))
                })
                .then(a.option.top_up.cmp(&b.option.top_up))
                .then(a.option.cost.cmp(&b.option.cost))
                .then(b.ranking_margin().total_cmp(&a.ranking_margin()))
                .then(a.option.fit.span_mm.total_cmp(&b.option.fit.span_mm))
                .then(a.option.fit.probe_pct.cmp(&b.option.fit.probe_pct))
        });
        Ok(SupplementPlan {
            revision,
            stress,
            original,
            ranked,
        })
    }

    pub(super) fn supplement(&mut self, entry: &SupplementSubmission) -> ResultOf<()> {
        let option = entry.supplement;
        let upgrade =
            (option.sensor_nm != self.report.instrument.sensor_nm).then_some(SensorQuote {
                sensor_nm: option.sensor_nm,
                fee: option.fee,
            });
        if !self.options(upgrade)?.contains(&option) {
            return Err("station, quote or additional budget does not match".into());
        }
        let a = option.fit;
        let s = &mut self.samples[1];
        // Only replace an unused slot. Original readings, metrology and the
        // reference span for all retained batch projections stay unchanged.
        s.spans.retain(|row| row.span_mm != a.span_mm);
        s.spans.push(station(a.span_mm, a.probe_pct));
        s.spans.sort_by(|a, b| a.span_mm.total_cmp(&b.span_mm));
        self.sensors[1].0.push((a.span_mm, option.sensor_nm));
        let r = &mut self.report;
        r.supplements.push(SupplementReceipt {
            first_step: r.history.len() + 1,
            option,
        });
        r.limit += option.top_up;
        r.remaining += u64::from(option.top_up);
        r.shortfall = 0;
        r.state = SequenceState::Next;
        r.next = Some(a);
        self.observe(a, entry.reading)
    }
}
