use crate::operator_sdk_runtime::{WorkflowOperatorEnvelope, run_summary_only};
use kyuubiki_operator_sdk::{JsonOperator, OperatorSdkError};
use kyuubiki_protocol::{
    OperatorDescriptor, OperatorRunContext, OperatorRunResult, SolveSolidTetra3dRequest,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
mod plane;
pub(crate) mod quadratic;
use plane::Selector;

pub(crate) const ID: &str = "bridge.solid_tetra_face_loads";
pub(crate) struct FaceLoadOperator(pub OperatorDescriptor);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Config {
    faces: Vec<FaceLoad>,
}

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
enum FaceLoad {
    Resultant {
        side: Selector,
        total_force_n: [f64; 3],
    },
    Pressure {
        side: Selector,
        pressure_pa: f64,
    },
}

fn checked_add(a: f64, b: f64) -> Result<f64, String> {
    let sum = a + b;
    if !sum.is_finite() || (a != 0.0 && b != 0.0 && (sum == a || sum == b)) {
        return Err("face area or force contribution is not representable".into());
    }
    Ok(sum)
}

fn distribute(mut seed: Value, config: Value) -> Result<Value, String> {
    if !config
        .get("faces")
        .and_then(Value::as_array)
        .is_some_and(|faces| {
            faces.iter().all(|f| {
                f.is_object()
                    && f.get("side")
                        .is_some_and(|v| v.is_string() || v.is_object())
            })
        })
    {
        return Err("expected a faces list of face declaration objects".into());
    }
    let config: Config = serde_json::from_value(config).map_err(|e| e.to_string())?;
    if !(1..=6).contains(&config.faces.len()) {
        return Err("expected one to six face loads".into());
    }
    let mut sides = Vec::new();
    for face in config.faces {
        let selector = match &face {
            FaceLoad::Resultant { side, .. } | FaceLoad::Pressure { side, .. } => side,
        };
        sides.push((selector.resolve()?, face));
    }
    sides.sort_by(|(a, _), (b, _)| a.compare(b));
    if sides
        .windows(2)
        .any(|pair| pair[0].0.compare(&pair[1].0).is_eq())
    {
        return Err("duplicate face selector".into());
    }
    let mesh = SolveSolidTetra3dRequest::deserialize(&seed).map_err(|e| e.to_string())?;
    if mesh.nodes.len() < 4 || mesh.elements.is_empty() {
        return Err("expected a nonempty tetrahedral seed mesh".into());
    }
    let mut bounds = [[f64::INFINITY, f64::NEG_INFINITY]; 3];
    let mut coords = Vec::with_capacity(mesh.nodes.len());
    for n in &mesh.nodes {
        if [n.load_x, n.load_y, n.load_z] != [0.0; 3] {
            return Err(
                "face loads require an unloaded seed; do not feed the assembled model back".into(),
            );
        }
        let point = [n.x, n.y, n.z];
        for (b, x) in bounds.iter_mut().zip(point) {
            b[0] = b[0].min(x);
            b[1] = b[1].max(x);
        }
        coords.push(point);
    }
    if bounds.iter().any(|b| b[0] >= b[1]) {
        return Err("degenerate solid seed bounds".into());
    }
    let mut nodal = vec![[0.0; 3]; coords.len()];
    let mut triangles = BTreeSet::new();
    for (side, load) in sides {
        let outward = side.outward();
        let mut weights = BTreeMap::new();
        let mut total = 0.0;
        for (vertices, twice_area) in
            selected_facets(&side, &mesh, &coords, &bounds, &mut triangles)?
        {
            if matches!(load, FaceLoad::Resultant { .. }) {
                total = checked_add(total, twice_area)?;
            }
            for i in vertices {
                let w = weights.entry(i).or_insert(0.);
                *w = checked_add(*w, twice_area)?;
            }
        }
        for (i, area) in weights {
            // Integral of each linear triangle shape function is one third of its area.
            match &load {
                FaceLoad::Pressure { pressure_pa, .. } => {
                    let magnitude = if pressure_pa.abs() >= area {
                        (pressure_pa / 6.) * area
                    } else {
                        (area / 6.) * pressure_pa
                    };
                    for (out, n) in nodal[i].iter_mut().zip(outward) {
                        let share = -magnitude * n;
                        if *pressure_pa != 0. && n != 0. && share == 0. {
                            return Err("equivalent nodal pressure force underflows".into());
                        }
                        *out = checked_add(*out, share)?;
                    }
                }
                FaceLoad::Resultant {
                    total_force_n: force,
                    ..
                } => {
                    let weight = (area / total) / 3.0;
                    for (out, &component) in nodal[i].iter_mut().zip(force) {
                        let share = weight * component;
                        if component != 0.0 && share == 0.0 {
                            return Err("equivalent nodal force underflows".into());
                        }
                        *out = checked_add(*out, share)?;
                    }
                }
            }
        }
    }
    let nodes = seed
        .get_mut("nodes")
        .and_then(Value::as_array_mut)
        .ok_or("expected a solid seed object with nodes")?;
    for (node, force) in nodes.iter_mut().zip(nodal) {
        let node = node.as_object_mut().ok_or("expected a solid node object")?;
        for (key, value) in ["load_x", "load_y", "load_z"].into_iter().zip(force) {
            node.insert(key.into(), value.into());
        }
    }
    Ok(seed)
}

fn selected_facets(
    side: &plane::Plane,
    mesh: &SolveSolidTetra3dRequest,
    coords: &[[f64; 3]],
    bounds: &[[f64; 2]; 3],
    triangles: &mut BTreeSet<[usize; 3]>,
) -> Result<Vec<([usize; 3], f64)>, String> {
    let on_plane = side.members(coords, bounds)?;
    let mut facets = Vec::new();
    for e in &mesh.elements {
        let mut ids = [e.node_a, e.node_b, e.node_c, e.node_d];
        ids.sort_unstable();
        if ids[3] >= coords.len() || ids.windows(2).any(|w| w[0] == w[1]) {
            return Err(format!("invalid tetrahedron connectivity: {}", e.id));
        }
        // On an extremal plane, three vertices of a nondegenerate tetrahedron
        // define an exterior facet. Do not create faces from the node cloud.
        let mut on = ids.into_iter().filter(|&i| on_plane[i]);
        let (Some(a), Some(b), Some(c)) = (on.next(), on.next(), on.next()) else {
            continue;
        };
        if on.next().is_some() {
            return Err(format!(
                "all tetrahedron vertices on {}; degenerate cell or excessive tolerance",
                side.label()
            ));
        }
        if !triangles.insert([a, b, c]) {
            return Err(format!(
                "overlapping selectors or duplicate exterior facet on {}",
                side.label()
            ));
        }
        let [p, q, r] = [a, b, c].map(|i| coords[i]);
        let opposite = ids
            .into_iter()
            .find(|&i| !on_plane[i])
            .expect("fourth vertex is off the plane");
        let twice_area = side.twice_area(p, q, r, coords[opposite])?;
        facets.push(([a, b, c], twice_area));
    }
    if facets.is_empty() {
        return Err(format!("no exterior triangles on {}", side.label()));
    }
    Ok(facets)
}

impl JsonOperator for FaceLoadOperator {
    type Input = WorkflowOperatorEnvelope;
    fn descriptor(&self) -> &OperatorDescriptor {
        &self.0
    }
    fn run_typed(
        &self,
        input: Self::Input,
        _: &OperatorRunContext,
    ) -> Result<OperatorRunResult, OperatorSdkError> {
        run_summary_only(ID, distribute(input.payload, input.config))
    }
}
