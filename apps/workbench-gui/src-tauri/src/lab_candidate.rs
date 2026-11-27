//! Offline acceptance build only. The product frontend uses its usual GET
//! endpoints, served from the sealed run instead of an Orchestra database.
use serde_json::{Value, json};
use std::{borrow::Cow, collections::HashMap, error::Error, fs, io};
use tauri::{
    Manager, WebviewUrl, WebviewWindowBuilder, path::BaseDirectory, webview::DownloadEvent,
};

fn catalog(seed: &Value) -> Result<HashMap<String, Vec<u8>>, Box<dyn Error>> {
    let mut routes = HashMap::new();
    let mut insert = |path: String, value: Value| -> Result<(), Box<dyn Error>> {
        if routes.insert(path, serde_json::to_vec(&value)?).is_some() {
            return Err(io::Error::other("duplicate lab catalog route").into());
        }
        Ok(())
    };
    for (path, value) in [
        ("/api/v1/projects", json!({"projects": [&seed["project"]]})),
        ("/api/v1/jobs", json!({"jobs": seed["jobs"]})),
        ("/api/v1/results", json!({"results": seed["results"]})),
        (
            "/api/health",
            json!({"status":"ok","service":"offline-lab-catalog"}),
        ),
        ("/api/v1/agents", json!({"agents":[]})),
        ("/api/v1/protocol/agents", json!({"agents":[]})),
    ] {
        insert(path.into(), value)?;
    }
    let six = |key: &str| {
        seed[key]
            .as_array()
            .filter(|v| v.len() == 6)
            .ok_or_else(|| io::Error::other(format!("invalid pilot {key}")))
    };
    let (models, versions, jobs, results) = (
        six("models")?,
        six("model_versions")?,
        six("jobs")?,
        six("results")?,
    );
    for model in models {
        let id = model["model_id"]
            .as_str()
            .ok_or_else(|| io::Error::other("model_id"))?;
        insert(format!("/api/v1/models/{id}"), json!({"model":model}))?;
        let children: Vec<_> = versions.iter().filter(|v| v["model_id"] == id).collect();
        insert(
            format!("/api/v1/models/{id}/versions"),
            json!({"versions":children}),
        )?;
    }
    for version in versions {
        let id = version["version_id"]
            .as_str()
            .ok_or_else(|| io::Error::other("version_id"))?;
        insert(
            format!("/api/v1/model-versions/{id}"),
            json!({"version":version}),
        )?;
    }
    for job in jobs {
        let id = job["job_id"]
            .as_str()
            .ok_or_else(|| io::Error::other("job_id"))?;
        let result = results
            .iter()
            .find(|r| r["job_id"] == id)
            .ok_or_else(|| io::Error::other("missing pilot result"))?;
        insert(
            format!("/api/v1/jobs/{id}"),
            json!({"job":job,"result":result["result"]}),
        )?;
    }
    Ok(routes)
}

pub(super) fn setup(app: &mut tauri::App) -> Result<(), Box<dyn Error>> {
    let seed = app
        .path()
        .resolve("pilot/project.json", BaseDirectory::Resource)?;
    let routes = catalog(&serde_json::from_slice(&fs::read(seed)?)?)?;
    WebviewWindowBuilder::new(app, "lab-review", WebviewUrl::App("index.html".into()))
        .title(format!(
            "Kyuubiki Workbench Lab RC1 | {} | Offline",
            app.package_info().version
        ))
        .inner_size(1440., 920.)
        .min_inner_size(860., 600.)
        .on_navigation(|url| matches!((url.scheme(), url.host_str()), ("tauri", Some("localhost"))))
        .on_web_resource_request(move |req, res| {
            let path = req.uri().path();
            if !path.starts_with("/api/") {
                return;
            }
            let (status, body): (u16, Cow<'static, [u8]>) =
                match (req.method().as_str(), routes.get(path)) {
                    ("GET", Some(body)) => (200, Cow::Owned(body.clone())),
                    ("GET", None) => (404, Cow::Borrowed(br#"{"error":"not in offline catalog"}"#)),
                    _ => (405, Cow::Borrowed(br#"{"error":"read-only lab catalog"}"#)),
                };
            *res = tauri::http::Response::builder()
                .status(status)
                .header("Content-Type", "application/json")
                .header("Cache-Control", "no-store")
                .body(body)
                .expect("static response headers");
        })
        .on_download(|_, event| match event {
            DownloadEvent::Requested { url, destination } => {
                url.scheme() == "blob" && destination.extension().is_some_and(|e| e == "kyuubiki")
            }
            DownloadEvent::Finished { .. } => true,
            _ => false,
        })
        .build()?;
    Ok(())
}
