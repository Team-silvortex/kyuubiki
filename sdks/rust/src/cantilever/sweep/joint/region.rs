//! Bounded-error feasibility in three compliance coordinates (all µm/N at
//! the longest span). No least-squares point is needed to identify an effect.
use super::SpanReadings;
use std::ops::Range;

type Row = [f64; 3];
const EPS: f64 = 256. * f64::EPSILON;

// Beam deflection scales as L³, base translation is common, and a root
// rotation under the moment FL contributes a displacement proportional to L².
pub(super) fn slopes(x: f64, pct: u8) -> [Row; 2] {
    let r = f64::from(pct) / 100.;
    [
        [r * r * (3. - r) / 2. * x.powi(3), 1., r * x * x],
        [x.powi(3), 1., x * x],
    ]
}

fn dot(a: Row, b: Row) -> f64 {
    a[0].mul_add(b[0], a[1].mul_add(b[1], a[2] * b[2]))
}

fn cross(a: Row, b: Row) -> Row {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[derive(Clone, Copy)]
struct Plane(Row, f64);

impl Plane {
    fn contains(self, p: Row) -> bool {
        let scale = dot(self.0.map(f64::abs), p) + self.1.abs();
        dot(self.0, p) <= self.1 + EPS * scale
    }
}

#[derive(Clone, Default)]
pub(super) struct Region(Vec<Plane>);

pub(super) struct Vertices(Vec<Row>);

impl Vertices {
    // A convex combination of feasible points is feasible. Using the
    // midpoints of the marginal boxes independently need not be.
    pub(super) fn centre(&self) -> Row {
        let mut result = [0.; 3];
        for p in &self.0 {
            for i in 0..3 {
                result[i] += p[i] / self.0.len() as f64;
            }
        }
        result
    }

    pub(super) fn bounds(&self, row: Row) -> [f64; 2] {
        self.0
            .iter()
            .map(|&p| dot(row, p))
            .fold([f64::INFINITY, 0.], |[a, b], v| [a.min(v), b.max(v)])
    }
}

impl Region {
    pub(super) fn new() -> Self {
        Self(vec![
            Plane([-1., 0., 0.], 0.),
            Plane([0., -1., 0.], 0.),
            Plane([0., 0., -1.], 0.),
        ])
    }

    pub(super) fn cut(&mut self, row: Row, limit: f64) {
        self.0.push(Plane(row, limit));
    }

    pub(super) fn ranges(
        s: &SpanReadings,
        sensor: f64,
        meter: f64,
        loads: Range<usize>,
    ) -> [[f64; 2]; 3] {
        let mut ranges = [[0., f64::INFINITY]; 3];
        for i in loads {
            let [m, t, f] = [s.probe_um[i], s.tips_um[i], s.loads_n[i]];
            // Two displacement intervals and the force-meter interval must
            // admit the SAME force. The ratio constraint enforces the
            // remaining pairwise intersection of the two inferred forces.
            for (band, [lo, hi]) in ranges.iter_mut().zip([
                [(m - sensor) / (f + meter), (m + sensor) / (f - meter)],
                [(t - sensor) / (f + meter), (t + sensor) / (f - meter)],
                [(m - sensor) / (t + sensor), (m + sensor) / (t - sensor)],
            ]) {
                band[0] = band[0].max(lo);
                band[1] = band[1].min(hi);
            }
        }
        ranges
    }

    pub(super) fn include(
        &mut self,
        s: &SpanReadings,
        reference: f64,
        sensor: f64,
        meter: f64,
        loads: Range<usize>,
    ) {
        let [probe, tip] = slopes(s.span_mm / reference, s.probe_pct);
        let ranges = Self::ranges(s, sensor, meter, loads);
        for (row, [lo, hi]) in [probe, tip].into_iter().zip(ranges) {
            self.0.push(Plane(row, hi));
            self.0.push(Plane(row.map(|x| -x), -lo));
        }
        // Retain exact analytic ratios when u_probe and u_tip were rounded
        // independently to floating point with zero sensor uncertainty.
        let [lo, hi] = [
            ranges[2][0] * (1. - 16. * f64::EPSILON),
            ranges[2][1] * (1. + 16. * f64::EPSILON),
        ];
        self.0
            .push(Plane(std::array::from_fn(|i| lo * tip[i] - probe[i]), 0.));
        self.0
            .push(Plane(std::array::from_fn(|i| probe[i] - hi * tip[i]), 0.));
    }

    // A rigid fixture requires both corrections to vanish simultaneously.
    pub(super) fn rigid(&self) -> Option<[f64; 2]> {
        let (mut lo, mut hi) = (0_f64, f64::INFINITY);
        for &Plane([a, _, _], b) in &self.0 {
            if a < 0. {
                lo = lo.max(b / a);
            } else if a > 0. {
                hi = hi.min(b / a);
            }
        }
        (lo <= hi + EPS * hi && hi > 0.).then_some([lo, hi.max(lo)])
    }

    // At most four spans. In a bounded 3-D polytope every linear extremum
    // is attained at an intersection of three independent active planes.
    pub(super) fn vertices(&self) -> Option<Vertices> {
        self.intersections(false)
    }

    pub(super) fn feasible(&self) -> bool {
        self.intersections(true).is_some()
    }

    fn intersections(&self, first_only: bool) -> Option<Vertices> {
        let mut points = Vec::new();
        for (i, &Plane(a, u)) in self.0.iter().enumerate() {
            for (j, &Plane(b, v)) in self.0[..i].iter().enumerate() {
                let ab = cross(a, b);
                for &Plane(c, w) in &self.0[..j] {
                    let d = dot(ab, c);
                    if d == 0. {
                        continue;
                    }
                    let bc = cross(b, c);
                    let ca = cross(c, a);
                    let mut p: Row =
                        std::array::from_fn(|k| (u * bc[k] + v * ca[k] + w * ab[k]) / d);
                    let scale = p.iter().copied().fold(0., f64::max);
                    if p.iter().any(|x| !x.is_finite() || *x < -EPS * scale) {
                        continue;
                    }
                    p = p.map(|x| x.max(0.));
                    if self.0.iter().all(|h| h.contains(p)) {
                        points.push(p);
                        if first_only {
                            return Some(Vertices(points));
                        }
                    }
                }
            }
        }
        (!points.is_empty()).then_some(Vertices(points))
    }
}
