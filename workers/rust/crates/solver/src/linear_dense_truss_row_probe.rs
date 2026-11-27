//! Opt-in replay of the two substitution passes, using the post-pivot factors
//! and RHS of the benchmark catalog case. No capture is compiled into releases.
use super::{DenseLu, substitution};
use crate::linear_substitution::scalar_reference;
use crate::solver_control::SolverStage;
use std::{
    cell::RefCell,
    hint::black_box,
    io::{BufWriter, Write},
    time::Instant,
};

struct Capture {
    factors: Vec<Vec<f64>>,
    permutation: Vec<usize>,
    rhs: Vec<f64>,
    answer: Vec<f64>,
}

thread_local! {
    static SOLVES: RefCell<Option<Vec<Capture>>> = const { RefCell::new(None) };
}

pub(super) fn capture(lu: &DenseLu, raw: &[f64], answer: &[f64]) {
    SOLVES.with_borrow_mut(|slot| {
        if let Some(solves) = slot {
            let rhs = match &lu.equilibration {
                Some(eq) => eq.permute_rhs(raw, &lu.permutation).unwrap(),
                None => lu.permutation.iter().map(|&i| raw[i]).collect(),
            };
            solves.push(Capture {
                factors: lu.factors.clone(),
                permutation: lu.permutation.clone(),
                rhs,
                answer: answer.to_vec(),
            });
        }
    });
}

type Kernel = fn(f64, &[f64], &[f64], f64) -> Result<f64, String>;

fn previous(rhs: f64, a: &[f64], x: &[f64], pivot: f64) -> Result<f64, String> {
    if a.len() != x.len() {
        return Err("dense substitution dimensions must match".into());
    }
    scalar_reference(
        rhs,
        a.iter().copied().zip(x.iter().copied()),
        pivot,
        SolverStage::DenseSubstitutionRange,
    )
}

#[derive(Clone, Copy)]
struct Row<'a> {
    index: usize,
    equation: usize,
    rhs: f64,
    a: &'a [f64],
    x: &'a [f64],
    pivot: f64,
}

impl Row<'_> {
    fn run(&self, kernel: Kernel) -> f64 {
        kernel(self.rhs, self.a, self.x, self.pivot).unwrap()
    }
}

fn pass(input: &Capture, x: &mut [f64], lower: bool, kernel: Kernel) {
    if lower {
        for i in 0..x.len() {
            x[i] = kernel(x[i], &input.factors[i][..i], &x[..i], 1.0).unwrap();
        }
    } else {
        for i in (0..x.len()).rev() {
            let a = &input.factors[i];
            x[i] = kernel(x[i], &a[i + 1..], &x[i + 1..], a[i]).unwrap();
        }
    }
}

const PAIRS: usize = 24;

fn median(mut values: [f64; PAIRS]) -> f64 {
    values.sort_by(f64::total_cmp);
    (values[PAIRS / 2 - 1] + values[PAIRS / 2]) * 0.5
}

// AB/BA within each batch, with four unrecorded warm-up pairs. Use the same
// opaque function-pointer boundary for both implementations and all scopes.
fn measure(mut batch: impl FnMut(Kernel), repeat: usize) -> (f64, f64, f64, usize) {
    let mut before = [0.; PAIRS];
    let mut after = before;
    let mut delta = before;
    let mut time = |kernel: Kernel| {
        let kernel = black_box(kernel);
        let start = Instant::now();
        for _ in 0..repeat {
            batch(kernel);
        }
        start.elapsed().as_secs_f64() * 1e9 / repeat as f64
    };
    for n in 0..4 + PAIRS {
        let (old, new) = if n % 2 == 0 {
            (time(previous), time(substitution::solve_row))
        } else {
            let new = time(substitution::solve_row);
            (time(previous), new)
        };
        if n >= 4 {
            before[n - 4] = old;
            after[n - 4] = new;
            delta[n - 4] = new - old;
        }
    }
    (
        median(before),
        median(after),
        median(delta),
        delta.iter().filter(|&&d| d > 0.).count(),
    )
}

fn report(
    out: &mut impl Write,
    scope: &str,
    name: &str,
    rows: &[Row<'_>],
    time: (f64, f64, f64, usize),
) {
    let slots: usize = rows.iter().map(|r| r.a.len()).sum();
    let nnz: usize = rows
        .iter()
        .map(|r| r.a.iter().filter(|&&a| a != 0.).count())
        .sum();
    let active = rows
        .iter()
        .flat_map(|r| r.a.iter().zip(r.x))
        .filter(|&(&a, &x)| a != 0. && x != 0.)
        .count();
    let first = rows[0];
    let last = rows.last().unwrap();
    let (old, new, delta, slower) = time;
    writeln!(out, "{scope}\t{name}\t{}\t{}\t{}\t{slots}\t{nnz}\t{active}\t{old:.2}\t{new:.2}\t{delta:.2}\t{slower}",
        first.index, last.index, first.equation).unwrap();
}

#[test]
#[ignore = "release-only catalog diagnostic; needs KYUUBIKI_TRUSS_ROW_INPUT and KYUUBIKI_TRUSS_ROW_OUTPUT"]
fn profile_truss_roof_large_substitution_rows() {
    let bytes = std::fs::read(std::env::var_os("KYUUBIKI_TRUSS_ROW_INPUT").unwrap()).unwrap();
    let request = serde_json::from_slice(&bytes).unwrap();
    // Detect a lossy JSON decoder as well as a different export format.
    assert_eq!(serde_json::to_vec(&request).unwrap(), bytes);
    SOLVES.replace(Some(Vec::new()));
    let result = crate::truss::profile_truss_2d(&request).unwrap();
    let solves = SOLVES.take().unwrap();
    assert!(
        result
            .stages
            .iter()
            .any(|s| s.label == "solve_spd_dense_substitution")
    );
    // Only the first solve is charged to substitution; any correction belongs to refinement.
    let input = solves.first().unwrap();
    eprintln!(
        "nodes={} members={} reduced={} dense_solves={}",
        request.nodes.len(),
        request.elements.len(),
        input.rhs.len(),
        solves.len()
    );
    let mut y = input.rhs.clone();
    pass(input, &mut y, true, previous);
    let mut check = y.clone();
    pass(input, &mut check, false, previous);
    assert!(
        check
            .iter()
            .zip(&input.answer)
            .all(|(a, b)| a.to_bits() == b.to_bits())
    );

    let file =
        std::fs::File::create(std::env::var_os("KYUUBIKI_TRUSS_ROW_OUTPUT").unwrap()).unwrap();
    let mut out = BufWriter::new(file);
    writeln!(out, "scope\tpass\tfirst_row\tlast_row\tfirst_permuted_equation\tslots\tnnz\tactive\told_ns\tcurrent_ns\tpaired_delta_ns\tslower_pairs_of_24").unwrap();
    let n = y.len();
    for (name, lower) in [("forward", true), ("back", false)] {
        let initial = if lower { &input.rhs } else { &y };
        let expected = if lower { &y } else { &input.answer };
        let mut rows = Vec::with_capacity(n);
        for step in 0..n {
            let i = if lower { step } else { n - step - 1 };
            let a = &input.factors[i];
            let range = if lower { 0..i } else { i + 1..n };
            let row = Row {
                index: i,
                equation: input.permutation[i],
                rhs: initial[i],
                a: &a[range.clone()],
                x: &expected[range],
                pivot: if lower { 1. } else { a[i] },
            };
            assert_eq!(
                row.run(substitution::solve_row).to_bits(),
                expected[i].to_bits(),
                "{name} {i}"
            );
            assert_eq!(
                row.run(previous).to_bits(),
                expected[i].to_bits(),
                "{name} {i}"
            );
            rows.push(row);
        }
        let mut work = initial.clone();
        let time = measure(
            |kernel| {
                work.copy_from_slice(initial);
                pass(input, &mut work, lower, kernel);
                black_box(&work);
            },
            8,
        );
        report(&mut out, "pass", name, &rows, time);
        for chunk in rows.chunks(16) {
            let time = measure(
                |kernel| {
                    for row in chunk {
                        black_box(row.run(kernel));
                    }
                },
                16,
            );
            report(&mut out, "block", name, chunk, time);
            for row in chunk {
                let time = measure(
                    |kernel| {
                        black_box(row.run(kernel));
                    },
                    64,
                );
                report(&mut out, "row", name, std::slice::from_ref(row), time);
            }
        }
    }
    out.flush().unwrap();
}
