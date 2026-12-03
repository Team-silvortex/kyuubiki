use serde::Deserialize;
use std::cmp::Ordering;

pub(super) const SIDES: [&str; 6] = ["x_min", "x_max", "y_min", "y_max", "z_min", "z_max"];
pub(super) type Point = [f64; 3];

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub(super) enum Selector {
    Side(String),
    Support {
        outward_normal: Point,
        tolerance_m: f64,
    },
}

pub(super) enum Plane {
    Axis(usize),
    Support { normal: Point, tolerance: f64 },
}

fn dot(a: Point, b: Point) -> f64 {
    a[0].mul_add(b[0], a[1].mul_add(b[1], a[2] * b[2]))
}
fn sub(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn norm(a: Point) -> f64 {
    a[0].hypot(a[1]).hypot(a[2])
}

impl Selector {
    pub(super) fn resolve(&self) -> Result<Plane, String> {
        match self {
            Self::Side(side) => SIDES
                .iter()
                .position(|&s| s == side)
                .map(Plane::Axis)
                .ok_or_else(|| format!("unknown face selector: {side}")),
            Self::Support {
                outward_normal: n,
                tolerance_m,
            } => {
                if !n.iter().all(|x| x.is_finite())
                    || !tolerance_m.is_finite()
                    || *tolerance_m <= 0.
                {
                    return Err("expected a finite outward normal and positive tolerance_m".into());
                }
                let scale = n.iter().map(|v| v.abs()).fold(0., f64::max);
                if scale == 0. {
                    return Err("zero outward normal".into());
                }
                let scaled = n.map(|v| v / scale);
                let length = norm(scaled);
                Ok(Plane::Support {
                    normal: scaled.map(|v| v / length),
                    tolerance: *tolerance_m,
                })
            }
        }
    }
}

impl Plane {
    pub(super) fn outward(&self) -> Point {
        match self {
            Self::Axis(i) => {
                let mut n = [0.; 3];
                n[i / 2] = if i % 2 == 0 { -1. } else { 1. };
                n
            }
            Self::Support { normal, .. } => *normal,
        }
    }
    pub(super) fn compare(&self, other: &Self) -> Ordering {
        match (self, other) {
            (Self::Axis(i), Self::Axis(j)) => i.cmp(j),
            (Self::Axis(_), _) => Ordering::Less,
            (_, Self::Axis(_)) => Ordering::Greater,
            (
                Self::Support {
                    normal: a,
                    tolerance: t,
                },
                Self::Support {
                    normal: b,
                    tolerance: u,
                },
            ) => a
                .iter()
                .zip(b)
                .map(|(a, b)| a.total_cmp(b))
                .find(|o| !o.is_eq())
                .unwrap_or(t.total_cmp(u)),
        }
    }
    pub(super) fn label(&self) -> &'static str {
        match self {
            Self::Axis(i) => SIDES[*i],
            Self::Support { .. } => "oriented support plane",
        }
    }
    pub(super) fn members(
        &self,
        coords: &[Point],
        bounds: &[[f64; 2]; 3],
    ) -> Result<Vec<bool>, String> {
        match self {
            Self::Axis(i) => Ok(coords
                .iter()
                .map(|p| p[i / 2] == bounds[i / 2][i % 2])
                .collect()),
            Self::Support { normal, tolerance } => {
                // Relative projections avoid tying the tolerance to the world origin.
                let offsets: Vec<_> = coords
                    .iter()
                    .map(|&p| dot(sub(p, coords[0]), *normal))
                    .collect();
                if !offsets.iter().all(|v| v.is_finite()) {
                    return Err("unrepresentable support-plane offset".into());
                }
                let projected_scale = (0..3)
                    .map(|i| (bounds[i][1] - bounds[i][0]) * normal[i].abs())
                    .sum::<f64>();
                if !projected_scale.is_finite() || *tolerance < 16. * f64::EPSILON * projected_scale
                {
                    return Err("support-plane tolerance below projection precision; use a positive distance in mesh units".into());
                }
                let top = offsets.iter().copied().fold(f64::NEG_INFINITY, f64::max);
                Ok(offsets.into_iter().map(|v| top - v <= *tolerance).collect())
            }
        }
    }
    // Check the facet geometry and the interior half-space before accepting its normal.
    pub(super) fn twice_area(
        &self,
        p: Point,
        q: Point,
        r: Point,
        interior: Point,
    ) -> Result<f64, String> {
        let area_vector = cross(sub(q, p), sub(r, p));
        let normal = match self {
            Self::Support { normal, .. } => normal,
            Self::Axis(i) => {
                let axis = i / 2;
                let area = area_vector[axis].abs();
                if !area.is_finite() || area == 0. {
                    return Err(format!("unrepresentable triangle area on {}", self.label()));
                }
                return Ok(area);
            }
        };
        let area = norm(area_vector);
        if !area.is_finite() || area == 0. {
            return Err("unrepresentable triangle area on oriented support plane".into());
        }
        let unit = area_vector.map(|v| v / area);
        if norm(cross(unit, *normal)) > 1e-8 {
            return Err(
                "ambiguous support plane: selected facet is not parallel to the normal".into(),
            );
        }
        let inward = dot(unit, sub(interior, p));
        if !inward.is_finite() || inward == 0. {
            return Err("degenerate support-plane tetrahedron".into());
        }
        let sign = if inward > 0. { -1. } else { 1. };
        if sign * dot(unit, *normal) <= 0. {
            return Err("selected facet does not point out of the support plane".into());
        }
        Ok(area)
    }
}
