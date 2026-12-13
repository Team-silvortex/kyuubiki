use super::*;

fn b(step: f64, process: f64, error: f64) -> ProcessDesign {
    let s = margin_cases::supplement();
    let c = Capability::from_um(step, process, error).unwrap();
    let [a, b] = s.optimize_manufacturing(c).unwrap().materials;
    assert!(a.physical.is_none() && a.assured.is_none());
    b
}

#[test]
fn physical_window_and_single_reading_acceptance_are_distinct() {
    let r = b(1., 25., 1.);
    assert_eq!(r.part_nm, Some([3_688_936, 3_740_573]));
    assert_eq!(r.accept_nm, Some([3_689_936, 3_739_573]));
    assert_eq!(
        r.physical.unwrap(),
        Setpoints {
            first_nm: 3_714_000,
            last_nm: 3_715_000,
            count: 2
        }
    );
    assert!(r.assured.is_none());
    assert_eq!(r.balanced_nm, Some(3_715_000));
    assert_eq!(r.max_process_nm, Some(23_573));
    assert_eq!(r.max_error_nm, Some(286));
    assert_eq!(b(1., 23.573, 1.).assured.unwrap().count, 1);
    assert!(b(1., 23.574, 1.).assured.is_none());
    assert_eq!(b(1., 25., 0.286).assured.unwrap().first_nm, 3_715_000);
    assert!(b(1., 25., 0.287).assured.is_none());
    let exact = b(1., 25., 0.);
    assert_eq!(exact.physical, exact.assured);
    assert_eq!(exact.distinguishable, 1);
    let oversized = b(1., 25., 26.);
    assert!(oversized.accept_nm.is_none() && oversized.assured.is_none());
    assert_eq!(oversized.physical, exact.physical);
}

#[test]
fn search_can_find_new_targets_and_does_not_expand_the_saved_plan() {
    let s = margin_cases::supplement();
    let before = serde_json::json!(s);
    let c = Capability::from_um(1., 20., 1.).unwrap();
    let [_, r] = s.optimize_manufacturing(c).unwrap().materials;
    assert_eq!(
        r.assured.unwrap(),
        Setpoints {
            first_nm: 3_711_000,
            last_nm: 3_718_000,
            count: 8
        }
    );
    assert_eq!(r.physical.unwrap().count, 12);
    assert_eq!(r.distinguishable, 1);
    assert_eq!(r.balanced_nm, Some(3_715_000));
    assert_eq!(b(5., 20., 1.).assured.unwrap().count, 1);
    assert!(b(10., 20., 1.).assured.is_none());
    let thin = b(1., 10., 1.);
    assert_eq!(
        thin.assured.unwrap(),
        Setpoints {
            first_nm: 3_701_000,
            last_nm: 3_728_000,
            count: 28
        }
    );
    assert_eq!(thin.distinguishable, 2);
    assert_eq!(serde_json::json!(s), before);
}

#[test]
fn independent_grid_enumeration_confirms_limits_and_spacing() {
    let s = margin_cases::supplement();
    for (step_nm, process_nm, error_nm) in [
        (500, 25000, 100),
        (2500, 20000, 1000),
        (3000, 10000, 500),
        (10000, 15000, 0),
        (50000, 25000, 0),
        (1000, 0, 0),
        (5000, 26000, 0),
    ] {
        let c = Capability {
            step_nm,
            process_nm,
            error_nm,
        };
        let [_, opt] = s.optimize_manufacturing(c).unwrap().materials;
        let mut physical = vec![];
        let mut strict = vec![];
        let mut separate = vec![];
        for n in 3_000_000..=4_000_000_u32 {
            if !n.is_multiple_of(step_nm) {
                continue;
            }
            let meets = |radius: u32| {
                let low = f64::from(n - radius) / 1e6;
                let high = f64::from(n + radius) / 1e6;
                4. * 3.3 * 250_f64.powi(3) / (190000. * 25. * low.powi(3)) <= 0.88
                    && 198. / low.powi(2) <= 14.55
                    && high * 49.725 <= 186.
            };
            if meets(process_nm) {
                physical.push(n);
            }
            if meets(process_nm + 2 * error_nm) {
                strict.push(n);
                if separate
                    .last()
                    .is_none_or(|&last| n - last > 2 * (process_nm + error_nm))
                {
                    separate.push(n);
                }
            }
        }
        let compact = |v: Vec<u32>| {
            v.first().map(|&first_nm| Setpoints {
                first_nm,
                last_nm: *v.last().unwrap(),
                count: v.len() as u32,
            })
        };
        assert_eq!(opt.physical, compact(physical));
        assert_eq!(opt.assured, compact(strict));
        assert_eq!(opt.distinguishable as usize, separate.len());
    }
}

#[test]
fn no_mass_cap_fine_step_and_empty_or_invalid_intervals() {
    let summary = evaluate(DEMO, "local", &cases()).unwrap();
    let c = Capability::from_um(0.001, 0., 0.).unwrap();
    let r = summary.optimize_manufacturing(c).unwrap();
    let [_, b] = r.materials;
    let window = b.assured.unwrap();
    assert_eq!(window.last_nm, 4_000_000);
    assert_eq!(window.count, b.distinguishable);
    assert_eq!(b.balanced_nm, Some(4_000_000));
    let mut input = r.input;
    input.max_mass_g = Some(1.);
    assert!(
        input
            .optimize()
            .unwrap()
            .materials
            .iter()
            .all(|m| m.part_nm.is_none() && m.physical.is_none())
    );
    input.max_mass_g = Some(f64::INFINITY);
    assert!(input.optimize().is_err());
    input.max_mass_g = None;
    input.capability.step_nm = 0;
    assert!(input.optimize().is_err());
}
