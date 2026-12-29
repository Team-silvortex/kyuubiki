use serde_json::Value;

// JSON transports may spell -3.0 as -3. Widen integers rather than rounding
// them to f64: 2^53 and 2^53+1 must not compare equal. No epsilon here.
pub(crate) fn same_input(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_input(x, y))
        }
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(k, v)| b.get(k).is_some_and(|w| same_input(v, w)))
        }
        (Value::Number(a), Value::Number(b)) if a.is_f64() != b.is_f64() => {
            let (f, n) = if a.is_f64() { (a, b) } else { (b, a) };
            let integer = n
                .as_i64()
                .map(i128::from)
                .or_else(|| n.as_u64().map(i128::from));
            f.as_f64()
                .is_some_and(|x| x.fract() == 0. && Some(x as i128) == integer)
        }
        _ => left == right,
    }
}
