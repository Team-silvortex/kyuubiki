use super::*;
use kyuubiki_solver::solid_tetra_p2::{Boundary, solve};
use serde_json::json;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Support {
    side: Selector,
    fix: [bool; 3],
}

pub(crate) fn execute(payload: &Value) -> Result<Value, String> {
    if payload["element_order"] != "P2" {
        return Err("solve.solid_tetra_p2 requires element_order P2".into());
    }
    let mesh = SolveSolidTetra3dRequest {
        nodes: Vec::deserialize(&payload["nodes"]).map_err(|e| e.to_string())?,
        elements: Vec::deserialize(&payload["elements"]).map_err(|e| e.to_string())?,
    };
    let faces = Vec::<FaceLoad>::deserialize(&payload["faces"]).map_err(|e| e.to_string())?;
    let supports = Vec::<Support>::deserialize(&payload["supports"]).map_err(|e| e.to_string())?;
    if !(1..=6).contains(&faces.len()) || supports.len() > 6 || mesh.nodes.len() < 4 {
        return Err(
            "expected a solid seed, one to six loaded faces and at most six supported faces".into(),
        );
    }
    let coords: Vec<_> = mesh.nodes.iter().map(|n| [n.x, n.y, n.z]).collect();
    if !coords.iter().flatten().all(|x| x.is_finite())
        || mesh
            .nodes
            .iter()
            .any(|n| [n.load_x, n.load_y, n.load_z] != [0.; 3])
    {
        return Err("P2 face loads require a finite unloaded seed".into());
    }
    let bounds = std::array::from_fn(|a| {
        coords
            .iter()
            .fold([f64::INFINITY, f64::NEG_INFINITY], |[lo, hi], p| {
                [lo.min(p[a]), hi.max(p[a])]
            })
    });
    let mut boundary = BTreeMap::new();
    let empty = |vertices| Boundary {
        vertices,
        pressure_pa: 0.,
        traction_pa: [0.; 3],
        fix: [false; 3],
    };
    let mut seen = BTreeSet::new();
    for f in faces {
        let side = match &f {
            FaceLoad::Resultant { side, .. } | FaceLoad::Pressure { side, .. } => side.resolve()?,
        };
        let facets = selected_facets(&side, &mesh, &coords, &bounds, &mut seen)?;
        let (pressure, traction) = match f {
            FaceLoad::Pressure { pressure_pa, .. } => (pressure_pa, [0.; 3]),
            FaceLoad::Resultant { total_force_n, .. } => {
                let area = facets
                    .iter()
                    .try_fold(0., |s, (_, twice)| checked_add(s, 0.5 * twice))?;
                let t = total_force_n.map(|v| v / area);
                if t.into_iter()
                    .zip(total_force_n)
                    .any(|(t, f)| !t.is_finite() || (f != 0. && t == 0.))
                {
                    return Err("unrepresentable P2 surface traction".into());
                }
                (0., t)
            }
        };
        for (ids, _) in facets {
            boundary.insert(
                ids,
                Boundary {
                    pressure_pa: pressure,
                    traction_pa: traction,
                    ..empty(ids)
                },
            );
        }
    }
    seen.clear();
    for support in supports {
        for (ids, _) in
            selected_facets(&support.side.resolve()?, &mesh, &coords, &bounds, &mut seen)?
        {
            boundary.entry(ids).or_insert_with(|| empty(ids)).fix = support.fix;
        }
    }
    let result = solve(mesh, &boundary.into_values().collect::<Vec<_>>())?;
    let mut peak = 0.0_f64;
    let mut nodes = Vec::with_capacity(result.nodes.len());
    for n in result.nodes {
        let [x, y, z] = n.displacement;
        let magnitude = x.hypot(y).hypot(z);
        if !magnitude.is_finite() {
            return Err("unrepresentable P2 displacement magnitude".into());
        }
        peak = peak.max(magnitude);
        nodes.push(json!({"position":n.position,"displacement":n.displacement,"reaction":n.reaction,"load":n.load}));
    }
    Ok(
        json!({"element_order":"P2","max_displacement":peak,"total_strain_energy":result.total_strain_energy,
        "nodes":nodes,"elements":result.cells}),
    )
}
