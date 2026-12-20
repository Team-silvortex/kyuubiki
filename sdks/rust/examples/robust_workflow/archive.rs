//! Journal for a single trusted local run. A fresh exclusive intent always
//! precedes a POST. An interrupted read can be repeated; an ambiguous POST cannot.
use super::{problem, read, save};
use kyuubiki_headless_sdk::{
    ControlPlaneClient, SdkResult,
    workflow_optimization::{Batch, Plan},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    fs::{self, File},
    io::{BufReader, BufWriter, Read, Write},
    path::{Path, PathBuf},
};

pub(super) fn check_plan(plan: &Plan, dir: &Path) -> SdkResult<HashSet<std::ffi::OsString>> {
    for (name, expected) in [
        ("program", serde_json::to_vec(plan.program())?),
        ("preview", serde_json::to_vec(plan.preview())?),
    ] {
        if read(&dir.join(format!("{name}.json")), expected.len())? != expected {
            return Err(problem(
                "archived program/preview differs from approved plan",
            ));
        }
    }
    let batches = dir.join("batches");
    let mut files = HashSet::new();
    for entry in fs::read_dir(&batches)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            return Err(problem("expected regular batch files"));
        }
        files.insert(entry.file_name());
    }
    Ok(files)
}

pub(super) fn check_archive(plan: &Plan, dir: &Path, offline: bool) -> SdkResult<()> {
    if dir.join("distinct-window.json").try_exists()? {
        return Err(problem("use the matching distinct replay mode"));
    }
    let mut files = check_plan(plan, dir)?;
    // A missing prefix must never be mistaken for permission to post new work.
    let mut gap = false;
    for key in plan.workflow_ids() {
        for suffix in ["intent", "job", "response"] {
            let expected = format!("{key}.{suffix}.json");
            if files.remove(std::ffi::OsStr::new(&expected)) {
                if gap {
                    return Err(problem("gap in archived batch sequence"));
                }
            } else if offline {
                return Err(problem("incomplete archived batch"));
            } else {
                gap = true;
            }
        }
    }
    if !files.is_empty() {
        return Err(problem("unexpected files in batch directory"));
    }
    Ok(())
}

pub(super) fn execute(
    batch: &Batch,
    dir: &Path,
    client: Option<&ControlPlaneClient>,
) -> SdkResult<Value> {
    let file = |suffix: &str| dir.join(format!("{}.{suffix}.json", batch.graph.id));
    let intent = file("intent");
    let job = file("job");
    let reply = file("response");
    let hash = batch.sha256()?;
    if intent.try_exists()? {
        let expected: String = serde_json::from_slice(&read(&intent, 512)?)?;
        if expected != hash {
            return Err(problem("stored batch differs from the compiled graph"));
        }
        if !job.try_exists()? {
            return Err(problem(&format!(
                "{}: ambiguous submission; reconcile before retrying",
                batch.graph.id
            )));
        }
        let id: String = serde_json::from_slice(&read(&job, 512)?)?;
        if !reply.try_exists()? {
            let client = client.ok_or_else(|| problem("missing archived reply"))?;
            let mut value = batch.poll(client, &id)?;
            value.sort_all_objects();
            save(&reply, &value)?;
            return Ok(value);
        }
        let raw = read(&reply, 32 * 1024 * 1024)?;
        let mut value: Value = serde_json::from_slice(&raw)?;
        value.sort_all_objects();
        if serde_json::to_vec(&value)? != raw {
            return Err(problem("reply is not a canonical archived record"));
        }
        if value["job"]["job_id"] != id {
            return Err(problem("job ID changed during replay"));
        }
        return Ok(value);
    }
    let client = client.ok_or_else(|| problem("missing archived batch"))?;
    save(&intent, &hash)?;
    let mut value = batch.submit(client, |id| save(&job, &id))?;
    value.sort_all_objects();
    save(&reply, &value)?;
    Ok(value)
}

pub(super) enum Trace {
    Write(BufWriter<File>, PathBuf),
    Check(BufReader<File>),
}

impl Trace {
    pub(super) fn open(dir: &Path, offline: bool) -> SdkResult<Self> {
        let final_path = dir.join("observations.jsonl");
        if offline || final_path.try_exists()? {
            return Ok(Self::Check(BufReader::new(File::open(final_path)?)));
        }
        // Interrupted partial files are not evidence. Regenerate from job receipts.
        let tmp = dir.join(format!("observations.{}.partial", std::process::id()));
        Ok(Self::Write(BufWriter::new(File::create_new(&tmp)?), tmp))
    }

    pub(super) fn row(&mut self, sample: &impl Serialize) -> SdkResult<()> {
        match self {
            Self::Write(w, _) => {
                serde_json::to_writer(&mut *w, sample)?;
                writeln!(w)?;
            }
            Self::Check(r) => {
                let mut expected = serde_json::to_vec(sample)?;
                expected.push(b'\n');
                let mut bytes = vec![0; expected.len()];
                r.read_exact(&mut bytes)?;
                if bytes != expected {
                    return Err(problem("observation differs from batch replay"));
                }
            }
        }
        Ok(())
    }

    pub(super) fn finish(self, dir: &Path) -> SdkResult<()> {
        match self {
            Self::Write(mut w, path) => {
                w.flush()?;
                w.get_ref().sync_all()?;
                drop(w);
                let final_path = dir.join("observations.jsonl");
                if final_path.try_exists()? {
                    return Err(problem("another run produced observations"));
                }
                fs::rename(path, final_path)?;
            }
            Self::Check(mut r) => {
                if r.read(&mut [0u8; 1])? != 0 {
                    return Err(problem("extra observation after final sample"));
                }
            }
        }
        Ok(())
    }
}
