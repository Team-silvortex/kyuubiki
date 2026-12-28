//! Statically determinate Euler-Bernoulli chains. Keep the section actions
//! instead of subtracting large, almost equal K*u terms after mesh refinement.
use super::{BeamElement, BeamSolution, SolverStage, checkpoint, checkpoint_chunk, finite_fields};
use crate::linear_compensated::Sum;

const NONE: usize = usize::MAX;

struct Span {
    ends: [usize; 2],
    length: f64,
    bending: f64,
    half_load: f64,
    curvature: f64,
}

pub(super) struct Cantilever {
    root: usize,
    loads: Vec<f64>,
    links: Vec<[usize; 2]>,
    spans: Vec<Span>,
}

impl Cantilever {
    pub(super) fn candidate(fixed: &[usize], loads: &[f64], count: usize) -> Option<Self> {
        let &[translation, rotation] = fixed else {
            return None;
        };
        if translation % 2 != 0 || rotation != translation + 1 || count + 1 != loads.len() / 2 {
            return None;
        }
        Some(Self {
            root: translation / 2,
            loads: loads.to_vec(),
            links: vec![[NONE; 2]; count + 1],
            spans: Vec::with_capacity(count),
        })
    }

    pub(super) fn push(&mut self, element: &BeamElement<'_>) -> bool {
        // The kernel has already oriented both ends by increasing global x.
        let [left, right] = [element.dofs[0] / 2, element.dofs[2] / 2];
        if self.links[left][1] != NONE || self.links[right][0] != NONE {
            return false;
        }
        self.links[left][1] = self.spans.len();
        self.links[right][0] = self.spans.len();
        self.spans.push(Span {
            ends: [left, right],
            length: element.length,
            bending: element.flexural / element.length,
            half_load: element.load[0],
            curvature: element.thermal_curvature,
        });
        true
    }

    pub(super) fn solve(self) -> Result<Option<BeamSolution>, String> {
        let (far, sign) = match self.links[self.root] {
            [NONE, NONE] => return Ok(None),
            [NONE, _] => (1, 1.0),
            [_, NONE] => (0, -1.0),
            _ => return Ok(None),
        };
        let near = 1 - far;
        let count = self.spans.len();
        let mut node = self.root;
        checkpoint(SolverStage::ConstraintMap, 0)?;
        // Strictly monotone x forbids cycles. Reject a disconnected component
        // before attempting any section recovery.
        for step in 1..=count {
            let index = self.links[node][far];
            if index == NONE {
                return Ok(None);
            }
            node = self.spans[index].ends[far];
            checkpoint_chunk(SolverStage::ConstraintMap, step, count)?;
        }

        let mut actions = vec![[0.0; 4]; count];
        let mut shear = Sum::default();
        let mut moment = Sum::default();
        checkpoint(SolverStage::LinearPrepare, 0)?;
        for step in 1..=count {
            let index = self.links[node][near];
            let span = &self.spans[index];
            shear.add(self.loads[2 * node]);
            moment.add(self.loads[2 * node + 1]);
            let row = &mut actions[index];
            row[2 * far] = shear.value();
            row[2 * far + 1] = moment.value();
            // Transfer the distal resultant and the uniform load to the near end.
            shear.add(span.half_load);
            moment.add(sign * shear.value() * span.length);
            shear.add(span.half_load);
            row[2 * near] = -shear.value();
            row[2 * near + 1] = -moment.value();
            finite_fields("chain", "section actions", row)?;
            node = span.ends[near];
            checkpoint_chunk(SolverStage::LinearPrepare, step, count)?;
        }

        let mut displacements = vec![0.0; self.loads.len()];
        let mut rotation = Sum::default();
        let mut deflection = Sum::default();
        checkpoint(SolverStage::ResultFreeDofs, 0)?;
        for step in 1..=count {
            let index = self.links[node][far];
            let span = &self.spans[index];
            let row = actions[index];
            let a = -sign * row[2 * near + 1];
            let b = sign * row[2 * far + 1];
            let q = span.half_load * span.length;
            // Integrate M(t) = a(1-t) + bt - q*t*(1-t) and the prescribed
            // curvature on [0,1]. Nodal rotation is global dw/dx at both ends.
            let thermal = span.curvature * span.length;
            let turn = (0.5 * a + 0.5 * b - q / 6.0) / span.bending + thermal;
            let bend = (a / 3.0 + b / 6.0 - q / 12.0) / span.bending + 0.5 * thermal;
            deflection.add(sign * rotation.value() * span.length);
            deflection.add(bend * span.length);
            rotation.add(sign * turn);
            node = span.ends[far];
            displacements[2 * node] = deflection.value();
            displacements[2 * node + 1] = rotation.value();
            finite_fields(
                "chain",
                "displacements",
                &displacements[2 * node..2 * node + 2],
            )?;
            checkpoint_chunk(SolverStage::ResultFreeDofs, 2 * step, 2 * count)?;
        }
        Ok(Some(BeamSolution {
            displacements,
            actions: Some(actions),
        }))
    }
}
