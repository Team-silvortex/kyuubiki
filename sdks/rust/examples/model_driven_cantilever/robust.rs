//! Optional model-selected test points for the rectangular beam sweep.
//! A proposal is data, not an approval: only integer dimensions can cross this boundary.
use super::{ResultOf, ask, provider};
use kyuubiki_headless_sdk::workflow_optimization::{Level, Program};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::Path;
use std::{
    fs::File,
    io::{Read, Write},
};

#[path = "hub.rs"]
pub(super) mod hub;

const BRIEF: &str = "Plan a small independent check for an ideal 200 mm end-loaded Euler-Bernoulli \
cantilever. SI density, no self-weight. Material A: E=69 GPa, density 2700 kg/m^3, E +/-3%; \
B: E=200 GPa, density 7800 kg/m^3, E +/-5%. Downward tip loads 1,2,3 N each +/-10%. \
Uniform solid rectangle: nominal width b=12000..24000 and bending thickness h=3000..5000, \
in whole micrometres, each with independent +/-25 micrometre tolerance. Require |tip|<=1 mm \
and |bending stress|<=15 MPa even at simultaneous adverse bounds. Minimize upper mass. \
Select one boundary candidate per material for the nominal dimensions domain; also propose \
one candidate where all realized dimensions must remain inside those limits and one deliberately \
lighter control likely to fail. I=bh^3/12, W=bh^2/6. All four points must be distinct. \
Return only one JSON object. Its four keys must be \"a\", \"b\", \"inside\", \"control\". \
For each key give an object with just \"width_um\" and \"thickness_um\". Both are positive \
integers, not arrays, strings or formulas. For \"inside\" keep width_um in 12025..23975 \
and thickness_um in 3025..4975. \
The host will simulate BOTH materials at all proposed dimensions, not trust any predictions.";

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Point {
    width_um: u32,
    thickness_um: u32,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Probes {
    a: Point,
    b: Point,
    inside: Point,
    control: Point,
}

impl Probes {
    fn axes(&self) -> ResultOf<(Vec<u32>, Vec<u32>)> {
        let points = [self.a, self.b, self.inside, self.control];
        let mut widths = Vec::new();
        let mut thicknesses = Vec::new();
        for (i, point) in points.iter().enumerate() {
            let pad = if *point == self.inside { 25 } else { 0 };
            if !(12000 + pad..=24000 - pad).contains(&point.width_um)
                || !(3000 + pad..=5000 - pad).contains(&point.thickness_um)
                || points[..i].contains(point)
            {
                return Err("expected four distinct in-domain cross sections".into());
            }
            widths.push(point.width_um);
            thicknesses.push(point.thickness_um);
        }
        for v in [&mut widths, &mut thicknesses] {
            v.sort_unstable();
            v.dedup();
        }
        Ok((widths, thicknesses))
    }

    fn workflow(&self) -> ResultOf<Program> {
        let (widths, thicknesses) = self.axes()?;
        let mut program: Program = serde_json::from_str(include_str!(
            "../../fixtures/robust-cantilever.workflow.json"
        ))?;
        program.id = "fresh-api-cantilever".into();
        for (axis, key, points) in [
            ("width", "b_um", widths),
            ("thickness", "h_um", thicknesses),
        ] {
            let target = program
                .variables
                .iter_mut()
                .find(|v| v.id == axis)
                .ok_or("missing design axis")?;
            target.levels = points
                .into_iter()
                .map(|x| Level {
                    id: x.to_string(),
                    values: [(key.to_owned(), f64::from(x))].into(),
                })
                .collect();
        }
        program
            .clone()
            .compile(&["solve.beam_1d"], 2 * 4 * 4 * 3 * 17)?;
        Ok(program)
    }

    fn validated_plan(&self) -> ResultOf<serde_json::Value> {
        let (widths, thicknesses) = self.axes()?;
        let mm = |v: Vec<u32>| {
            v.into_iter()
                .map(|u| f64::from(u) / 1000.)
                .collect::<Vec<_>>()
        };
        // The model cannot choose materials, tolerances, loads, limits, or dispatch endpoints.
        Ok(json!({
            "materials": [{"name":"A","modulusGPa":69,"densityKgM3":2700},
                          {"name":"B","modulusGPa":200,"densityKgM3":7800}],
            "widthsMm": mm(widths), "thicknessesMm": mm(thicknesses),
            "maxDisplacementMm": 1, "maxStressMPa": 15,
            "uncertainty":{"widthMm":0.025,"thicknessMm":0.025,"modulusPct":[3,5],"loadPct":10}
        }))
    }
}

/// Convert an existing proposal without another API call or any job submission.
pub(super) fn workflow(input: &Path, output: &Path) -> ResultOf<()> {
    let mut data = Vec::new();
    File::open(input)?.take(4097).read_to_end(&mut data)?;
    if data.len() > 4096 {
        return Err("oversized probe proposal".into());
    }
    let probes: Probes = serde_json::from_slice(&data)?;
    let program = probes.workflow()?;
    let mut file = File::create_new(output)?;
    file.write_all(&serde_json::to_vec_pretty(&program)?)?;
    file.sync_all()?;
    Ok(())
}

pub(super) fn propose(out: &Path) -> ResultOf<()> {
    let probes: Probes = ask(out, "gpt-6.1-sol", BRIEF)?;
    let plan = probes.validated_plan()?;
    let program = probes.workflow()?;
    provider::retain(out, "probes.json", &json!(probes))?;
    provider::retain(out, "beam-design-plan.json", &plan)?;
    provider::retain(out, "robust-workflow.json", &json!(program))?;
    println!("{plan}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proposal_only_selects_bounded_dimensions() {
        let p = |width_um, thickness_um| Point {
            width_um,
            thickness_um,
        };
        let mut probes = Probes {
            a: p(12839, 5000),
            b: p(12002, 4720),
            inside: p(13200, 4975),
            control: p(12838, 5000),
        };
        let plan = probes.validated_plan().unwrap();
        assert_eq!(plan["thicknessesMm"], json!([4.72, 4.975, 5.0]));
        assert_eq!(plan["widthsMm"], json!([12.002, 12.838, 12.839, 13.2]));
        assert_eq!(plan["uncertainty"]["modulusPct"], json!([3, 5]));
        let workflow = probes.workflow().unwrap();
        assert_eq!(workflow.variables[1].levels[2].values["b_um"], 12839.);
        assert_eq!(workflow.variables[2].levels.len(), 3);
        assert_eq!(
            workflow
                .compile(&["solve.beam_1d"], 1224)
                .unwrap()
                .preview()
                .solves,
            1224
        );
        probes.inside.thickness_um += 1;
        assert!(probes.workflow().is_err());
        assert!(probes.validated_plan().is_err());
        probes.inside.thickness_um -= 1;
        probes.control = probes.a;
        assert!(probes.validated_plan().is_err());
        probes.control = p(11999, 4900);
        assert!(probes.validated_plan().is_err());
        assert!(
            serde_json::from_str::<Point>(
                r#"{"width_um":12345,"thickness_um":4990,"maxStressMPa":99}"#
            )
            .is_err()
        );
    }
}
