use super::*;
use kyuubiki_headless_sdk::cantilever::{Parameters, run_with_parameters, verified_run};

pub(super) fn check(addr: SocketAddr, agent: &str, parent: &Path, loaded: &Summary) {
    let mut reports = vec![];
    for (step, process, error, expected) in [
        (1., 25., 1., None),
        (1., 25., 0.25, Some((3715, 3715, 1))),
        (1., 23., 1., Some((3714, 3715, 1))),
        (1., 20., 1., Some((3711, 3718, 1))),
        (5., 20., 1., Some((3715, 3715, 1))),
        (10., 20., 1., None),
        (1., 10., 1., Some((3701, 3728, 2))),
    ] {
        let c = sweep::Capability::from_um(step, process, error).unwrap();
        let sdk = loaded.optimize_manufacturing(c).unwrap();
        let input = serde_json::from_value(serde_json::json!(sdk.input)).unwrap();
        let report = study_manufacturing_optimum(input).unwrap();
        assert_eq!(serde_json::json!(sdk), serde_json::json!(report));
        let b = &report.materials[1];
        assert!(report.materials[0].physical.is_none());
        assert_eq!(
            b.assured
                .as_ref()
                .map(|r| (r.first_nm, r.last_nm, b.distinguishable)),
            expected.map(|(lo, hi, n)| (lo * 1000, hi * 1000, n))
        );
        reports.push(report);
    }
    // Independent solves: straddle the stress threshold by one nm, then
    // check both ends of each new interval at the thin process corner.
    for (name, thickness_mm) in [
        ("boundary", [3.688935, 3.688936]),
        ("p20", [3.711 - 0.020, 3.718 - 0.020]),
        ("p10", [3.701 - 0.010, 3.728 - 0.010]),
    ] {
        let params = Parameters {
            span_mm: 250.,
            width_mm: 25.,
            thickness_mm,
            youngs_gpa: [190.; 2],
            loads_n: [0.75, 1.5, 3.].map(|f| f * 1.1),
        };
        let dir = parent.join(format!("manufacture-{name}"));
        run_with_parameters(addr, agent, &dir, params, || false, |_| {}).unwrap();
        let cases = verified_run(&dir)
            .unwrap()
            .at_load(params.loads_n[2], [None, None])
            .unwrap()
            .unwrap();
        for (i, sample) in cases.samples.iter().enumerate() {
            assert!(sample.tip_m.abs() * 1000. <= 0.88);
            assert_eq!(
                sample.max_stress_pa <= 14.55e6,
                name != "boundary" || i == 1
            );
        }
    }
    for (thickness, pass) in [
        (3.740573, true),
        (3.740574, false),
        (3.738, true),
        (3.711, true),
        (3.731, true),
    ] {
        assert_eq!(250. * 25. * thickness * 1e-6 * 7800. * 1.02 <= 186., pass);
    }
    std::fs::write(
        parent.join("optimization.json"),
        serde_json::to_vec(&reports).unwrap(),
    )
    .unwrap();
}
