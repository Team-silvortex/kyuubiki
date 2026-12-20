//! Independent check of the example's fixed uncertainty box. No API key needed.
//! The analytical grid uses integer arithmetic; the 16 corner checks use real Agent solves.
use super::{Parameters, ResultOf, cantilever, provider};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashSet, fs, io::Read, net::SocketAddr, path::Path};

const TOL: u32 = 25; // micrometres per dimension
const WIDTH: (u32, u32) = (12000, 24000);
const HEIGHT: (u32, u32) = (3000, 5000);

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Design {
    material: char,
    width_um: u32,
    thickness_um: u32,
}

impl Design {
    pub(super) fn new(mat: &str, width_um: u32, thickness_um: u32) -> ResultOf<Self> {
        let material = match mat {
            "A" => 'A',
            "B" => 'B',
            _ => return Err("expected material A or B".into()),
        };
        if !(WIDTH.0..=WIDTH.1).contains(&width_um)
            || !(HEIGHT.0..=HEIGHT.1).contains(&thickness_um)
        {
            return Err("outside the nominal 12000..24000 x 3000..5000 um grid".into());
        }
        Ok(Self {
            material,
            width_um,
            thickness_um,
        })
    }

    fn density(self) -> u64 {
        if self.material == 'A' { 2700 } else { 7800 }
    }

    fn modulus_mpa(self) -> [u32; 2] {
        if self.material == 'A' {
            [66930, 71070]
        } else {
            [190000, 210000]
        }
    }

    fn mass_score(self, plus_um: u32) -> u64 {
        u64::from(self.width_um + plus_um) * u64::from(self.thickness_um + plus_um) * self.density()
    }

    // 3.3 N, L=200 mm, limits u<=1 mm and stress<=15 MPa. Compare without floating-point rounding.
    fn passes(self) -> bool {
        let b = u128::from(self.width_um - TOL);
        let h = u128::from(self.thickness_um - TOL);
        15 * b * h.pow(2) >= 3960 * 10_u128.pow(9)
            && u128::from(self.modulus_mpa()[0]) * b * h.pow(3) >= 105600000 * 10_u128.pow(12)
    }

    fn summary(self) -> Value {
        json!({"design":self,"mass_g":self.mass_score(0) as f64 / 5e9,
            "max_mass_g":self.mass_score(TOL) as f64 / 5e9, "analytical_feasible":self.passes()})
    }

    // Each six-job SDK run pairs both thickness bounds at fixed width, modulus and load scale.
    fn study(self, group: usize) -> Parameters {
        let mm = |v| f64::from(v) / 1000.;
        Parameters {
            span_mm: 200.,
            width_mm: mm(if group & 4 == 0 {
                self.width_um - TOL
            } else {
                self.width_um + TOL
            }),
            thickness_mm: [self.thickness_um - TOL, self.thickness_um + TOL].map(mm),
            youngs_gpa: [mm(self.modulus_mpa()[(group >> 1) & 1]); 2],
            loads_n: if group & 1 == 0 {
                [0.9, 1.8, 2.7]
            } else {
                [1.1, 2.2, 3.3]
            },
        }
    }
}

fn search(mat: char, guard: u32, step: u32) -> Value {
    let mut feasible = 0_u64;
    let mut total = 0_u64;
    let mut frontier = Vec::new();
    // Feasibility improves and both mass objectives increase with width. One boundary per row suffices.
    for h in (HEIGHT.0 + guard..=HEIGHT.1 - guard).step_by(step as usize) {
        let design = |i| Design {
            material: mat,
            width_um: WIDTH.0 + guard + i * step,
            thickness_um: h,
        };
        let n = (WIDTH.1 - WIDTH.0 - 2 * guard) / step + 1;
        total += u64::from(n);
        let (mut lo, mut hi) = (0, n);
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            if design(mid).passes() {
                hi = mid
            } else {
                lo = mid + 1
            }
        }
        if lo < n {
            feasible += u64::from(n - lo);
            frontier.push(design(lo));
        }
    }
    let best = |tol| {
        let score = frontier.iter().map(|d| d.mass_score(tol)).min();
        frontier
            .iter()
            .filter(|d| Some(d.mass_score(tol)) == score)
            .map(|d| d.summary())
            .collect::<Vec<_>>()
    };
    json!({"material":mat,"guard_um":guard,"step_um":step,"designs":total,"feasible":feasible,
        "by_upper_mass":best(TOL),"by_nominal_mass":best(0)})
}

pub(super) fn grid() -> Value {
    let materials = ['A', 'B'];
    json!({"method":"analytical_integer_tip_beam_not_fem","span_mm":200,"tolerance_um":TOL,
        "max_load_n":3.3,"limits":{"tip_mm":1,"stress_mpa":15},
        "nominal_domain":materials.map(|m|search(m,0,1)),
        "realized_domain":materials.map(|m|search(m,TOL,1)),
        "nominal_100um":materials.map(|m|search(m,0,100))})
}

pub(super) fn run(d: Design, addr: SocketAddr, agent: &str, out: &Path) -> ResultOf<()> {
    for i in 0..8 {
        d.study(i).validate()?;
    }
    if cantilever::local_agent(addr)? != agent {
        return Err("unexpected Agent".into());
    }
    fs::create_dir(out)?;
    provider::retain(out, "design.json", &json!(d))?;
    for i in 0..8 {
        cantilever::run_with_parameters(
            addr,
            agent,
            &out.join(format!("group-{i}")),
            d.study(i),
            || false,
            |_| {},
        )?;
    }
    let summary = audit(out)?;
    provider::retain(out, "corners.json", &summary)?;
    println!("{summary}");
    Ok(())
}

pub(super) fn audit(out: &Path) -> ResultOf<Value> {
    let d: Design = serde_json::from_reader(fs::File::open(out.join("design.json"))?.take(1024))?;
    Design::new(&d.material.to_string(), d.width_um, d.thickness_um)?;
    let mut jobs = HashSet::new();
    let mut peaks = [[0.0_f64; 2]; 3];
    let mut adverse = peaks;
    let mut owner = None;
    for i in 0..8 {
        let run = cantilever::verified_run(&out.join(format!("group-{i}")))?;
        if run.parameters != d.study(i) || run.rows.len() != 6 {
            return Err("inconsistent corner group".into());
        }
        for (j, row) in run.rows.iter().enumerate() {
            let id = row["job_id"].as_str().ok_or("job ID missing")?;
            let agent = row["agent_id"].as_str().ok_or("agent ID missing")?;
            let check = &row["check"];
            if !jobs.insert(id.to_owned())
                || check["passed"] != true
                || owner.get_or_insert_with(|| agent.to_owned()) != agent
            {
                return Err("inconsistent or unverified corner receipt".into());
            }
            let u = check["tip_uy_m"].as_f64().ok_or("missing tip")?.abs() * 1000.;
            let s = check["mechanics"]["max_stress"]["value"]
                .as_f64()
                .ok_or("missing stress")?
                / 1e6;
            let k = j % 3;
            if row["thickness_mm"].as_f64() != Some(run.parameters.thickness_mm[j / 3])
                || row["downward_force_n"].as_f64() != Some(run.parameters.loads_n[k])
            {
                return Err("unexpected case order".into());
            }
            peaks[k] = [peaks[k][0].max(u), peaks[k][1].max(s)];
            if i == 1 && j < 3 {
                adverse[k] = [u, s];
            }
        }
    }
    for (peak, bound) in peaks.iter().flatten().zip(adverse.iter().flatten()) {
        if (peak - bound).abs() > 1e-10 * peak {
            return Err("unexpected governing corner".into());
        }
    }
    let feasible = peaks.iter().all(|[u, s]| *u <= 1. && *s <= 15.);
    if feasible != d.passes() {
        return Err("FEM and integer feasibility disagree".into());
    }
    Ok(
        json!({"candidate":d.summary(),"agent":owner,"jobs":jobs.len(),"feasible":feasible,
        "tip_mm_stress_mpa_by_load":peaks,"adverse":adverse,"nominal_loads_n":[1,2,3]}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_grid_and_adjacent_infeasible_width() {
        for (m, b, h, guard) in [
            ('A', 12839, 5000, 0),
            ('A', 13034, 4975, 25),
            ('B', 12002, 4720, 0),
            ('B', 12025, 4716, 25),
        ] {
            let report = search(m, guard, 1);
            let d = Design::new(&m.to_string(), b, h).unwrap();
            assert_eq!(report["by_upper_mass"], json!([d.summary()]));
            assert_eq!(report["by_nominal_mass"], json!([d.summary()]));
            assert!(d.passes());
            if b > WIDTH.0 + guard {
                assert!(
                    !Design {
                        width_um: b - 1,
                        ..d
                    }
                    .passes()
                );
            }
            assert!(
                !Design {
                    thickness_um: h - 1,
                    ..d
                }
                .passes()
            );
        }
    }

    #[test]
    fn coarse_boundary_agrees_with_naive_enumeration() {
        for material in ['A', 'B'] {
            let mut points = Vec::new();
            for b in (12000..=24000).step_by(100) {
                for h in (3000..=5000).step_by(100) {
                    let d = Design {
                        material,
                        width_um: b,
                        thickness_um: h,
                    };
                    let width = f64::from(b) / 1000. - 0.025;
                    let height = f64::from(h) / 1000. - 0.025;
                    let e = if material == 'A' { 66930. } else { 190000. };
                    if 6. * 3.3 * 200. / (width * height.powi(2)) <= 15.
                        && 4. * 3.3 * 200_f64.powi(3) / (e * width * height.powi(3)) <= 1.
                    {
                        points.push(d);
                    }
                }
            }
            let report = search(material, 0, 100);
            assert_eq!(report["feasible"], points.len());
            let rank = points
                .iter()
                .min_by_key(|d| (d.width_um + 25) * (d.thickness_um + 25))
                .unwrap();
            assert_eq!(report["by_upper_mass"][0], rank.summary());
        }
    }

    #[test]
    fn groups_cover_independent_signs() {
        let d = Design::new("A", 12839, 5000).unwrap();
        let mut keys = HashSet::new();
        for i in 0..8 {
            let study = d.study(i);
            study.validate().unwrap();
            for h in study.thickness_mm {
                keys.insert((
                    study.width_mm < 12.839,
                    h < 5.,
                    study.youngs_gpa[0] < 69.,
                    study.loads_n[2] < 3.,
                ));
            }
        }
        assert_eq!(keys.len(), 16);
        assert!(Design::new("A", 11999, 5000).is_err());
        assert!(Design::new("a", 12500, 5001).is_err());
    }
}
