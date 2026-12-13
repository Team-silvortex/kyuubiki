use super::pricing::{PriceSnapshot, PriceStatus};
use kyuubiki_headless_sdk::workflow_resources::{OperatorResourceManifest, ResourcePlan};

const PACKAGE: &[u8] = include_bytes!("../cantilever_lab/retest-workflow.json");
const MANIFEST: &str = include_str!("../cantilever_lab/retest-operator.json");

fn operator() -> OperatorResourceManifest {
    serde_json::from_str(MANIFEST).unwrap()
}

fn prices() -> PriceSnapshot {
    serde_json::from_str(include_str!("../cantilever_lab/retest-prices.json")).unwrap()
}

#[test]
fn repricing_same_plan_preserves_the_original_estimate() {
    let plan = ResourcePlan::from_workflow_package(PACKAGE, &[operator()]).unwrap();
    let mut p = prices();
    let first = serde_json::to_value(p.estimate(&plan, p.valid_from).unwrap()).unwrap();
    assert_eq!(first["total_minor"], 500 + 2 * 200 + 4 * 100);
    p.snapshot_id = "lab-B".into();
    p.prices[2].unit_price_minor = 150;
    assert_eq!(
        p.estimate(&plan, p.valid_from).unwrap().total_minor,
        Some(1500)
    );
    assert_eq!(first["lines"][2]["unit_price_minor"], 100);
    assert_eq!(first["snapshot_id"], "synthetic-lab-A");
}

#[test]
fn missing_manifest_is_partial_even_with_local_quantities() {
    let p = prices();
    let plan = ResourcePlan::from_workflow_package(PACKAGE, &[]).unwrap();
    let report = p.estimate(&plan, p.valid_from).unwrap();
    assert_eq!(report.undeclared_nodes, ["load-a", "load-b"]);
    assert_eq!(report.known_subtotal_minor, 400);
    assert_eq!(report.total_minor, None);
}

#[test]
fn stale_prices_mismatched_units_and_missing_lines_are_distinct_from_free_items() {
    let plan = ResourcePlan::from_workflow_package(PACKAGE, &[operator()]).unwrap();
    let mut p = prices();
    for (at, status) in [
        (p.valid_from - 1, PriceStatus::NotYetValid),
        (p.valid_until, PriceStatus::Expired),
    ] {
        let report = p.estimate(&plan, at).unwrap();
        assert_eq!(report.total_minor, None);
        assert!(
            report
                .lines
                .iter()
                .all(|l| l.status == status && l.amount_minor.is_none())
        );
    }
    p.prices[2].unit_price_minor = 0;
    assert_eq!(
        p.estimate(&plan, p.valid_until - 1).unwrap().total_minor,
        Some(900)
    );
    p.prices[1].unit = "hour".into();
    p.prices.pop();
    let partial = p.estimate(&plan, p.valid_from).unwrap();
    assert_eq!(partial.lines[0].status, PriceStatus::UnitMismatch);
    assert_eq!(partial.lines[2].status, PriceStatus::Missing);
    assert_eq!(partial.known_subtotal_minor, 500);
    assert_eq!(partial.total_minor, None);
}

#[test]
fn reject_ambiguous_prices_and_checked_arithmetic_overflow() {
    let plan = ResourcePlan::from_workflow_package(PACKAGE, &[operator()]).unwrap();
    let mut p = prices();
    p.prices.push(p.prices[0].clone());
    assert!(p.estimate(&plan, p.valid_from).is_err());
    p.prices.pop();
    p.prices[0].unit_price_minor = u64::MAX;
    assert!(p.estimate(&plan, p.valid_from).is_err());
    p.prices[0].unit_price_minor = 1;
    p.prices[2].unit_price_minor = u64::MAX;
    assert!(p.estimate(&plan, p.valid_from).is_err());
    p.valid_until = p.valid_from;
    assert!(p.estimate(&plan, p.valid_from).is_err());
}
