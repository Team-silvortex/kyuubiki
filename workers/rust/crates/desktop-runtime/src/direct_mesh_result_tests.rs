use super::{DirectMeshGateway, MAX_CHUNK_LIMIT, StoredResult, gateway, request};
use serde_json::{Value, json};
use std::time::Instant;

fn with_result(count: usize) -> DirectMeshGateway {
    let host = gateway(vec![]);
    let nodes = (0..count)
        .map(|index| json!({"index":index, "u":[0.0,0.002,0.0]}))
        .collect::<Vec<_>>();
    host.store_result(StoredResult {
        job_id: "window".to_owned(),
        study_kind: "truss_3d".to_owned(),
        result: json!({"elements":[{"index":0}], "nodes":nodes}),
        endpoint: "synthetic".to_owned(),
        stored_at: "test".to_owned(),
        stored: Instant::now(),
    });
    host
}

fn page(host: &DirectMeshGateway, kind: &str, offset: usize, limit: usize) -> Value {
    let path = format!("/api/direct-mesh/results/window/chunks/{kind}");
    let mut req = request(&path, Value::Null);
    req.method = "GET".to_owned();
    req.target = format!("{path}?offset={offset}&limit={limit}");
    let response = host.handle(&req);
    assert_eq!(response.status, 200);
    serde_json::from_slice(&response.body).unwrap()
}

#[test]
fn mixed_collection_lengths_and_last_page_preserve_every_index() {
    let host = with_result(2001);
    let mut offset = 0;
    let mut indices = Vec::new();
    for n in [1000, 1000, 1] {
        let chunk = page(&host, "nodes", offset, 1440);
        assert_eq!(chunk["limit"], MAX_CHUNK_LIMIT);
        assert_eq!(chunk["offset"], offset);
        assert_eq!(chunk["total"], 2001);
        assert_eq!(chunk["returned"], n);
        let items = chunk["items"].as_array().unwrap();
        assert_eq!(items.len(), n);
        indices.extend(items.iter().map(|item| item["index"].as_u64().unwrap()));
        offset += n;
    }
    assert_eq!(indices, (0..2001).collect::<Vec<_>>());
    let empty = page(&host, "elements", 1000, 1440);
    assert_eq!(empty["offset"], 1);
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["returned"], 0);
    assert_eq!(page(&host, "nodes", 2000, 0)["limit"], 1);
}

#[test]
fn reading_a_page_shares_one_immutable_result_snapshot() {
    let host = with_result(64);
    let a = host.get_result("window").unwrap();
    let b = host.get_result("window").unwrap();
    assert!(std::ptr::eq(&a.result, &b.result));
    host.results.lock().unwrap().clear();
    assert!(host.get_result("window").is_none());
    assert_eq!(a.result["nodes"][63]["index"], 63);
}

#[test]
#[ignore = "manual local comparison with synthetic output; no timing threshold"]
fn measure_tail_page() {
    for n in [1_000, 50_000] {
        let host = with_result(n);
        let mut timings = Vec::new();
        for i in 0..12 {
            let now = Instant::now();
            let chunk = page(&host, "nodes", n - 24, 24);
            if i > 0 {
                timings.push(now.elapsed().as_nanos());
            }
            assert_eq!(chunk["items"][23]["index"], n - 1);
            assert_eq!(chunk["returned"], 24);
        }
        timings.sort_unstable();
        eprintln!(
            "mesh-window size={n} page=24 median_ns={} runs_ns={timings:?}",
            timings[5]
        );
    }
}
