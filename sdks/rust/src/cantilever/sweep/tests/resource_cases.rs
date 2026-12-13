use super::*;

// Independent oracle for a small exact-geometry, exact-force experiment.
// Project out translation and rotation via Fourier-Motzkin elimination,
// rather than the production three-plane vertex algorithm.
pub(super) fn reference_gap(s: &JointRequest, mask: u8, fit: &[usize], sensor: f64) -> Option<f64> {
    let mut rows = vec![[-1., 0., 0., 0.], [0., -1., 0., 0.], [0., 0., -1., 0.]];
    for (j, span) in s.spans.iter().enumerate() {
        let l = span.span_mm / 250.;
        for (x, readings, used) in [
            (l, span.tips_um, true),
            (0.4 * l, span.probe_um, mask & (1 << j) != 0),
        ] {
            if !used {
                continue;
            }
            let bend = x * x * (3. * l - x) / 2.;
            for &i in fit {
                let f = span.loads_n[i];
                rows.push([1., x * l, bend, (readings[i] + sensor) / f]);
                rows.push([-1., -x * l, -bend, (sensor - readings[i]) / f]);
            }
        }
    }
    let bounds = |rows: &[[f64; 4]]| {
        let (mut lo, mut hi) = (0_f64, f64::INFINITY);
        for &[_, _, c, d] in rows {
            if c > 1e-12 {
                hi = hi.min(d / c);
            } else if c < -1e-12 {
                lo = lo.max(d / c);
            } else if d < -1e-10 {
                return None;
            }
        }
        (lo <= hi && hi > 0.).then_some([lo, hi])
    };
    if bounds(&rows).is_some() {
        return None;
    } // rigid base
    for k in [0, 1] {
        let mut next: Vec<[f64; 4]> = rows.iter().copied().filter(|r| r[k] == 0.).collect();
        for a in rows.iter().filter(|r| r[k] > 0.) {
            for b in rows.iter().filter(|r| r[k] < 0.) {
                next.push(std::array::from_fn(|i| a[i] / a[k] - b[i] / b[k]));
            }
        }
        rows = next;
    }
    let [lo, hi] = bounds(&rows)?;
    let e = |b: f64, t: f64| 4. * 250_f64.powi(3) / (25. * t.powi(3) * b);
    Some((e(hi, s.thickness_mm + 0.001) - 200.).max(200. - e(lo, s.thickness_mm - 0.001)))
}

#[test]
fn independent_small_grid_matches_layout_cost_holdout_and_clearance() {
    let mut q = request();
    q.setup = SetupBudget::default();
    q.costs.instruments.truncate(2);
    q.costs.limit = 130;
    for (i, s) in q.specimens.iter_mut().enumerate() {
        s.force_error_n = 0.;
        s.spans.remove(1);
        // A direct forward witness covers the holdout for every subset.
        let b = 4. * 250_f64.powi(3) / (25. * s.thickness_mm.powi(3) * [196., 202.][i]);
        for span in &s.spans {
            let l = span.span_mm / 250.;
            for (x, readings) in [(l, span.tips_um), (0.4 * l, span.probe_um)] {
                let compliance = 4. + 8. * x * l + b * x * x * (3. * l - x) / 2.;
                for (u, f) in readings.into_iter().zip(span.loads_n) {
                    assert!((u - compliance * f).abs() < 0.1);
                }
            }
        }
    }
    let out = q.estimate().unwrap();
    let mut prices = Vec::new();
    for (nm, fee) in [(100, 80_u64), (200, 40)] {
        for mask in 0_u8..4 {
            for fit in [&[0_usize][..], &[1][..], &[0, 1][..]] {
                let gap = q
                    .specimens
                    .iter()
                    .map(|s| reference_gap(s, mask, fit, f64::from(nm) / 1000.).unwrap_or(0.))
                    .fold(f64::INFINITY, f64::min);
                let training = fit.iter().map(|&i| [0.75, 2.4][i]).collect::<Vec<_>>();
                let actual = out.plans.iter().find(|p| {
                    p.instrument.sensor_nm == nm
                        && p.training_n == training
                        && p.stations
                            .iter()
                            .enumerate()
                            .all(|(i, x)| x.probe_pct.is_some() == (mask & (1 << i) != 0))
                });
                assert_eq!(actual.is_some(), gap >= 0.2);
                if let Some(p) = actual {
                    let price =
                        fee + 20 + (fit.len() as u64 + 1) * (12 + 2 * u64::from(mask.count_ones()));
                    assert!((p.margin_gpa - gap).abs() < 1e-7);
                    assert_eq!(p.cost, price);
                    prices.push(price);
                }
            }
        }
    }
    prices.sort_unstable();
    assert_eq!((out.examined, out.unverified), (24, 0));
    assert!(!prices.is_empty() && prices.len() < 24);
    assert_eq!(prices, out.plans.iter().map(|p| p.cost).collect::<Vec<_>>());
    assert_eq!(out.affordable, prices.iter().filter(|&&p| p <= 130).count());
}

pub(super) fn request() -> ResourceRequest {
    ResourceRequest {
        specimens: ["3701", "3728"].map(|id| setup_cases::sample(id, 1000)),
        setup: SetupBudget {
            probe_mm: 0.05,
            span_mm: 0.1,
            remount_pct: 1.,
        },
        min_margin_gpa: 0.2,
        costs: serde_json::from_str(include_str!(
            "../../../../examples/cantilever_lab/resource-costs.json"
        ))
        .unwrap(),
    }
}

#[test]
fn price_changes_do_not_turn_mounts_into_measurements() {
    let mut q = request();
    let out = q.estimate().unwrap();
    assert_eq!(out.outcome, ResourceOutcome::Affordable);
    assert_eq!(
        (out.examined, out.qualified, out.affordable, out.unverified),
        (180, 6, 5, 0)
    );
    assert_eq!(out.affordable_by_rounds, [5, 0, 0]);
    let best = &out.plans[0];
    assert_eq!(best.costs_by_rounds, [132, 184, 236]);
    assert_eq!((best.mounts, best.loads, best.readings), (4, 8, 16));
    assert_eq!(best.training_n, [2.4]);
    assert_eq!(best.holdout_n, 3.);
    assert_eq!(
        best.stations.iter().map(|s| s.span_mm).collect::<Vec<_>>(),
        [100., 250.]
    );
    assert!(best.stations.iter().all(|s| s.probe_pct == Some(40)));
    assert_eq!(out.plans[1].cost, 148);
    assert_eq!(out.plans[1].training_n, [0.75, 2.4]);
    assert_eq!(out.plans.last().unwrap().cost, 182);
    assert_eq!(out.frontier, [0]);
    q.costs.rounds = 2;
    let twice = q.estimate().unwrap();
    assert_eq!(twice.outcome, ResourceOutcome::OverBudget);
    assert_eq!(twice.plans[0].cost, 184);
    assert_eq!(twice.plans[0].modulus_gpa, best.modulus_gpa);
    assert_eq!(twice.plans[0].mounts, 8);
    q.costs.limit = 184;
    assert_eq!(q.estimate().unwrap().affordable, 1);
}

#[test]
fn no_match_and_unverified_are_not_budget_failures() {
    let mut q = request();
    q.costs.instruments.truncate(1);
    q.min_margin_gpa = 10.;
    let none = q.estimate().unwrap();
    assert_eq!(none.outcome, ResourceOutcome::NoMatch);
    assert!(none.plans.is_empty());
    q.min_margin_gpa = 0.2;
    for s in &mut q.specimens[0].spans {
        s.tips_um[2] += 5.;
    }
    let mismatch = q.estimate().unwrap();
    assert_eq!(mismatch.outcome, ResourceOutcome::Unverified);
    assert_eq!(mismatch.unverified, mismatch.examined);
}

#[test]
fn omitted_gauges_and_loads_cannot_change_the_chosen_fit() {
    let mut q = request();
    q.setup.span_mm = 0.05;
    q.setup.remount_pct = 0.5;
    let out = q.estimate().unwrap();
    assert_eq!(
        out.frontier
            .iter()
            .map(|&i| out.plans[i].cost)
            .collect::<Vec<_>>(),
        [92, 128, 132]
    );
    let partial = &out.plans[out.frontier[1]];
    assert_eq!(partial.stations[0].probe_pct, None);
    assert_eq!(partial.readings, 12);
    assert_eq!(partial.training_n, [2.4]);
    for s in &mut q.specimens {
        s.spans[0].probe_um[2] += 5.;
        s.spans[2].tips_um[0] += 5.;
        s.spans[1].tips_um[2] += 5.;
        s.spans.reverse();
    }
    let updated = q.estimate().unwrap();
    let kept = updated.plans.iter().find(|p| p.cost == 128).unwrap();
    assert_eq!(kept.modulus_gpa, partial.modulus_gpa);
    assert!(updated.unverified > 0);
}

#[test]
fn resource_plans_refuse_invalid_pricing_or_mismatched_evidence() {
    for change in [
        (|q: &mut ResourceRequest| q.costs.rounds = 0) as fn(&mut ResourceRequest),
        |q| q.costs.rounds = 4,
        |q| q.costs.instruments.clear(),
        |q| q.costs.instruments[1].sensor_nm = 100,
        |q| q.costs.instruments[0].sensor_nm = 0,
        |q| q.costs.instruments[0].sensor_nm = 1001,
        |q| q.specimens[1].spans[1].probe_pct = 50,
        |q| q.specimens[0].source = ReadingSource::Manual,
    ] {
        let mut q = request();
        change(&mut q);
        assert!(q.estimate().is_err());
    }
}
