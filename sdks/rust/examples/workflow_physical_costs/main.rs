//! Offline planning only. These synthetic prices are not quotes or measured costs.
mod pricing;
#[cfg(test)]
mod tests;

use kyuubiki_headless_sdk::workflow_resources::ResourcePlan;
use pricing::PriceSnapshot;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let operator = serde_json::from_str(include_str!("../cantilever_lab/retest-operator.json"))?;
    let plan = ResourcePlan::from_workflow_package(
        include_bytes!("../cantilever_lab/retest-workflow.json"),
        &[operator],
    )?;
    let first: PriceSnapshot =
        serde_json::from_str(include_str!("../cantilever_lab/retest-prices.json"))?;
    let mut second = first.clone();
    second.snapshot_id = "synthetic-lab-B".into();
    second.valid_from = first.valid_until;
    second.valid_until += 86400;
    for price in &mut second.prices {
        if price.resource_id == "lab.read" {
            price.unit_price_minor = 150;
        }
    }
    // Price the same plan twice without dispatching either step or changing the graph.
    for (snapshot, at) in [
        (&first, first.valid_from),
        (&first, first.valid_until),
        (&second, second.valid_from),
    ] {
        let estimate = snapshot.estimate(&plan, at)?;
        println!("{}", serde_json::to_string(&estimate)?);
    }
    Ok(())
}
