//! Independent 3-D mechanical check of the critical thin/soft corner.
//! This is a *loaded face*, not a point load or a 3-D thermal solve.
use super::{
    ResultOf,
    coupled::{Grade, Section},
    coupled_model::read_grid,
    shard,
};
use kyuubiki_headless_sdk::{SolverRpcClient, SolverRpcLimits};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs::File,
    io::Write,
    net::SocketAddr,
    path::Path,
    time::{Duration, Instant},
};

#[path = "virtual_work.rs"]
mod virtual_work;

const L: f64 = 0.2;
const FORCE: f64 = 3.3;
const TETS: [[usize; 4]; 6] = [
    [0, 4, 6, 7],
    [0, 6, 2, 7],
    [0, 2, 3, 7],
    [0, 3, 1, 7],
    [0, 1, 5, 7],
    [0, 5, 4, 7],
];

#[derive(Clone, Copy)]
struct Geometry {
    nominal: Section,
    offsets_um: [i32; 3],
}
impl Geometry {
    fn dimensions(self) -> [f64; 3] {
        let s = self.nominal;
        let values = [s.root_um, s.tip_um, s.h_um];
        std::array::from_fn(|i| f64::from(values[i] as i32 + self.offsets_um[i]) * 1e-6)
    }
}

fn deviations(sweep: bool) -> impl Iterator<Item = [i32; 3]> {
    (0..if sweep { 9 } else { 1 }).map(|mask| {
        if mask == 8 {
            [0; 3]
        } else {
            std::array::from_fn(|i| if mask & (1 << i) == 0 { -25 } else { 25 })
        }
    })
}

fn modulus(s: Section) -> f64 {
    match s.grade {
        Grade::A => 69e9 * 0.97,
        Grade::B => 200e9 * 0.95,
    }
}

fn toward(a: f64) -> f64 {
    a * (0.25 + 0.75 * a)
}

fn axial(i: usize, n: usize, graded: bool) -> f64 {
    let fraction = i as f64 / n as f64;
    if !graded {
        return L * fraction;
    }
    let quarter = fraction * 4.;
    let x = quarter.fract();

    let local = if (quarter.floor() as usize).is_multiple_of(2) {
        toward(x)
    } else {
        1. - toward(1. - x)
    };
    L * (quarter.floor() + local) / 4.
}

fn mesh(
    geometry: Geometry,
    n: usize,
    (width_factor, k): (usize, usize),
    nu: f64,
    quarter: bool,
    graded: bool,
    shoulder: bool,
) -> Value {
    let s = geometry.nominal;
    let [root, tip, h] = geometry.dimensions();
    let wing = if s.root_um == s.tip_um {
        0
    } else {
        width_factor
    };
    let inner = 2 * width_factor;
    let widths = inner + 2 * wing;
    let mut indices = BTreeMap::new();
    let mut nodes = vec![];
    let mut elements = vec![];
    for i in 0..n {
        let outer = if i < n / 2 { 0 } else { wing };
        let (left, right) = if quarter {
            (0, widths - 2 * outer)
        } else {
            (outer, widths - outer)
        };
        for j in left..right {
            for z in 0..k {
                let ids: [usize; 8] = std::array::from_fn(|v| {
                    let ijk = (i + v / 4, j + (v / 2) % 2, z + v % 2);
                    *indices.entry(ijk).or_insert_with(|| {
                        let (a, b, c) = ijk;
                        let x = axial(a, n, graded);
                        let y = if quarter {
                            if shoulder && wing > 0 {
                                // Bias both blocks towards the shared shoulder without moving the interface.
                                if b <= inner {
                                    tip * 0.5 * (1. - toward((inner - b) as f64 / inner as f64))
                                } else {
                                    (tip + (root - tip)
                                        * toward((b - inner) as f64 / (2 * wing) as f64))
                                        / 2.
                                }
                            } else if b <= inner {
                                tip * 0.5 * b as f64 / inner as f64
                            } else {
                                (tip + (root - tip) * (b - inner) as f64 / (2 * wing) as f64) / 2.
                            }
                        } else if b < wing {
                            (-root + (root - tip) * b as f64 / wing as f64) / 2.
                        } else if b > wing + inner {
                            (root - (root - tip) * (widths - b) as f64 / wing as f64) / 2.
                        } else {
                            tip * ((b - wing) as f64 / inner as f64 - 0.5)
                        };
                        let z = if quarter {
                            h * 0.5 * c as f64 / k as f64
                        } else {
                            h * (c as f64 / k as f64 - 0.5)
                        };
                        let index = nodes.len();
                        nodes.push(json!({"id":format!("n{index}"),"x":x,"y":y,"z":z,
                            "fix_x":false,"fix_y":false,"fix_z":false,
                            "load_x":0,"load_y":0,"load_z":0}));
                        index
                    })
                });
                for t in TETS {
                    let [a, b, c, d] = t.map(|v| ids[v]);
                    elements.push(json!({"id":format!("e{}",elements.len()),
                        "node_a":a,"node_b":b,"node_c":c,"node_d":d,
                        "youngs_modulus":modulus(s),"poisson_ratio":nu}));
                }
            }
        }
    }
    let mut supports = vec![json!({"side":"x_min","fix":[true,true,true]})];
    // Symmetry across y=0, antisymmetry across z=0 for transverse bending.
    if quarter {
        supports.push(json!({"side":"y_min","fix":[false,true,false]}));
        supports.push(json!({"side":"z_min","fix":[true,true,false]}));
    }
    let force = if quarter { FORCE / 4. } else { FORCE };
    json!({"nodes":nodes,"elements":elements,"element_order":"P2","supports":supports,
        "faces":[{"side":"x_max","total_force_n":[0.,0.,-force]}]})
}

fn readout(
    geometry: Geometry,
    seed: &Value,
    reply: &Value,
    build: &Value,
    nu: f64,
    quarter: bool,
) -> ResultOf<Value> {
    let imposed = if quarter { FORCE / 4. } else { FORCE };
    let cells = reply["elements"]
        .as_array()
        .ok_or("P2 connectivity missing")?;
    let nodes = reply["nodes"].as_array().ok_or("P2 solution missing")?;
    if reply["element_order"] != "P2"
        || reply["_solver_provenance"]["agent_build"] != *build
        || cells.len() != seed["elements"].as_array().unwrap().len()
        || nodes.len() <= seed["nodes"].as_array().unwrap().len()
    {
        return Err("P2 model, element count or solver build changed".into());
    }
    let mut net = [0.; 3];
    let mut moment = [0.; 3];
    let (mut f, mut work, mut center, mut end_peak) = (0., 0., None, 0.0_f64);
    let mut samples = Vec::with_capacity(nodes.len());
    for node in nodes {
        let vector = |key: &str| serde_json::from_value::<[f64; 3]>(node[key].clone());
        let p = vector("position")?;
        let d = vector("displacement")?;
        let t = vector("load")?;
        let r = vector("reaction")?;
        let tip = (p[0] - L).abs() < 1e-12;
        let fixed = [
            p[0] == 0. || (quarter && p[2] == 0.),
            p[0] == 0. || (quarter && (p[2] == 0. || p[1] == 0.)),
            p[0] == 0.,
        ];
        if (!tip && t != [0.; 3])
            || t[0] != 0.
            || t[1] != 0.
            || t[2] > 0.
            || (0..3).any(|a| if fixed[a] { d[a] != 0. } else { r[a] != 0. })
        {
            return Err("unexpected traction, support, or constraint".into());
        }
        if tip {
            end_peak = end_peak.max(-d[2]);
            if p[1].abs() < 1e-12 && p[2].abs() < 1e-12 && center.replace(-d[2]).is_some() {
                return Err("duplicate end center".into());
            }
        }
        samples.push(virtual_work::Sample {
            p,
            d,
            external: std::array::from_fn(|axis| t[axis] + r[axis]),
        });
        f -= t[2];
        work += t[2] * d[2];
        for a in 0..3 {
            let (b, c) = ((a + 1) % 3, (a + 2) % 3);
            net[a] += t[a] + r[a];
            moment[a] += p[b] * (t[c] + r[c]) - p[c] * (t[b] + r[b]);
        }
    }
    let energy = reply["total_strain_energy"]
        .as_f64()
        .ok_or("missing energy")?;
    let error = (2. * energy - work).abs() / work;
    let center = center.ok_or("end center missing")?;
    if (f - imposed).abs() > 1e-10
        || !error.is_finite()
        || error > 1e-6
        || work <= 0.
        || center <= 0.
        || net.iter().any(|v| v.abs() > imposed * 1e-6)
        || moment.iter().any(|v| v.abs() > imposed * L * 1e-6)
    {
        return Err(format!("P2 equilibrium or energy: {f} {net:?} {moment:?} {error}").into());
    }
    let s = geometry.nominal;
    let [a, b, h] = geometry.dimensions();
    let beam = FORCE * L.powi(3) * (7. / a + 1. / b) / (2. * modulus(s) * h.powi(3));
    let mut row = virtual_work::project(geometry, nu, quarter, seed, cells, &samples)?;
    row.as_object_mut().unwrap().append(
        json!({"section":s,"offsets_um":geometry.offsets_um,"nodes":nodes.len(),"tet10":cells.len(),"tip_force_n":f,
        "net_force_n":net,"net_moment_nm":moment,"energy_j":energy,"work_error":error,
        "tip_center_um":center*1e6,"tip_mean_um":work/f*1e6,"tip_peak_z_um":end_peak*1e6,
        "beam_um":beam*1e6,"difference_um":(work/f-beam)*1e6,
        "input_sha256":format!("{:x}",Sha256::digest(serde_json::to_vec(seed)?))})
        .as_object_mut()
        .unwrap(),
    );
    Ok(row)
}

// Preserve N x K as shorthand for a linked width/depth refinement.
// N x W x D allows a one-direction-at-a-time sensitivity study.
fn subdivisions(value: &str) -> ResultOf<(usize, usize, usize)> {
    let (n, tail) = value.split_once('x').ok_or("expected NxK or NxWxD")?;
    let (w, d) = tail.split_once('x').unwrap_or((tail, tail));
    let (n, w, d) = (
        n.parse::<usize>()?,
        w.parse::<usize>()?,
        d.parse::<usize>()?,
    );
    if !matches!(n, 8 | 16 | 32 | 64 | 80 | 96 | 128)
        || !(1..=4).contains(&w)
        || !(1..=4).contains(&d)
        || n * w * d > 1024
    {
        return Err("solid mesh outside the study budget".into());
    }
    Ok((n, w, d))
}

pub(super) fn run(
    input: &Path,
    resolution: &str,
    nu: f64,
    addr: SocketAddr,
    agent: &str,
    out: &Path,
) -> ResultOf<()> {
    let grid = read_grid(input)?;
    let sweep = resolution.ends_with(":corners");
    let resolution = resolution.strip_suffix(":corners").unwrap_or(resolution);
    if sweep && (grid.designs.len() > 12 || grid.designs.iter().any(|s| s.root_um == s.tip_um)) {
        return Err("corner sweep requires at most 12 stepped sections".into());
    }
    let shoulder = resolution.ends_with('s');
    let resolution = resolution.strip_suffix('s').unwrap_or(resolution);
    let graded = resolution.ends_with('g');
    let name = resolution.strip_suffix('g').unwrap_or(resolution);
    let quarter = name.ends_with('q');
    let (n, w, k) = subdivisions(name.strip_suffix('q').unwrap_or(name))?;
    if !addr.ip().is_loopback()
        || addr.port() == 0
        || out.try_exists()?
        || grid.designs.len() > 24
        || (shoulder && !(quarter && graded))
        || !(0.0..=0.4).contains(&nu)
    {
        return Err(
            "expected 1..24 designs, new file, bounded mesh and Poisson ratio, loopback endpoint"
                .into(),
        );
    }
    let client =
        SolverRpcClient::new(addr.ip().to_string(), addr.port()).with_limits(SolverRpcLimits {
            io_timeout: Duration::from_secs(240),
            call_timeout: Duration::from_secs(300),
            ..Default::default()
        })?;
    let build = shard::identity(&client, agent)?;
    let start = Instant::now();
    let mut rows = vec![];
    for nominal in grid.designs {
        for offsets_um in deviations(sweep) {
            let geometry = Geometry {
                nominal,
                offsets_um,
            };
            let seed = mesh(geometry, n, (w, k), nu, quarter, graded, shoulder);
            let mut payload = seed.clone();
            payload["_required_solver_build"] = build.clone();
            let response = client.solve_solid_tetra_p2(payload)?;
            let row = readout(geometry, &seed, &response.result, &build, nu, quarter)?;
            println!("{row}");
            rows.push(row);
        }
    }
    if shard::identity(&client, agent)? != build {
        return Err("changed Agent".into());
    }
    let mut f = File::create_new(out)?;
    f.write_all(&serde_json::to_vec(&json!({"schema_version":"kyuubiki.two-zone-tet10/v1",
        "solver_build":build,"geometry_sweep":sweep,"agent":agent,"poisson":nu,"nx":n,"width_factor":w,"depth_divisions":k,
        "mechanical_only":true,"shoulder":shoulder,"thermal_readout":"linear-through-depth-reciprocity-v1","graded":graded,"quarter":quarter,"seconds":start.elapsed().as_secs_f64(),"rows":rows}))?)?;
    f.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transverse_directions_are_independent_and_share_one_element_budget() {
        assert_eq!(
            subdivisions("64x2").unwrap(),
            subdivisions("64x2x2").unwrap()
        );
        for invalid in ["12x2x2", "32x1x0", "32x5x1", "32x2x3x4", "128x3x3", "64x2x"] {
            assert!(subdivisions(invalid).is_err());
        }
        let g = Geometry {
            nominal: Section {
                grade: Grade::A,
                root_um: 17500,
                tip_um: 7000,
                h_um: 5000,
            },
            offsets_um: [-25; 3],
        };
        let mut hashes = BTreeMap::new();
        for spec in ["8x2x3", "8x3x2", "8x3x3"] {
            let (n, w, k) = subdivisions(spec).unwrap();
            let m = mesh(g, n, (w, k), 0.27, true, true, true);
            let points = m["nodes"].as_array().unwrap();
            assert_eq!(m["elements"].as_array().unwrap().len(), 18 * n * w * k);
            assert_eq!(
                points
                    .iter()
                    .filter(|p| p["x"] == 0.0 && p["z"] == 0.0)
                    .count(),
                4 * w + 1
            );
            assert_eq!(
                points
                    .iter()
                    .filter(|p| p["x"] == L && p["y"] == 0.0)
                    .count(),
                k + 1
            );
            let sha = Sha256::digest(serde_json::to_vec(&m).unwrap());
            assert!(hashes.insert(sha, spec).is_none());
        }
    }

    #[test]
    fn tolerances_do_not_relabel_the_nominal_section_or_move_the_interface() {
        let s = Section {
            grade: Grade::A,
            root_um: 17_500,
            tip_um: 7_000,
            h_um: 5_000,
        };
        assert_eq!(deviations(false).collect::<Vec<_>>(), vec![[-25; 3]]);
        let geometries = deviations(true).collect::<std::collections::BTreeSet<_>>();
        assert_eq!(geometries.len(), 9);
        assert!(geometries.contains(&[0; 3]));
        for offsets_um in geometries {
            let g = Geometry {
                nominal: s,
                offsets_um,
            };
            let [a, b, h] = g.dimensions();
            for (d, v) in [a, b, h]
                .into_iter()
                .zip([17500, 7000, 5000].into_iter().zip(offsets_um))
            {
                assert!((d * 1e6 - f64::from(v.0 + v.1)).abs() < 1e-9);
            }
            let seed = mesh(g, 8, (2, 2), 0.27, true, true, true);
            let points = seed["nodes"].as_array().unwrap();
            assert!(
                points
                    .iter()
                    .any(|p| p["x"] == 0.1 && p["y"] == b * 0.5 && p["z"] == h * 0.5)
            );
            assert!(points.iter().all(|p|p["x"].as_f64().unwrap()<=0.1 || p["y"].as_f64().unwrap()<=b*0.5));
            assert_eq!(seed["faces"][0]["total_force_n"][2], -FORCE * 0.25);
        }
    }
}
