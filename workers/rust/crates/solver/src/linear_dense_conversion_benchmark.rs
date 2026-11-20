use super::{DenseLu, SparseMatrix, sparse_to_dense, zero_matrix};
use std::hint::black_box;
use std::process::Command;
use std::time::Instant;

// Freeze the independent-zero, two-pass implementation, not the older row clone.
fn two_pass(matrix: &SparseMatrix) -> Vec<Vec<f64>> {
    let mut dense = zero_matrix(matrix.size());
    for (target, entries) in dense.iter_mut().zip(&matrix.rows) {
        for &(column, value) in entries {
            target[column] = value;
        }
    }
    dense
}

fn row_local(matrix: &SparseMatrix) -> Vec<Vec<f64>> {
    matrix
        .rows
        .iter()
        .map(|entries| {
            let mut row = vec![0.0; matrix.size()];
            for &(column, value) in entries {
                row[column] = value;
            }
            row
        })
        .collect()
}

fn intervals(matrix: &SparseMatrix) -> Vec<Vec<f64>> {
    matrix
        .rows
        .iter()
        .map(|entries| {
            let mut row = Vec::with_capacity(matrix.size());
            for &(column, value) in entries {
                assert!(column < matrix.size(), "sparse column out of bounds");
                if column < row.len() {
                    row[column] = value;
                } else {
                    row.resize(column, 0.0);
                    row.push(value);
                }
            }
            row.resize(matrix.size(), 0.0);
            row
        })
        .collect()
}

fn convert(matrix: &SparseMatrix, mode: usize) -> Vec<Vec<f64>> {
    match mode {
        0 => two_pass(matrix),
        1 => row_local(matrix),
        2 => intervals(matrix),
        _ => panic!("unknown conversion mode"),
    }
}

fn same_bits(actual: &[Vec<f64>], expected: &[Vec<f64>]) {
    assert_eq!(actual.len(), expected.len());
    for (actual, expected) in actual.iter().zip(expected) {
        assert_eq!(actual.len(), expected.len());
        for (actual, expected) in actual.iter().zip(expected) {
            assert_eq!(actual.to_bits(), expected.to_bits());
        }
    }
}

#[test]
fn conversion_candidates_keep_bits_empty_rows_and_last_write_semantics() {
    let mut input = SparseMatrix::new(17);
    for (index, value) in [
        0.0,
        -0.0,
        f64::from_bits(1),
        -f64::from_bits(1),
        f64::MIN_POSITIVE,
        f64::MAX,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::from_bits(0x7ff8_1234_5678_9abc),
    ]
    .into_iter()
    .enumerate()
    {
        input.rows[index] = vec![(16, 1.0), (0, -0.0), (8, 2.0), (16, value)];
    }
    let expected = two_pass(&input);
    for mode in 0..3 {
        same_bits(&convert(&input, mode), &expected);
        assert!(convert(&SparseMatrix::new(0), mode).is_empty());
    }
    same_bits(&sparse_to_dense(&input), &expected);
}

#[test]
fn conversion_candidates_reject_invalid_columns_before_resizing() {
    for column in [1, usize::MAX] {
        let input = SparseMatrix {
            rows: vec![vec![(column, 1.0)]],
        };
        for mode in 0..3 {
            assert!(std::panic::catch_unwind(|| convert(&input, mode)).is_err());
        }
        assert!(std::panic::catch_unwind(|| sparse_to_dense(&input)).is_err());
    }
}

fn minor_faults() -> Option<libc::c_long> {
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    {
        let mut usage = std::mem::MaybeUninit::<libc::rusage>::uninit();
        // SAFETY: getrusage initializes this object on success; read only then.
        if unsafe { libc::getrusage(libc::RUSAGE_SELF, usage.as_mut_ptr()) } == 0 {
            return Some(unsafe { usage.assume_init() }.ru_minflt);
        }
    }
    None
}

fn child_sample(spec: &str) {
    let parts: Vec<usize> = spec.split(':').map(|part| part.parse().unwrap()).collect();
    let [size, dense, mode]: [usize; 3] = parts.try_into().unwrap();
    let mut input = SparseMatrix::new(size);
    for row in 0..size {
        let columns = if dense == 1 {
            0..size
        } else {
            row.saturating_sub(3)..(row + 4).min(size)
        };
        for column in columns {
            input.rows[row].push((
                column,
                if row == column {
                    size as f64 + 4.0
                } else {
                    -0.25
                },
            ));
        }
    }
    // No dense reference allocation before the measured cold conversion.
    let faults_before = minor_faults();
    let started = Instant::now();
    let converted = convert(black_box(&input), mode);
    let convert_ms = started.elapsed().as_secs_f64() * 1000.0;
    let faults_converted = minor_faults();
    let started = Instant::now();
    let factor = DenseLu::factor(converted).unwrap();
    let factor_ms = started.elapsed().as_secs_f64() * 1000.0;
    let faults_factored = minor_faults();
    let rhs = vec![1.0; size];
    let started = Instant::now();
    let actual = factor.solve(&rhs).unwrap();
    let solve_ms = started.elapsed().as_secs_f64() * 1000.0;
    let started = Instant::now();
    drop(factor);
    let release_ms = started.elapsed().as_secs_f64() * 1000.0;
    let expected = DenseLu::factor(two_pass(&input))
        .unwrap()
        .solve(&rhs)
        .unwrap();
    for (actual, expected) in actual.iter().zip(&expected) {
        assert_eq!(actual.to_bits(), expected.to_bits());
    }
    let delta = |after: Option<libc::c_long>, before: Option<libc::c_long>| {
        after.zip(before).map(|(after, before)| after - before)
    };
    println!(
        "DENSE_CONVERSION_SAMPLE {}",
        serde_json::json!({
            "size": size, "dense": dense == 1, "mode": mode,
            "convert_ms": convert_ms, "factor_ms": factor_ms,
            "total_ms": convert_ms + factor_ms,
            "solve_ms": solve_ms, "release_ms": release_ms,
            "lifecycle_ms": convert_ms + factor_ms + solve_ms + release_ms,
            "convert_minor_faults": delta(faults_converted, faults_before),
            "factor_minor_faults": delta(faults_factored, faults_converted),
        })
    );
}

#[test]
#[ignore = "fresh-process release conversion control; run alone with --ignored --nocapture"]
fn fresh_process_conversion_cost() {
    const CHILD_ENV: &str = "KYUUBIKI_TEST_DENSE_CONVERSION_SAMPLE";
    if let Ok(spec) = std::env::var(CHILD_ENV) {
        child_sample(&spec);
        return;
    }
    let executable = std::env::current_exe().unwrap();
    for (size, dense) in [(128, false), (512, false), (968, false), (256, true)] {
        for pair in 0..12 {
            for offset in 0..3 {
                let mode = (pair + offset) % 3;
                let output = Command::new(&executable)
                    .args([
                        "--exact",
                        "linear_algebra::dense_conversion_benchmark::fresh_process_conversion_cost",
                        "--ignored",
                        "--nocapture",
                        "--test-threads=1",
                    ])
                    .env(CHILD_ENV, format!("{size}:{}:{mode}", usize::from(dense)))
                    .output()
                    .unwrap();
                assert!(
                    output.status.success(),
                    "{}\n{}",
                    String::from_utf8_lossy(&output.stdout),
                    String::from_utf8_lossy(&output.stderr)
                );
                let stdout = String::from_utf8(output.stdout).unwrap();
                let line = stdout
                    .lines()
                    .find_map(|line| {
                        line.split_once("DENSE_CONVERSION_SAMPLE ")
                            .map(|(_, json)| json)
                    })
                    .unwrap();
                let mut sample: serde_json::Value = serde_json::from_str(line).unwrap();
                let phase_sum: f64 = ["convert_ms", "factor_ms", "solve_ms", "release_ms"]
                    .into_iter()
                    .map(|label| {
                        let value = sample[label].as_f64().unwrap();
                        assert!(value.is_finite() && value >= 0.0);
                        value
                    })
                    .sum();
                assert!(
                    (sample["lifecycle_ms"].as_f64().unwrap() - phase_sum).abs()
                        <= 1e-12 * phase_sum.max(1.0)
                );
                sample["pair"] = pair.into();
                sample["warmup"] = (pair < 3).into();
                println!("DENSE_CONVERSION_SAMPLE {sample}");
            }
        }
    }
}
