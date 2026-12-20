//! Symbolic lower triangle. Store only contiguous runs of occupied rows in
//! each column. Diagonals are stored separately. No dense permutation matrix.
use crate::{
    linear_algebra::SparseMatrix,
    solver_control::{SolverStage, checkpoint_chunk},
};
use std::ops::Range;

#[derive(Default)]
pub(super) struct Column {
    pub(super) runs: Vec<Range<u32>>,
    pub(super) offset: usize,
}

pub(super) struct Pattern {
    pub(super) columns: Vec<Column>,
    pub(super) entries: usize,
}

impl Pattern {
    /// Follow each earlier neighbor to its first unvisited ancestor. For
    /// symmetric elimination this enumerates all fill in row i exactly once.
    pub(super) fn analyze(
        matrix: &SparseMatrix,
        order: &[usize],
        position: &[usize],
        words: usize,
        mut products: u64,
    ) -> Result<Option<Self>, String> {
        let n = matrix.size();
        // Reserve metadata, diagonal and numeric work vectors before counting
        // off-diagonal entries and allocated (not just occupied) index runs.
        let Some(mut remaining) = words.checked_sub(n * 16) else {
            return Ok(None);
        };
        let mut columns: Vec<Column> = (0..n).map(|_| Column::default()).collect();
        let mut counts = vec![0usize; n];
        let mut parent = vec![n; n];
        let mut seen = vec![n; n];
        for (i, &old) in order.iter().enumerate() {
            for &(other, value) in matrix.row_entries(old) {
                if other >= n || !value.is_finite() {
                    return Err("invalid sparse Cholesky coefficient".into());
                }
                let mut j = position[other];
                while j < i && seen[j] != i {
                    seen[j] = i;
                    counts[j] += 1;
                    // A column with d entries below the diagonal contributes
                    // d(d+1)/2 products, including the diagonal updates.
                    if remaining == 0 || products < counts[j] as u64 {
                        return Ok(None);
                    }
                    remaining -= 1;
                    products -= counts[j] as u64;
                    let runs = &mut columns[j].runs;
                    if let Some(last) = runs.last_mut().filter(|r| r.end == i as u32) {
                        last.end += 1;
                    } else {
                        let before = runs.capacity();
                        runs.push(i as u32..i as u32 + 1);
                        let Some(left) = remaining.checked_sub(runs.capacity() - before) else {
                            return Ok(None);
                        };
                        remaining = left;
                    }
                    if parent[j] == n {
                        parent[j] = i;
                    }
                    j = parent[j];
                }
            }
            checkpoint_chunk(SolverStage::LinearPrepare, i + 1, n)?;
        }
        let mut entries = 0;
        for (c, count) in columns.iter_mut().zip(counts) {
            c.offset = entries;
            entries += count;
        }
        Ok(Some(Self { columns, entries }))
    }
}

#[derive(Clone, Copy)]
pub(super) struct Entry {
    pub(super) column: usize,
    pub(super) run: usize,
    pub(super) index: usize,
}

/// A streaming transpose: each column is waiting on exactly one future row.
/// Both the left-looking factorization and forward solve need this view.
pub(super) struct RowWalk<'a> {
    columns: &'a [Column],
    heads: Vec<usize>,
    next: Vec<usize>,
    current: Vec<Entry>,
    row: Vec<Entry>,
}

impl<'a> RowWalk<'a> {
    pub(super) fn new(columns: &'a [Column]) -> Self {
        let n = columns.len();
        let mut heads = vec![n; n];
        let mut next = vec![n; n];
        let mut current = Vec::with_capacity(n);
        for (j, col) in columns.iter().enumerate() {
            if let Some(r) = col.runs.first() {
                next[j] = std::mem::replace(&mut heads[r.start as usize], j);
            }
            current.push(Entry {
                column: j,
                run: 0,
                index: col.offset,
            });
        }
        Self {
            columns,
            heads,
            next,
            current,
            row: Vec::new(),
        }
    }

    pub(super) fn take(&mut self, i: usize) -> &[Entry] {
        self.row.clear();
        let mut j = self.heads[i];
        while j != self.columns.len() {
            let entry = &mut self.current[j];
            self.row.push(*entry);
            let runs = &self.columns[j].runs;
            let next = self.next[j];
            entry.index += 1;
            if i + 1 == runs[entry.run].end as usize {
                entry.run += 1;
            }
            if let Some(r) = runs.get(entry.run) {
                let target = (i + 1).max(r.start as usize);
                self.next[j] = std::mem::replace(&mut self.heads[target], j);
            }
            j = next;
        }
        self.row.sort_unstable_by_key(|e| e.column);
        &self.row
    }
}
