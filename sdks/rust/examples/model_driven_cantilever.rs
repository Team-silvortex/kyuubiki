//! Opt-in model-directed cantilever challenges. Only planning and review use the API.
//! The Agent runs separately; no provider credentials or model text enter its jobs.
use kyuubiki_headless_sdk::cantilever::{self, Parameters, ResultOf};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::json;
use std::{env, fs, io::Read, path::Path};

#[path = "model_driven_cantilever/audit.rs"]
mod audit;
#[path = "model_driven_cantilever/boundaries.rs"]
mod boundaries;
#[path = "model_driven_cantilever/challenge.rs"]
mod challenge;
#[path = "model_driven_cantilever/coupled.rs"]
mod coupled;
#[path = "model_driven_cantilever/coupled_model.rs"]
mod coupled_model;
#[cfg(test)]
#[path = "model_driven_cantilever/coupled_tests.rs"]
mod coupled_tests;
#[path = "model_driven_cantilever/envelope.rs"]
mod envelope;
#[path = "model_driven_cantilever/full.rs"]
mod full;
#[allow(dead_code)]
#[path = "model_driven_thermal_research/policy.rs"]
mod policy;
#[path = "model_driven_thermal_research/provider.rs"]
mod provider;
#[path = "model_driven_cantilever/robust.rs"]
mod robust;
#[path = "model_driven_cantilever/shard.rs"]
mod shard;
#[path = "model_driven_cantilever/solid.rs"]
mod solid;

const BRIEF: &str = "Design two extra numerical regression tests for an Euler-Bernoulli cantilever. \
E=69 GPa, width=20 mm, two thicknesses 3 and 4 mm, downward tip load. \
We already test both beams at 200 mm span with the critical force for 1 mm displacement \
and forces +/-1 ppm from that value. Target numerical tolerances are 1e-12 m absolute \
plus 1e-9 relative. Choose two complementary challenges: vary span (160, 225, 240 or 250 mm), \
choose target thickness (3 or 4 mm), and choose a relative force offset from critical \
in parts per billion (1, 10 or 100 ppb). The other beam runs at those same three loads. \
Maximize the chance of finding unreliable limit decisions. Return ONLY a JSON object with \
exactly two distinct entries, no markdown, no prose. Shape: \
{\"probes\":[{\"span_mm\":160,\"target_mm\":3,\"offset_ppb\":1},\
{\"span_mm\":250,\"target_mm\":4,\"offset_ppb\":10}]}.";

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Probe {
    span_mm: u16,
    target_mm: u8,
    offset_ppb: u32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    probes: [Probe; 2],
}

impl Plan {
    fn validate(&self) -> ResultOf<()> {
        if self.probes[0] == self.probes[1]
            || self.probes.iter().any(|p| {
                !matches!(p.span_mm, 160 | 225 | 240 | 250)
                    || !matches!(p.target_mm, 3 | 4)
                    || !matches!(p.offset_ppb, 1 | 10 | 100)
            })
        {
            return Err("expected two distinct probes on the approved grid".into());
        }
        Ok(())
    }

    fn load(path: &Path) -> ResultOf<Self> {
        let f = fs::File::open(path)?;
        let meta = f.metadata()?;
        if !meta.is_file() || meta.len() > 4096 {
            return Err("expected a small plan file".into());
        }
        let plan: Self = serde_json::from_reader(f.take(4097))?;
        plan.validate()?;
        Ok(plan)
    }

    fn studies(&self) -> [(&'static str, Parameters); 7] {
        let control = |target_mm| Probe {
            span_mm: 200,
            target_mm,
            offset_ppb: 1000,
        };
        [
            ("baseline", Parameters::default()),
            ("thin-at-limit", control(3).study(true)),
            ("thick-at-limit", control(4).study(true)),
            ("thin-bracket", control(3).study(false)),
            ("thick-bracket", control(4).study(false)),
            ("probe-1", self.probes[0].study(false)),
            ("probe-2", self.probes[1].study(false)),
        ]
    }
}

impl Probe {
    fn study(self, end_at_limit: bool) -> Parameters {
        // Use N and mm, independent of the SDK's SI assembly. F = 3EI * 1 mm / L^3.
        let span_mm = f64::from(self.span_mm);
        let critical = 69_000. * 20. * f64::from(self.target_mm).powi(3) / (4. * span_mm.powi(3));
        let offset = f64::from(self.offset_ppb) * 1e-9;
        let factors = if end_at_limit {
            [0.25, 0.5, 1.]
        } else {
            [1. - offset, 1., 1. + offset]
        };
        Parameters {
            span_mm,
            loads_n: factors.map(|s| s * critical),
            ..Parameters::default()
        }
    }
}

fn ask<T: DeserializeOwned>(out: &Path, model: &str, prompt: &str) -> ResultOf<T> {
    let key = env::var_os("KYUUBIKI_MODEL_API_KEY_FILE").ok_or("supply an external key file")?;
    fs::create_dir(out)?;
    let mut api = provider::Provider::new(out, Path::new(&key))?;
    let output = api.request(model, &[json!({"role":"user","content":prompt})], json!([]))?;
    let answer = policy::output_text(&output)?;
    serde_json::from_str(&answer).map_err(|_| "expected a strict JSON reply, not retrying".into())
}

fn main() -> ResultOf<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    match args.as_slice() {
        [mode, report, out] if mode == "coupled-challenge" =>
            challenge::propose(Path::new(report),Path::new(out))?,
        [mode,input,n,challenge,out] if matches!(mode.as_str(),"challenge-workflow"|"combined-workflow") =>
            coupled_model::compile(Path::new(input),n.parse()?,Path::new(out),false,
                Some((challenge::Challenge::read(Path::new(challenge))?,mode=="combined-workflow")))?,
        [mode,grid,mesh,nu,addr,agent,out] if mode=="coupled-solid" =>
            solid::run(Path::new(grid),mesh,nu.parse()?,addr.parse()?,agent,Path::new(out))?,
        [mode,addr,agent,out] if mode=="coupled-boundaries" =>
            boundaries::run(addr.parse()?,agent,Path::new(out))?,
        [mode, part, n, lanes, addr, agent, out] if matches!(mode.as_str(),"coupled-shard"|"coupled-all") =>
            shard::run(part,n.parse()?,lanes.parse()?,addr.parse()?,agent,Path::new(out),mode=="coupled-all")?,
        [mode, out] if mode == "coupled-plan" => coupled::propose(Path::new(out))?,
        [mode, input, n, out] if matches!(mode.as_str(),"coupled-workflow"|"coupled-modal") =>
            coupled_model::compile(Path::new(input), n.parse()?, Path::new(out), mode=="coupled-modal",None)?,
        [mode, out] if mode == "robust-plan" => robust::propose(Path::new(out))?,
        [mode, out] if mode == "hub-sample-turn" => robust::hub::run(Path::new(out))?,
        [mode, probes, out] if mode=="robust-workflow" => robust::workflow(Path::new(probes),Path::new(out))?,
        [mode] if mode == "robust-grid" => println!("{}", envelope::grid()),
        [mode, mat, b, h, endpoint, agent, out] if mode == "robust-corners" => {
            let design = envelope::Design::new(mat, b.parse()?, h.parse()?)?;
            envelope::run(design, endpoint.parse()?, agent, Path::new(out))?;
        }
        [mode, dir] if mode == "robust-audit" => println!("{}", envelope::audit(Path::new(dir))?),
        [mode, out] if mode == "plan" => {
            let out = Path::new(out);
            let plan: Plan = ask(out, "gpt-6.1-sol", BRIEF)?;
            plan.validate()?;
            provider::retain(out, "plan.json", &json!(plan))?;
            println!("{}", json!(plan));
        }
        [mode, input, endpoint, agent, out] if mode == "run" => {
            let plan = Plan::load(Path::new(input))?;
            let addr = endpoint.parse()?;
            if cantilever::local_agent(addr)? != *agent {
                return Err("unexpected Agent".into());
            }
            let out = Path::new(out);
            fs::create_dir(out)?;
            provider::retain(out, "plan.json", &json!(plan))?;
            for (name, parameters) in plan.studies() {
                println!("Study: {name}");
                cantilever::run_with_parameters(addr, agent, &out.join(name), parameters, || false, |_| {})?;
            }
            audit::verify(out)?;
        }
        [mode, dir] if mode == "audit" => audit::verify(Path::new(dir))?,
        [mode, dir, out] if mode == "review" => audit::review(Path::new(dir),Path::new(out))?,
        _ => return Err("usage: model_driven_cantilever plan NEW_DIR | coupled-plan NEW_DIR | coupled-challenge REPORT NEW_DIR | challenge-workflow|combined-workflow GRID N CHALLENGE NEW_FILE | coupled-solid GRID NXxS NU LOOPBACK:PORT AGENT_ID NEW_FILE | coupled-boundaries LOOPBACK:PORT AGENT_ID NEW_FILE | coupled-shard|coupled-all PART/TOTAL ELEMENTS LANES LOOPBACK:PORT AGENT_ID NEW_FILE | coupled-workflow|coupled-modal DESIGNS_JSON MODAL_ELEMENTS NEW_FILE | robust-plan NEW_DIR | robust-workflow PROBES_JSON NEW_FILE | robust-grid | robust-corners A|B WIDTH_UM THICKNESS_UM LOOPBACK:PORT AGENT_ID NEW_DIR | robust-audit DIR | run PLAN_JSON LOOPBACK:PORT AGENT_ID NEW_DIR | audit RUN_DIR | review RUN_DIR NEW_DIR".into()),
    }
    Ok(())
}
