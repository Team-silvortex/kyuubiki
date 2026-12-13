//! Append-only local journal. Nothing is charged until a complete observation
//! is published. Recovery runs the planner, never trusts a stored balance.
use super::baseline::{BaselineGate, BaselineReceipt, BaselineSubmission, BaselineVerdict};
use super::batch::{MAX_RESTARTS, RemountSubmission};
use super::supplement::{SupplementPlan, SupplementSubmission};
use super::{
    ReadingSource, ResourceRequest, ResultOf, SequenceAction, SequenceReading, SequenceReport,
    SequentialStudy,
};
use crate::cantilever::journal;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicUsize, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

const SCHEMA: &str = "kyuubiki.cantilever-sequence/v1";
const PLAN: &str = "sequence.json";

#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ManualSetup {
    /// Measured thickness in thin, thick order, not the target dimensions.
    pub thickness_mm: [f64; 2],
    pub force_error_n: f64,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    schema: String,
    id: String,
    sensor_nm: u32,
    input: ResourceRequest,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SequenceSubmission {
    /// Identifies this particular plan and the entire committed prefix.
    pub revision: String,
    pub action: SequenceAction,
    /// Required for manual input. Simulated replay must not override the archive.
    pub reading: Option<SequenceReading>,
}

#[derive(Debug, Serialize)]
pub struct SequenceCheckpoint {
    pub revision: String,
    pub input: ResourceRequest,
    pub report: SequenceReport,
    /// When present, report.next is a preview, not an authorized acquisition.
    pub baseline: Option<BaselineGate>,
    pub checks: Vec<BaselineReceipt>,
}

// Keep v1 measurement entries byte-compatible; checks share the same
// ordering and compare-and-publish slot as acquisitions.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum SequenceEvent {
    Supplement(SupplementSubmission),
    Check(BaselineSubmission),
    Remount(RemountSubmission),
    Measurement(SequenceSubmission),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record<T> {
    data: T,
    sha256: String,
}

fn digest<T: Serialize>(value: &T) -> ResultOf<String> {
    Ok(format!("{:x}", Sha256::digest(serde_json::to_vec(value)?)))
}

fn unique_id() -> ResultOf<String> {
    static SEQUENCE: AtomicUsize = AtomicUsize::new(0);
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    Ok(format!(
        "{}-{now}-{}",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ))
}

fn write<T: Serialize>(dir: &Path, name: &str, data: &T) -> ResultOf<String> {
    let sha256 = digest(data)?;
    let record = serde_json::to_value(Record {
        data,
        sha256: sha256.clone(),
    })?;
    // A crash may leave a partial staging file. Never promote or reuse it.
    let pending = dir.join(format!(".{name}.{}.pending", unique_id()?));
    journal::publish(dir, name, &record, &pending)?;
    Ok(sha256)
}

fn read<T: Serialize + DeserializeOwned>(path: &Path) -> ResultOf<Record<T>> {
    let (value, _) = journal::read(path)?;
    let record: Record<T> = serde_json::from_value(value)?;
    if record.sha256 != digest(&record.data)? {
        return Err("sequence record checksum mismatch".into());
    }
    Ok(record)
}

fn step_name(n: usize) -> String {
    format!("step-{n:02}.json")
}

struct Session {
    input: ResourceRequest,
    revision: String,
    study: SequentialStudy,
    checks: Vec<BaselineReceipt>,
}

impl Session {
    fn apply(&mut self, event: &SequenceEvent) -> ResultOf<()> {
        let entry = match event {
            SequenceEvent::Supplement(e) => {
                if e.revision != self.revision {
                    return Err("stale supplemental plan".into());
                }
                return self.study.supplement(e);
            }
            SequenceEvent::Remount(e) => {
                if e.revision != self.revision {
                    return Err("stale remount".into());
                }
                return self.study.restart(&self.checks, e);
            }
            SequenceEvent::Check(c) => {
                if c.revision != self.revision {
                    return Err("stale baseline check".into());
                }
                return self.study.recheck(&mut self.checks, c);
            }
            SequenceEvent::Measurement(e) => e,
        };
        if self.checks.last().is_some_and(|c| {
            c.after_step == self.study.report.history.len()
                && c.verdict != BaselineVerdict::Compatible
        }) {
            return Err("unresolved mount check".into());
        }
        let a = entry.action;
        if entry.revision != self.revision || self.study.report.next != Some(a) {
            return Err("sequence changed or step is out of order; reopen the journal".into());
        }
        let reading = match (self.input.specimens[0].source, entry.reading) {
            (ReadingSource::Simulation, None) => self.input.simulated_pair(a)?,
            (ReadingSource::Manual, Some(pair)) => pair,
            _ => return Err("reading does not match the session source".into()),
        };
        self.study.observe(a, reading)
    }

    fn checkpoint(self, interrupted: bool) -> SequenceCheckpoint {
        SequenceCheckpoint {
            baseline: if interrupted {
                self.study.baseline_gate(&self.checks)
            } else {
                None
            },
            checks: self.checks,
            revision: self.revision,
            input: self.input,
            report: self.study.report,
        }
    }

    fn recover(dir: &Path) -> ResultOf<Self> {
        let Record { data: plan, sha256 } = read::<Plan>(&dir.join(PLAN))?;
        if plan.schema != SCHEMA || plan.id.is_empty() {
            return Err("not a supported sequence journal".into());
        }
        let mut session = Self {
            study: plan.input.sequence(plan.sensor_nm)?,
            input: plan.input,
            revision: sha256,
            checks: Vec::new(),
        };
        // At most 12 measurements per specimen batch and 64 checks. Counting
        // published names first also detects a missing intermediate receipt.
        let mut count = 0;
        for entry in fs::read_dir(dir)? {
            let name = entry?.file_name();
            let name = name.to_string_lossy();
            if name.starts_with("step-") {
                count += 1;
                if count > 12 * (2 + MAX_RESTARTS) + 64 {
                    return Err("too many sequence records".into());
                }
            }
        }
        for n in 1..=count {
            let record = read::<SequenceEvent>(&dir.join(step_name(n)))?;
            session.apply(&record.data)?;
            session.revision = record.sha256;
        }
        Ok(session)
    }
}

impl SequenceCheckpoint {
    /// Create a fresh directory. Supplying metrology starts a blank manual
    /// log using just the template layout, never the template displacements.
    pub fn create(
        dir: &Path,
        mut input: ResourceRequest,
        sensor_nm: u32,
        manual: Option<ManualSetup>,
    ) -> ResultOf<Self> {
        if let Some(settings) = manual {
            for (s, t) in input.specimens.iter_mut().zip(settings.thickness_mm) {
                s.source = ReadingSource::Manual;
                s.thickness_mm = t;
                s.force_error_n = settings.force_error_n;
                for row in &mut s.spans {
                    row.loads_n = [0.; 3];
                    row.tips_um = [0.; 3];
                    row.probe_um = [0.; 3];
                }
            }
        } else if input.specimens[0].source != ReadingSource::Simulation {
            return Err("supply a manual setup or use a simulated pair".into());
        }
        let study = input.sequence(sensor_nm)?;
        let plan = Plan {
            schema: SCHEMA.into(),
            id: unique_id()?,
            sensor_nm,
            input,
        };
        fs::create_dir(dir)?;
        let revision = write(dir, PLAN, &plan)?;
        #[cfg(unix)]
        fs::File::open(
            dir.parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new(".")),
        )?
        .sync_all()?;
        Ok(Self {
            revision,
            input: plan.input,
            report: study.report,
            baseline: None,
            checks: Vec::new(),
        })
    }

    pub fn reopen(dir: &Path) -> ResultOf<Self> {
        Ok(Session::recover(dir)?.checkpoint(true))
    }

    /// One compare-and-append. Two concurrent writers can never publish
    /// different observations at the same index. Reopen on an ambiguous I/O error.
    pub fn append(dir: &Path, entry: SequenceSubmission) -> ResultOf<Self> {
        SequenceWriter::new(dir).submit(SequenceEvent::Measurement(entry))
    }
}

/// Keep one writer per continuous mounting session. Dropping it loses only
/// the permission to continue a partial mount, never the measurements.
pub struct SequenceWriter {
    dir: PathBuf,
    live: Option<String>,
}

impl SequenceWriter {
    pub fn new(dir: &Path) -> Self {
        Self {
            dir: dir.to_owned(),
            live: None,
        }
    }

    /// Preview only. Do not consume funding or release a pending mount check.
    pub fn plan_supplement(
        &self,
        revision: &str,
        upgrade: Option<super::SensorQuote>,
    ) -> ResultOf<SupplementPlan> {
        self.preview(revision, upgrade, None)
    }

    /// Compare the same options under explicit future-station perturbations.
    /// Existing measurement uncertainties and the stored budget are unchanged.
    pub fn plan_robust_supplement(
        &self,
        revision: &str,
        upgrade: Option<super::SensorQuote>,
        stress: super::stress::SupplementStress,
    ) -> ResultOf<SupplementPlan> {
        self.preview(revision, upgrade, Some(stress))
    }

    fn preview(
        &self,
        revision: &str,
        upgrade: Option<super::SensorQuote>,
        stress: Option<super::stress::SupplementStress>,
    ) -> ResultOf<SupplementPlan> {
        let session = Session::recover(&self.dir)?;
        if session.revision != revision {
            return Err("reopen the changed sequence before planning".into());
        }
        session
            .study
            .plan_supplement(session.revision, upgrade, stress)
    }

    pub fn submit(&mut self, event: SequenceEvent) -> ResultOf<SequenceCheckpoint> {
        let mut session = Session::recover(&self.dir)?;
        let interrupted = self.live.as_ref() != Some(&session.revision);
        let pending = interrupted && session.study.baseline_gate(&session.checks).is_some();
        let recovery = matches!(event, SequenceEvent::Check(_) | SequenceEvent::Remount(_));
        if pending != recovery {
            return Err("expected the pending acquisition or mount check; reopen to review".into());
        }
        session.apply(&event)?;
        let count = session.study.report.history.len() + session.checks.len();
        session.revision = write(&self.dir, &step_name(count), &event)?;
        let blocked = matches!(event, SequenceEvent::Check(_))
            && session
                .checks
                .last()
                .is_some_and(|c| c.verdict != BaselineVerdict::Compatible);
        self.live = (!blocked).then(|| session.revision.clone());
        Ok(session.checkpoint(blocked))
    }
}
