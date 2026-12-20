//! Proposals are points on the host grid, never executable expressions or routing.
use super::{ResultOf, ask, provider};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{collections::BTreeSet, path::Path};

const BRIEF: &str = r#"Return only JSON {"designs":[{"grade":"A","root_um":16000,"tip_um":8000,"h_um":5000},...]}.
Supply a quick, diverse test matrix of exactly 12 distinct candidates. No calculations.
We will exhaustively optimize and check all limits elsewhere; do NOT solve or prove optimality.
Pick some points from A root 15-19 mm / tip 6-10 mm / h 5 mm near our prior guess;
a few thinner A sections, A equal widths around 14-15 mm and contrasting B sections.
Euler-Bernoulli cantilever, 0.2 m long; two equal-length halves. Rectangular section
with a common nominal thickness h. Root half width >= tip half width.
Both widths: 6000..24000 micrometres in steps of 250. h: 4000..5000 in steps of 250.
Grade A: E=69 GPa (+/-3%), rho=2700 kg/m3, alpha=23e-6 /K, k=160 W/(m K).
Grade B: E=200 GPa (+/-5%), rho=7800 kg/m3, alpha=12e-6 /K, k=45 W/(m K).
Three cases: tip force F=1,2,3 N, flux q=10000*F W/m2 across thickness. Both scale together
with the same service factor 1+/-10%. One-dimensional conduction, one face fixed at reference
temperature. Uniform free thermal curvature alpha*q/k adds to tip-force deflection.
Other independent deviations: root width, tip width and h +/-25 micrometres each, k +/-10%.
Even equal nominal widths use the same two-zone error model. No notch, axial preload or added mass.
All nominal and corner cases must satisfy: deflection <=1 mm, nominal bending stress anywhere
<=15 MPa, first unloaded in-plane bending frequency >=98 Hz and thickness delta T <=5 K.
This is only a plan, not a claim of feasibility. Include both grades and at least one equal-width design.
Use integer micrometres, grade A or B, no explanation, no other fields."#;

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
pub(super) enum Grade {
    A,
    B,
}

#[derive(Debug, Deserialize, Serialize, PartialEq, Eq, PartialOrd, Ord, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub(super) struct Section {
    pub grade: Grade,
    pub root_um: u32,
    pub tip_um: u32,
    pub h_um: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Proposal {
    pub designs: Vec<Section>,
}

impl Proposal {
    pub fn check(&self) -> ResultOf<()> {
        let mut unique = BTreeSet::new();
        if !(1..=112).contains(&self.designs.len()) {
            return Err("expected 1..112 designs".into());
        }
        for &s in &self.designs {
            if !unique.insert(s)
                || !(6000..=24000).contains(&s.tip_um)
                || !(s.tip_um..=24000).contains(&s.root_um)
                || !(4000..=5000).contains(&s.h_um)
                || [s.root_um, s.tip_um, s.h_um].iter().any(|x| x % 250 != 0)
            {
                return Err("duplicate or off-grid section".into());
            }
        }
        Ok(())
    }
}

pub(super) fn propose(out: &Path) -> ResultOf<()> {
    let proposal: Proposal = ask(out, "gpt-6.1-sol", BRIEF)?;
    proposal.check()?;
    if proposal.designs.len() != 12
        || !proposal.designs.iter().any(|d| d.root_um == d.tip_um)
        || !proposal.designs.iter().any(|d| d.root_um != d.tip_um)
        || ![Grade::A, Grade::B]
            .iter()
            .all(|grade| proposal.designs.iter().any(|d| &d.grade == grade))
    {
        return Err("proposal needs 12 designs, both grades, stepped and uniform sections".into());
    }
    provider::retain(out, "designs.json", &json!(proposal))?;
    println!("{}", json!(proposal));
    Ok(())
}
