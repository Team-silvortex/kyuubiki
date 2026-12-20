//! Portable, bounded robust design studies compiled to native map_cases workflow graphs.
//! This layer knows nothing about beam formulas, GUI state, credentials or host routing.
mod distinct;
mod evaluate;
mod expression;
mod graph;
mod plan;
mod probe;

pub use distinct::{DistinctObservation, DistinctReport, PointSource, StageWork};
pub use evaluate::{
    ConstraintResult, DesignResult, Evaluation, Extreme, Observation, Ranking, Report, Rescore,
};
pub use graph::{Batch, Receipt};
pub use plan::{Plan, Preview};
pub use probe::{GridProbe, PointProbe, ProbeReading};

use crate::{SdkError, SdkResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

pub const PROGRAM: &str = "kyuubiki.robust-workflow/v1";
pub const REPORT: &str = "kyuubiki.robust-report/v1";

pub type Values = BTreeMap<String, f64>;

// Numeric maps and solver models would otherwise silently keep the last
// occurrence of a duplicate key. Reject ambiguity before fingerprinting.
fn unique<'de, D: serde::Deserializer<'de>, T: serde::de::DeserializeOwned>(
    d: D,
) -> Result<T, D::Error> {
    let raw = crate::solver_rpc_json::UniqueValue::deserialize(d)?;
    serde_json::from_value(raw.0).map_err(serde::de::Error::custom)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Program {
    pub schema_version: String,
    pub id: String,
    pub variables: Vec<Axis>,
    pub cases: Vec<Level>,
    #[serde(default)]
    pub uncertainties: Vec<Uncertainty>,
    #[serde(default)]
    pub derived: Vec<Definition>,
    pub stages: Vec<Stage>,
    pub constraints: Vec<Constraint>,
    pub objective: Objective,
    pub max_parallel_solves: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Axis {
    pub id: String,
    pub levels: Vec<Level>,
}

/// A level can bind multiple correlated properties, e.g. a material grade.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Level {
    pub id: String,
    #[serde(deserialize_with = "unique")]
    pub values: Values,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Uncertainty {
    pub variable: String,
    pub mode: Mode,
    /// Evaluated in the *nominal* environment, before any perturbations.
    pub radius: Expr,
    /// Optional fractions strictly between -1 and 1, in addition to both ends.
    #[serde(default)]
    pub interior: Vec<f64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Absolute,
    Fraction,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    pub id: String,
    pub value: Expr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    pub id: String,
    pub operator_id: String,
    /// Literal JSON except for leaves of the form {"$expr": <Expr>}.
    #[serde(deserialize_with = "unique")]
    pub model: Value,
    pub fields: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Expr {
    Constant(f64),
    Reference(String),
    Call { op: Op, args: Vec<Expr> },
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Add,
    Sub,
    Mul,
    Div,
    Min,
    Max,
    Abs,
    Neg,
    Sqrt,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Constraint {
    pub id: String,
    pub value: Expr,
    pub relation: Relation,
    pub limit: Expr,
    pub unit: String,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Relation {
    Le,
    Ge,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Objective {
    pub direction: Direction,
    pub value: Expr,
    pub unit: String,
}

#[derive(Debug, Copy, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Direction {
    Minimize,
    Maximize,
}

fn invalid(message: impl Into<String>) -> SdkError {
    SdkError::Validation {
        errors: vec![format!("robust workflow: {}", message.into())],
    }
}

fn check(ok: bool, message: &str) -> SdkResult<()> {
    if ok { Ok(()) } else { Err(invalid(message)) }
}

fn digest(data: &impl Serialize) -> SdkResult<String> {
    use sha2::{Digest, Sha256};
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(data)?)))
}

#[cfg(test)]
mod tests;
