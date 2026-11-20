use super::dispatch_tests::{compare, matrix};
use super::{DenseLu, RowEquilibration, row_metadata};

fn previous_metadata(matrix: &[Vec<f64>]) -> Result<(Vec<f64>, Vec<bool>), String> {
    if matrix.iter().flatten().any(|value| !value.is_finite()) {
        return Err("linear system matrix contains non-finite value".into());
    }
    Ok((
        matrix
            .iter()
            .map(|row| row.iter().map(|value| value.abs()).fold(0.0, f64::max))
            .collect(),
        matrix
            .iter()
            .map(|row| {
                row.iter()
                    .any(|value| value.to_bits() == (-0.0_f64).to_bits())
            })
            .collect(),
    ))
}

#[test]
fn fused_metadata_preserves_extreme_scales_zero_flags_and_input_bits() {
    let mut rows = vec![Vec::new(), vec![0.0], vec![-0.0], vec![f64::MAX, -f64::MAX]];
    let mut seed = 0x91a4_b92c_2a6e_f327_u64;
    for size in [1, 3, 17, 128, 1024] {
        let mut row = vec![0.0, -0.0, f64::from_bits(1), -f64::from_bits(1)];
        for _ in 0..size {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let bits = if seed & (0x7ff_u64 << 52) == 0x7ff_u64 << 52 {
                seed ^ (1 << 52)
            } else {
                seed
            };
            row.push(f64::from_bits(bits));
        }
        rows.push(row);
    }
    let original: Vec<_> = rows.iter().flatten().map(|value| value.to_bits()).collect();
    let (scales, flags) = row_metadata(&rows).unwrap();
    let (expected, expected_flags) = previous_metadata(&rows).unwrap();
    assert_eq!(flags, expected_flags);
    assert_eq!(
        scales
            .iter()
            .map(|value| value.to_bits())
            .collect::<Vec<_>>(),
        expected
            .iter()
            .map(|value| value.to_bits())
            .collect::<Vec<_>>()
    );
    assert_eq!(
        rows.iter()
            .flatten()
            .map(|value| value.to_bits())
            .collect::<Vec<_>>(),
        original
    );
}

#[test]
fn fused_metadata_keeps_nonfinite_before_singular_and_shape_error_precedence() {
    for invalid in [
        f64::NAN,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::from_bits(0x7ff0_0000_0000_0001),
        f64::from_bits(0xfff8_1234_5678_9abc),
    ] {
        for input in [
            vec![vec![0.0, 0.0], vec![1.0, invalid]],
            vec![vec![invalid, 1.0], vec![0.0, 0.0]],
            vec![vec![invalid, 1.0], vec![0.0]],
        ] {
            assert_eq!(row_metadata(&input), previous_metadata(&input));
            compare(
                DenseLu::factor(input.clone()),
                super::elimination_tests::reference_factor(input),
            );
        }
    }
}

#[test]
fn fused_metadata_zero_flags_survive_exact_scaling_and_pivoted_factorization() {
    for exponent in [-960, 0, 960] {
        for kind in ["diagonal", "banded", "dense"] {
            let mut input = matrix(17, kind);
            for value in input.iter_mut().flatten() {
                *value *= 2.0_f64.powi(exponent);
            }
            input.reverse();
            let (mut scales, flags) = row_metadata(&input).unwrap();
            let mut scaled = input.clone();
            RowEquilibration::prepare(&mut scaled, &mut scales).unwrap();
            assert_eq!(flags, previous_metadata(&scaled).unwrap().1);
            compare(
                DenseLu::factor(input.clone()),
                super::elimination_tests::reference_factor(input),
            );
        }
    }
}

#[test]
#[ignore = "paired release metadata scan control; run alone with --ignored --nocapture"]
fn paired_fused_metadata_cost() {
    use std::hint::black_box;
    use std::time::Instant;
    for size in [128, 512, 968] {
        for kind in ["diagonal", "banded", "dense"] {
            let input = matrix(size, kind);
            let mut samples: [Vec<f64>; 2] = std::array::from_fn(|_| Vec::new());
            for pair in 0..34 {
                for offset in 0..2 {
                    let mode = (pair + offset) % 2;
                    let started = Instant::now();
                    let actual = if mode == 0 {
                        previous_metadata(black_box(&input))
                    } else {
                        row_metadata(black_box(&input))
                    };
                    let ms = started.elapsed().as_secs_f64() * 1000.0;
                    assert_eq!(actual, previous_metadata(&input));
                    if pair >= 3 {
                        samples[mode].push(ms);
                    }
                }
            }
            for sample in &mut samples {
                sample.sort_by(f64::total_cmp);
            }
            println!(
                "dense_metadata size={size} kind={kind} samples=31 previous_ms={:.6} fused_ms={:.6}",
                samples[0][15], samples[1][15]
            );
        }
    }
}
