//! Second, data-dependent model turn. Only derived, rounded physical numbers
//! from this synthetic exercise go to the planner. The host alone builds jobs.
use super::{ResultOf, ask, provider};
use kyuubiki_headless_sdk::workflow_optimization::Program;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{fs::File, io::Read, path::Path};

const QUESTION: &str = r#"Choose two independent stress tests of equal-mass stepped cantilevers.
We checked nominal + 64 corner deviations per load case. Worst deflection limit = 1000 um.
The table is [total worst displacement, free thermal part] in um. Both add in the same
direction. In experiment FORCE only the mechanical term increases; heat stays fixed.
In experiment HEAT only the thermal term increases. Basis points are 1/10000.
Choose one force_extra_bp from [25,35,40,45,50,55,60,75,100] to split the group as
evenly as possible between pass and fail. Choose one flux_extra_bp from [250,400,500,
600,750,1000,1250,1500] to make all of them fail by a small amount. These two
stress tests do not happen simultaneously. Do not change the original limits or
assert any outcomes. Return exactly {"force_extra_bp":int,"flux_extra_bp":int}.
No explanations, no code. Data: "#;

#[derive(Clone, Copy, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub(super) struct Challenge {
    pub force_extra_bp: u16,
    pub flux_extra_bp: u16,
}

impl Challenge {
    pub fn check(self) -> ResultOf<Self> {
        if !matches!(
            self.force_extra_bp,
            25 | 35 | 40 | 45 | 50 | 55 | 60 | 75 | 100
        ) || !matches!(
            self.flux_extra_bp,
            250 | 400 | 500 | 600 | 750 | 1000 | 1250 | 1500
        ) {
            return Err("unsupported challenge; no jobs created".into());
        }
        Ok(self)
    }

    pub fn read(path: &Path) -> ResultOf<Self> {
        let mut data = Vec::new();
        File::open(path)?.take(1025).read_to_end(&mut data)?;
        if data.len() > 1024 {
            return Err("oversized challenge".into());
        }
        serde_json::from_slice::<Self>(&data)?.check()
    }

    pub fn apply(self, mut spec: Program, combined: bool) -> ResultOf<Program> {
        let valid = self.check()?;
        let mut cases = Vec::new();
        // The simultaneous case is an explicit host-side follow-up, never a
        // reinterpretation of the two independent experiments requested above.
        let conditions = if combined {
            vec![("combined", valid.force_extra_bp, valid.flux_extra_bp)]
        } else {
            vec![
                ("force", valid.force_extra_bp, 0),
                ("heat", 0, valid.flux_extra_bp),
            ]
        };
        for (id, load, flux) in conditions {
            cases.push(serde_json::from_value(json!({
                "id":id,"values":{"force":3.*(1.+f64::from(load)/10000.),
                    "flux_force":3.*(1.+f64::from(flux)/10000.),"duty":1.}
            }))?);
        }
        spec.cases = cases;
        let q = spec
            .derived
            .iter_mut()
            .find(|d| d.id == "q")
            .ok_or("missing flux binding")?;
        q.value = serde_json::from_value(json!({"op":"mul","args":[10000,"flux_force","duty"]}))?;
        let prefix = if combined { "combined" } else { "challenge" };
        spec.id = format!("{prefix}-{}", spec.id);
        Ok(spec)
    }
}

fn features(report: &Value) -> ResultOf<Vec<[f64; 2]>> {
    let names = report["winners"].as_array().ok_or("missing ranking")?;
    if report["schema_version"] != "kyuubiki.robust-distinct-report/v1"
        || report["program_id"] != "coupled-step-m16"
        || !(2..=12).contains(&names.len())
    {
        return Err("expected an audited synthetic m16 study with 2..12 tied designs".into());
    }
    let mut rows = vec![];
    for id in names {
        let index = id
            .as_u64()
            .and_then(|i| i.checked_sub(1))
            .and_then(|i| usize::try_from(i).ok())
            .ok_or("invalid design index")?;
        let row = &report["designs"][index];
        let d = &row["worst"]["constraints"]["deflection"];
        let um = d["governing"]["value"]
            .as_f64()
            .ok_or("missing deflection")?
            * 1000.;
        if !(900.0..=1000.).contains(&um)
            || d["limit"] != 1.0
            || row["design"] != *id
            || row["worst"]["passed"] != true
            || row["parameters"]["alpha"] != 23e-6
            || row["parameters"]["k"] != 160.0
            || d["governing"]["case"] != "F3"
        {
            return Err("unexpected case, grade or deflection".into());
        }
        let thermal: f64 = 23e-6 * 33000. / (160. * 0.9) * 0.2 * 0.2 * 0.5 * 1e6;
        rows.push([
            (um * 1000.).round() / 1000.,
            (thermal * 1000.).round() / 1000.,
        ]);
    }
    rows.sort_by(|a, b| a[0].total_cmp(&b[0]));
    Ok(rows)
}

pub(super) fn propose(report: &Path, out: &Path) -> ResultOf<()> {
    let mut data = Vec::new();
    File::open(report)?.take(2_097_153).read_to_end(&mut data)?;
    if data.len() > 2_097_152 {
        return Err("oversized report".into());
    }
    let rows = features(&serde_json::from_slice(&data)?)?;
    let prompt = format!("{QUESTION}{}", json!(rows));
    let proposal: Challenge = ask(out, "gpt-6.1-sol", &prompt)?;
    let proposal = proposal.check()?;
    provider::retain(out, "features_um.json", &json!(rows))?;
    provider::retain(out, "challenge.json", &json!(proposal))?;
    println!("{}", json!(proposal));
    Ok(())
}
