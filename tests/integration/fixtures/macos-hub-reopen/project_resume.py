"""Disposable runner: serve the unchanged compiled editor with a read-only observation script."""
import fcntl
import json
import mimetypes
import os
import signal
import subprocess
import time
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs, urlsplit


class ProjectResume:
    def __init__(self, base, pids):
        self.base, self.pids = base, pids
        self.mail = Path.home() / "Library/Application Support/kyuubiki/desktop-project-handoff-v1.json"
        self.root = Path(os.environ["RUNNER_TEMP"]) / "editor"
        self.guard = Lock()
        self.old = self.ticket = self.workbench = None
        self.replies = []

    def record(self):
        try:
            with self.mail.open("rb") as f:
                fcntl.flock(f, fcntl.LOCK_SH)
                raw = f.read()
            return json.loads(raw) if raw else {}
        except FileNotFoundError:
            return {}

    def wait(self, check, seconds=40):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            value = check()
            if value:
                return value
            time.sleep(.04)
        raise TimeoutError(str(check))

    def checkpoint(self, original):
        self.old = original
        self.wait(lambda: set(self.pids()) == {"Workbench", "Installer", "Hub"}, 120)
        self.wait(lambda: self.pids() == {"Hub": original})
        (self.base / "resume-ready").touch()
        (self.base / "project-ready.done").touch()
        self.wait(lambda: self.ticket, 60)
        def selected():
            r = self.record()
            return r.get("ticket") == self.ticket and r.get("phase") == "selected"
        self.wait(selected, 12)
        peers = self.pids()
        if (peers != {"Hub": original, "Workbench": self.workbench} or
                "T" not in subprocess.check_output(["ps", "-o", "state=", "-p", str(original)], text=True)):
            raise RuntimeError("sender not stopped, or Workbench changed")
        os.kill(original, signal.SIGKILL)
        self.wait(lambda: self.pids().get("Hub") != original)
        print(f"PROJECT FAULT: native selected {self.ticket['projectId']}; killed stopped Hub {original}; "
              f"original Workbench {self.workbench} still running", flush=True)
        (self.base / "project-killed.done").touch()

    def catalog_read(self):
        with self.guard:
            r = self.record()
            if r.get("phase") != "claimed" or r["ticket"]["projectId"] != "qual-beam":
                return
            peers = self.pids()
            if self.ticket is None:
                if peers.get("Hub") != self.old or "Workbench" not in peers:
                    raise RuntimeError("unexpected peers before project read")
                os.kill(self.old, signal.SIGSTOP)
                self.wait(lambda: "T" in subprocess.check_output(
                    ["ps", "-o", "state=", "-p", str(self.old)], text=True), 2)
                self.workbench, self.ticket = peers["Workbench"], r["ticket"]
            elif self.ticket["id"] != r["ticket"]["id"]:
                remaining = self.ticket["expires"] - int(time.time() * 1000)
                if (peers.get("Hub") in (None, self.old) or peers.get("Workbench") != self.workbench
                        or remaining <= 0 or not (self.base / "after-relaunch.done").exists()):
                    raise RuntimeError("new project read did not use the warm peer before expiry")
                print(f"PROJECT RETRY: distinct request, same Workbench, old ticket has {remaining} ms left", flush=True)
                (self.base / "project-retry.done").touch()

    def serve(self, h):
        uri = urlsplit(h.path)
        path = uri.path
        if path == "/api/v1/workloads/catalog":
            return False
        if path.startswith("/api/"):
            key = path.rsplit("/", 1)[-1]
            if key == "projects":
                if not (self.base / "resume-ready").exists():
                    h.reply("application/json", '{"error":"offline"}', 503)
                    return True
                self.catalog_read()
                data = {"projects": [dict(project_id=i, name="Cantilever", models=[],
                    created_at="2026-01-01T00:00:00Z", updated_at="2026-01-01T00:00:00Z")
                    for i in ("qual-other", "qual-beam")]}
            elif key == "health":
                data = {"status": "ok"}
            else:
                data = {"workflows": [], "agents": [], "summary": {}, "operators": [], "modules": [],
                        "results": [], "jobs": [], "versions": [], "models": []}
            h.reply("application/json", json.dumps(data))
        elif path == "/qa/readback":
            q = parse_qs(uri.query)
            row = tuple(q[k][0] for k in ("doc", "before", "after", "target"))
            self.replies.append(row)
            print("EDITOR READBACK:", row, flush=True)
            if len(self.replies) == 2:
                a, b = self.replies
                if (a[0] == b[0] and a[1] != "qual-beam" and b[1] == "qual-beam" and
                        a[2:] == b[2:] == ("qual-beam", "qual-beam")):
                    (self.base / "editor-reused.done").touch()
            h.reply("text/plain", "ok")
        elif path == "/qa/observe.js":
            h.reply("text/javascript", Path("project-observe.js").read_text())
        else:
            file = (self.root / (path.lstrip("/") or "index.html")).resolve()
            if not file.is_relative_to(self.root) or not file.is_file():
                h.send_error(404)
            elif file == self.root / "index.html":
                html = file.read_text().replace("<head>", '<head><script src="/qa/observe.js"></script>', 1)
                h.reply("text/html", html)
            else:
                h.reply(mimetypes.guess_type(str(file))[0] or "application/octet-stream", file.read_bytes())
        return True
