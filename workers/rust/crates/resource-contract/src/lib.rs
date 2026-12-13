//! Portable usage declarations shared by operator packages and workflow nodes.
//! This contract does not depend on the Agent, solver, or a pricing policy.
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeSet;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceBasis {
    PerUse,
    PerWorkflow,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PhysicalResource {
    pub resource_id: String,
    pub unit: String,
    pub quantity: u32,
    pub basis: ResourceBasis,
}

pub fn valid_resource_code(value: &str) -> bool {
    (1..=96).contains(&value.len())
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
}

/// An explicit empty list means no physical inputs. Absence means unknown.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "Vec<PhysicalResource>")]
pub struct PhysicalResources(Vec<PhysicalResource>);

impl PhysicalResources {
    pub fn items(&self) -> &[PhysicalResource] {
        &self.0
    }

    // Use with serde(default) so null cannot masquerade as a missing declaration.
    pub fn deserialize_present<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Self>, D::Error> {
        Self::deserialize(d).map(Some)
    }
}

impl TryFrom<Vec<PhysicalResource>> for PhysicalResources {
    type Error = String;

    fn try_from(items: Vec<PhysicalResource>) -> Result<Self, Self::Error> {
        let mut ids = BTreeSet::new();
        for item in &items {
            if !valid_resource_code(&item.resource_id) || !valid_resource_code(&item.unit) {
                return Err("physical_resources requires valid resource_id and unit codes".into());
            }
            if item.quantity == 0 || !ids.insert(&item.resource_id) {
                return Err(format!(
                    "physical_resources: zero quantity or duplicate id: {}",
                    item.resource_id
                ));
            }
        }
        Ok(Self(items))
    }
}
