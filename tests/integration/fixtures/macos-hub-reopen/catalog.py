"""Disposable hosted Mac only. No production catalog, file, account or runtime."""
import json
import os
import signal
import subprocess
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread

from inflight import kill_before_receipt

if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("RUNNER_OS") != "macOS":
    raise SystemExit("requires a disposable hosted macOS runner")

base = Path("/tmp/kyuubiki-hosted-qualification")
if not (base / "hosted-only").exists():
    raise SystemExit("missing qualification directory")
project = base / "qual-beam.json"
name, pid = "Cantilever", "qual-beam"
project.write_text(json.dumps({"project_schema_version": "kyuubiki.project/v2",
    "project": {"project_id": pid, "name": name}, "models": [], "model_versions": [], "jobs": [], "results": []}))
workloads = [{"label": name, "project_id": "qual-other"}, {"label": name, "project_id": pid, "bundle_path": str(project)}]


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        if project_case and project_case.serve(self):
            return
        if self.server.server_port == 4000:
            self.reply("application/json", json.dumps({"schema_version": "kyuubiki.workload-catalog/v1", "workloads": workloads}))
        elif self.path == "/ready":
            self.reply("text/plain", "yes" if (base / "resume-ready").exists() else "no")
        elif self.path == "/selected/qual-beam":
            (base / "qual-selected").touch()
            self.reply("text/plain", "ok")
        else:
            self.reply("text/html", """<!doctype html><title>Fixture editor</title><p>Fixture editor</p><script>
            onmessage = async e => {
              if (e.source !== parent || e.data?.type !== 'kyuubiki:open-existing-project/v1' || !e.ports[0]) return;
              const ready = await (await fetch('/ready', {cache:'no-store'})).text() === 'yes';
              if (e.data.probe) e.ports[0].postMessage(ready ? {ready:true} : {ready:false, reason:'catalog_unavailable'});
              else if (ready && e.data.projectId === 'qual-beam') {
                await fetch('/selected/qual-beam'); e.ports[0].postMessage({selected:'qual-beam'});
              } else e.ports[0].postMessage({selected:null,reason:'project_not_found'});
            };</script>""")

    def reply(self, kind, body, status=200):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body.encode() if isinstance(body, str) else body)

    def do_POST(self):
        if project_case:
            (base / "unexpected-write").touch()
        self.send_error(405)

    do_DELETE = do_PUT = do_PATCH = do_POST


catalog = ThreadingHTTPServer(("127.0.0.1", 4000), Fixture)
editor = ThreadingHTTPServer(("127.0.0.1", 3000), Fixture)


def installed_pids():
    # Exact paths in this disposable runner's per-user installation, never process-name matches.
    paths = {str(Path.home() / f"Applications/Kyuubiki {app}.app/Contents/MacOS/kyuubiki-{app.lower()}-gui"): app
             for app in ("Hub", "Installer", "Workbench")}
    rows = subprocess.check_output(["/bin/ps", "-axo", "pid=,uid=,comm="], text=True)
    found = {}
    for row in rows.splitlines():
        fields = row.split(None, 2)
        if len(fields) == 3 and fields[1] == str(os.getuid()) and fields[2] in paths:
            app = paths[fields[2]]
            if app in found:
                raise RuntimeError(f"ambiguous installed {app} PID")
            found[app] = int(fields[0])
    return found


def observe_checkpoints():
    while not (original := installed_pids().get("Hub")):
        time.sleep(0.2)
    if project_case:
        project_case.checkpoint(original)
    elif (base / "inflight-services").is_file():
        kill_before_receipt(base, original, installed_pids)
    elif (base / "sigkill-mode").is_file():
        before_services = (base / "before-services").exists()
        required = {"Hub", "Workbench"} if before_services else {"Hub", "Workbench", "Installer"}
        while True:
            apps = installed_pids()
            if apps.get("Hub") != original:
                raise RuntimeError("original Hub exited before SIGKILL")
            if before_services and "Installer" in apps:
                raise RuntimeError("Installer opened before explicit services check")
            if apps.keys() == required:
                (base / "peers-visible.done").touch()
                break
            time.sleep(0.1)
        # XCTest closes the expected peers only after it sees the control for this stage.
        while (apps := installed_pids()) != {"Hub": original}:
            if apps.get("Hub") != original:
                raise RuntimeError("refusing to signal a replacement Hub")
            if before_services and "Installer" in apps:
                raise RuntimeError("unexpected services navigation before SIGKILL")
            time.sleep(0.1)
        os.kill(original, signal.SIGKILL)
        print(f"FAULT: SIGKILL sent to verified installed Hub pid={original}", flush=True)
        (base / f"sigkill-{original}.done").touch()
    for phase in ["after-quit", "after-relaunch"]:
        while ("Hub" in installed_pids()) != (phase == "after-relaunch"):
            time.sleep(0.2)
        if phase == "after-relaunch":
            time.sleep(6)
        result = subprocess.run([sys.executable, str(base / "observe.py"), phase],
                                capture_output=True, text=True, timeout=10)
        print(result.stdout, result.stderr, flush=True)
        if result.returncode != 0:
            return
        if phase == "after-quit":
            (base / "resume-ready").touch()
        (base / (phase + ".done")).touch()


project_case = None
if (base / "inflight-project").is_file():
    from project_resume import ProjectResume
    project_case = ProjectResume(base, installed_pids)
Thread(target=observe_checkpoints, daemon=True).start()
Thread(target=catalog.serve_forever, daemon=True).start()
editor.serve_forever()
