use kyuubiki_headless_sdk::{WorkflowGraphDefinition, WorkflowIteration};
use serde_json::{Value, json};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let source: Value = serde_json::from_str(include_str!("../fixtures/load-ramp.iteration.json"))?;
    let pipeline: WorkflowGraphDefinition = serde_json::from_value(source["graph"].clone())?;
    let step: WorkflowIteration = serde_json::from_value(source["iteration"].clone())?;
    let graph = pipeline.try_repeat_until(step)?;
    let request = json!({"graph": graph, "input_artifacts": source["input_artifacts"]});
    println!("{}", serde_json::to_string(&request)?);
    Ok(())
}
