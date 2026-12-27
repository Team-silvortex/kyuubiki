// Compiled only for the isolated Workbench result-window integration test.
use kyuubiki_headless_sdk::{KyuubikiAgentClient, KyuubikiSession};
use std::env;

fn main() {
    let mut args = env::args().skip(1);
    let port: u16 = args.next().unwrap().parse().unwrap();
    assert!(port > 1024 && !matches!(port, 3000 | 4000 | 5001 | 5002));
    let id = args.next().unwrap();
    assert!(id.len() == 16 && id.bytes().all(|c| c.is_ascii_hexdigit()));
    let url = format!("http://127.0.0.1:{port}");
    let client = KyuubikiAgentClient::new(KyuubikiSession::from_control_plane(&url, None).unwrap());
    for collection in ["nodes", "elements"] {
        for page in client.iter_result_chunks(&id, collection, 240, 0, Some(4)) {
            println!("{}", page.unwrap());
        }
    }
}
