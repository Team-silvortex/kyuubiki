//! One laboratory policy, separate from the SDK's price-free resource plan.
use kyuubiki_headless_sdk::workflow_resources::{Requirement, ResourcePlan, valid_resource_code};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Caller-supplied laboratory prices, valid over [valid_from, valid_until) in Unix seconds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PriceSnapshot {
    pub snapshot_id: String,
    pub currency: String,
    pub valid_from: u64,
    pub valid_until: u64,
    pub prices: Vec<UnitPrice>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct UnitPrice {
    pub resource_id: String,
    pub unit: String,
    pub unit_price_minor: u64,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PriceStatus {
    Quoted,
    NotYetValid,
    Expired,
    Missing,
    UnitMismatch,
}

#[derive(Debug, Serialize)]
pub struct CostLine<'a> {
    pub requirement: &'a Requirement,
    pub status: PriceStatus,
    pub unit_price_minor: Option<u64>,
    pub amount_minor: Option<u64>,
}

/// Serialize this report to retain the exact prices applied, not the full private price book.
#[derive(Debug, Serialize)]
pub struct CostEstimate<'a> {
    pub graph_id: &'a str,
    pub graph_version: Option<&'a str>,
    pub snapshot_id: &'a str,
    pub currency: &'a str,
    pub valid_from: u64,
    pub valid_until: u64,
    pub at: u64,
    pub lines: Vec<CostLine<'a>>,
    pub undeclared_nodes: &'a [String],
    pub known_subtotal_minor: u64,
    pub total_minor: Option<u64>,
}

impl PriceSnapshot {
    pub fn estimate<'a>(
        &'a self,
        plan: &'a ResourcePlan,
        at: u64,
    ) -> Result<CostEstimate<'a>, String> {
        if self.snapshot_id.trim().is_empty()
            || self.currency.len() != 3
            || !self.currency.bytes().all(|b| b.is_ascii_uppercase())
            || self.valid_from >= self.valid_until
        {
            return Err("invalid snapshot id, currency or validity interval".into());
        }
        let mut prices = BTreeMap::new();
        for price in &self.prices {
            if !valid_resource_code(&price.resource_id)
                || !valid_resource_code(&price.unit)
                || prices.insert(price.resource_id.as_str(), price).is_some()
            {
                return Err(format!(
                    "invalid or duplicate price for {}",
                    price.resource_id
                ));
            }
        }
        let mut lines = Vec::with_capacity(plan.requirements().len());
        let mut subtotal = 0_u64;
        let mut complete = plan.undeclared_nodes().is_empty();
        for row in plan.requirements() {
            let (status, unit_price_minor) = match prices.get(row.resource_id.as_str()) {
                None => (PriceStatus::Missing, None),
                Some(p) if p.unit != row.unit => (PriceStatus::UnitMismatch, None),
                Some(_) if at < self.valid_from => (PriceStatus::NotYetValid, None),
                Some(_) if at >= self.valid_until => (PriceStatus::Expired, None),
                Some(p) => (PriceStatus::Quoted, Some(p.unit_price_minor)),
            };
            let amount_minor = if let Some(price) = unit_price_minor {
                let amount = row
                    .quantity
                    .checked_mul(price)
                    .ok_or_else(|| format!("{}: amount overflow", row.resource_id))?;
                subtotal = subtotal.checked_add(amount).ok_or("cost total overflow")?;
                Some(amount)
            } else {
                complete = false;
                None
            };
            lines.push(CostLine {
                requirement: row,
                status,
                unit_price_minor,
                amount_minor,
            });
        }
        Ok(CostEstimate {
            graph_id: &plan.graph_id,
            graph_version: plan.graph_version.as_deref(),
            snapshot_id: &self.snapshot_id,
            currency: &self.currency,
            valid_from: self.valid_from,
            valid_until: self.valid_until,
            at,
            lines,
            undeclared_nodes: plan.undeclared_nodes(),
            known_subtotal_minor: subtotal,
            total_minor: complete.then_some(subtotal),
        })
    }
}
