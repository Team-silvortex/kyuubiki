//! Two-word working values for small increments on a large accumulated state.
//! Callers still check the resulting physical quantities for finiteness.
#[derive(Clone, Copy, Default)]
pub(crate) struct Sum {
    pub high: f64,
    pub low: f64,
}

impl Sum {
    #[inline]
    pub fn pair(a: f64, b: f64) -> Self {
        let high = a + b;
        let part = high - a;
        let low = (a - (high - part)) + (b - part);
        Self { high, low }
    }

    #[inline]
    pub fn add(&mut self, term: f64) {
        let next = Self::pair(self.high, term);
        *self = Self::pair(next.high, next.low + self.low);
    }

    #[inline]
    pub fn value(self) -> f64 {
        self.high + self.low
    }

    #[inline]
    pub fn difference(self, other: Self) -> f64 {
        let delta = Self::pair(self.high, -other.high);
        delta.high + (delta.low + (self.low - other.low))
    }
}
