use super::{Expr, Op, Values, check, invalid};
use crate::SdkResult;
use serde_json::Value;
use std::collections::BTreeSet;

fn finite(value: f64) -> SdkResult<f64> {
    check(value.is_finite(), "non-finite arithmetic result")?;
    Ok(value)
}

impl Expr {
    pub(super) fn validate(&self, known: &BTreeSet<String>) -> SdkResult<()> {
        self.validate_at(known, 0, &mut 0)
    }

    fn validate_at(&self, known: &BTreeSet<String>, depth: u8, size: &mut usize) -> SdkResult<()> {
        *size += 1;
        check(depth <= 16 && *size <= 128, "oversized expression")?;
        match self {
            Self::Constant(v) => check(v.is_finite(), "non-finite constant"),
            Self::Reference(key) if known.contains(key) => Ok(()),
            Self::Reference(key) => Err(invalid(format!("unknown or forward reference: {key}"))),
            Self::Call { op, args } => {
                let arity = match op {
                    Op::Abs | Op::Neg | Op::Sqrt => 1..=1,
                    Op::Sub | Op::Div => 2..=2,
                    _ => 2..=16,
                };
                check(arity.contains(&args.len()), "wrong expression arity")?;
                for arg in args {
                    arg.validate_at(known, depth + 1, size)?;
                }
                Ok(())
            }
        }
    }

    pub(super) fn eval(&self, values: &Values) -> SdkResult<f64> {
        self.partial(values)?
            .ok_or_else(|| invalid("unbound runtime value"))
    }

    // During preflight only earlier solver fields can be unknown. Still visit
    // every sibling: an unknown numerator does not excuse a known zero divisor.
    pub(super) fn partial(&self, values: &Values) -> SdkResult<Option<f64>> {
        match self {
            Self::Constant(v) => Ok(Some(*v)),
            Self::Reference(key) => Ok(values.get(key).copied()),
            Self::Call { op, args } => {
                let mut value = args[0].partial(values)?;
                if args.len() == 1 {
                    return value
                        .map(|x| {
                            finite(match op {
                                Op::Abs => x.abs(),
                                Op::Sqrt => x.sqrt(),
                                Op::Neg => -x,
                                _ => unreachable!(),
                            })
                        })
                        .transpose();
                }
                for arg in &args[1..] {
                    let rhs = arg.partial(values)?;
                    if matches!(op, Op::Div) {
                        check(rhs != Some(0.), "division by zero")?;
                    }
                    value = match (value, rhs) {
                        (Some(x), Some(y)) => Some(finite(match op {
                            Op::Add => x + y,
                            Op::Sub => x - y,
                            Op::Mul => x * y,
                            Op::Div => x / y,
                            Op::Min => x.min(y),
                            Op::Max => x.max(y),
                            _ => unreachable!(),
                        })?),
                        _ => None,
                    };
                }
                Ok(value)
            }
        }
    }
}

// Only replace marked numeric leaves. Values can never select a path, operator or endpoint.
pub(super) struct Template {
    base: Value,
    bindings: Vec<(String, Expr)>,
    key_positions: Vec<usize>,
}

impl Template {
    pub(super) fn compile(model: &Value, known: &BTreeSet<String>) -> SdkResult<Self> {
        check(
            model.as_object().is_some_and(|m| !m.is_empty()),
            "expected an object model",
        )?;
        check(
            serde_json::to_vec(model)?.len() <= 128 * 1024,
            "model template exceeds 128 KiB",
        )?;
        let mut t = Self {
            base: model.clone(),
            bindings: Vec::new(),
            key_positions: Vec::new(),
        };
        collect(&mut t.base, "", known, &mut t.bindings, 0)?;
        // A mesh may repeat the same coefficient at every element. It only
        // needs to occur once in the key; keep all original render locations.
        let mut seen = BTreeSet::new();
        for (i, (_, expr)) in t.bindings.iter().enumerate() {
            if let Expr::Reference(name) = expr {
                if !seen.insert(name) {
                    continue;
                }
            }
            t.key_positions.push(i);
        }
        Ok(t)
    }

    pub(super) fn preflight(&self, values: &Values) -> SdkResult<()> {
        for &i in &self.key_positions {
            self.bindings[i].1.partial(values)?;
        }
        Ok(())
    }

    // Within a single stage the base JSON and substitution paths are immutable.
    // Equal expression bits are sufficient to prove two rendered models identical,
    // including signed zero. Never compare solver inputs to an epsilon.
    pub(super) fn exact_key(&self, values: &Values) -> SdkResult<Vec<u64>> {
        self.key_positions
            .iter()
            .map(|&i| Ok(self.bindings[i].1.eval(values)?.to_bits()))
            .collect()
    }

    pub(super) fn binding_count(&self) -> usize {
        self.key_positions.len()
    }

    pub(super) fn render(&self, values: &Values) -> SdkResult<Value> {
        let mut model = self.base.clone();
        for (path, expr) in &self.bindings {
            let target = model
                .pointer_mut(path)
                .ok_or_else(|| invalid("missing model field"))?;
            *target = Value::from(expr.eval(values)?);
        }
        Ok(model)
    }
}

fn collect(
    value: &mut Value,
    path: &str,
    known: &BTreeSet<String>,
    bindings: &mut Vec<(String, Expr)>,
    depth: usize,
) -> SdkResult<()> {
    check(depth < 32, "model template too deep")?;
    match value {
        Value::Object(m) if m.contains_key("$expr") => {
            check(
                !path.is_empty() && m.len() == 1,
                "expected a single numeric $expr leaf",
            )?;
            let expr: Expr = serde_json::from_value(m["$expr"].clone())?;
            expr.validate(known)?;
            bindings.push((path.to_owned(), expr));
            *value = Value::Null;
        }
        Value::Object(m) => {
            for (key, child) in m {
                check(!key.starts_with('$'), "unknown template directive")?;
                let token = key.replace('~', "~0").replace('/', "~1");
                collect(
                    child,
                    &format!("{path}/{token}"),
                    known,
                    bindings,
                    depth + 1,
                )?;
            }
        }
        Value::Array(items) => {
            for (i, child) in items.iter_mut().enumerate() {
                collect(child, &format!("{path}/{i}"), known, bindings, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}
