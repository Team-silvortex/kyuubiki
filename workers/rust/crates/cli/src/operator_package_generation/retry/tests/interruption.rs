use super::*;
use std::panic::{AssertUnwindSafe, catch_unwind};

const STAGES: &[&str] = &[
    "batch-detached",
    "record-published",
    "payload-entry-removed",
    "payload-removed",
    "marker-removed",
    "directory-removed",
    "entry-completed",
];

#[cfg(unix)]
mod restart;

#[test]
fn interrupted_cleanup_batch_keeps_retryable_ownership_and_exact_counts() {
    for stage in STAGES {
        let fixture = Fixture::new();
        let generations: Vec<_> = (0..3).map(|_| fixture.prepared().commit()).collect();
        let queue = &fixture.session.abandoned_generations;
        for generation in &generations {
            queue.enqueue(generation);
        }
        let target = if *stage == "batch-detached" { 0 } else { 1 };
        queue
            .hooks
            .set(stage, &generations[target].generation_root, || {
                panic!("test cleanup unwind")
            });
        assert!(catch_unwind(AssertUnwindSafe(|| queue.retry(&fixture.session))).is_ok());
        {
            let state = queue.state();
            assert_eq!(
                state.pending.len(),
                state.known.len(),
                "phantom entries at {stage}"
            );
        }
        queue.retry(&fixture.session);
        assert_eq!(queue.counts(), (0, 3), "lost detached batch at {stage}");
        assert!(
            generations
                .iter()
                .all(|generation| !generation.generation_root.exists())
        );
    }
}

#[test]
fn interrupted_batch_preserves_arrivals_and_inflight_deduplication() {
    let fixture = Fixture::new();
    let first = fixture.prepared().commit();
    let next = fixture.prepared().commit();
    let queue = &fixture.session.abandoned_generations;
    queue.enqueue(&first);
    let (start, started) = std::sync::mpsc::sync_channel(0);
    let (done, finished) = std::sync::mpsc::sync_channel(0);
    std::thread::scope(|scope| {
        let first_ref = &first;
        let next_ref = &next;
        let producer = scope.spawn(move || {
            started.recv_timeout(Duration::from_secs(10)).unwrap();
            queue.enqueue(first_ref);
            queue.enqueue(next_ref);
            done.send(()).unwrap();
        });
        queue
            .hooks
            .set("batch-detached", &first.generation_root, move || {
                start.send(()).unwrap();
                finished.recv_timeout(Duration::from_secs(10)).unwrap();
                panic!("interrupt after concurrent queue arrivals");
            });
        queue.retry(&fixture.session);
        producer.join().unwrap();
    });
    assert_eq!(queue.counts(), (2, 0));
    assert_eq!(queue.state().pending.len(), 2);
    queue.retry(&fixture.session);
    assert_eq!(queue.counts(), (0, 2));
    assert!(!first.generation_root.exists());
    assert!(!next.generation_root.exists());
}

#[test]
fn panicking_generation_does_not_starve_healthy_batch_entries() {
    let fixture = Fixture::new();
    let failed = fixture.prepared().commit();
    let healthy = fixture.prepared().commit();
    let queue = &fixture.session.abandoned_generations;
    queue.enqueue(&failed);
    queue.enqueue(&healthy);
    queue
        .hooks
        .set("record-published", &failed.generation_root, || {
            panic!("single entry unwind")
        });
    queue.retry(&fixture.session);
    assert_eq!(queue.counts(), (1, 1));
    assert_eq!(
        fs::read(failed.generation_root.join("packages/payload")).unwrap(),
        b"keep"
    );
    assert!(!healthy.generation_root.exists());
    queue.retry(&fixture.session);
    assert_eq!(queue.counts(), (0, 2));
}

#[test]
fn background_cleanup_survives_unwind_without_another_request() {
    let fixture = Fixture::new();
    let active = fixture.prepared().commit();
    let (root, marker) = fixture.abandon();
    fixture
        .session
        .abandoned_generations
        .hooks
        .set("record-published", &root, || {
            panic!("background cleanup unwind")
        });
    fs::write(root.join(GENERATION_MARKER_FILE), marker).unwrap();
    wait_until(|| fixture.session.abandoned_generations.counts() == (0, 1));
    assert!(!root.exists());
    assert_eq!(
        fs::read(active.generation_root.join("packages/payload")).unwrap(),
        b"keep"
    );
    wait_until(|| !fixture.session.abandoned_generations.state().worker_running);
}
