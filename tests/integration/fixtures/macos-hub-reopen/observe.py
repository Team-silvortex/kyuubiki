"""Read only synthetic data on the CI runner. Never seed or repair a bookmark."""
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

assert Path("/tmp/kyuubiki-hosted-qualification/hosted-only").is_file()
home = Path.home() / "Library"
roots = [home / top / "com.kyuubiki.hub" for top in ["WebKit", "Application Support", "Containers", "Caches"]]
keys = ["kyuubiki.hub.workloads.v1", "kyuubiki.hub.workloadRecovery.v1"]
rows = []
for root in roots:
    for path in root.rglob("*.sqlite3"):
        if "localstorage" not in path.name.lower():
            continue
        with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True) as db:
            for key, value in db.execute("SELECT key,value FROM ItemTable WHERE key IN (?,?)", keys):
                if isinstance(value, bytes):
                    value = value.decode("utf-16-le" if b"\0" in value else "utf-8")
                records = json.loads(value)
                ids = [r.get("projectId") if isinstance(r, dict) else [r[0], r[-1]] for r in records]
                rows.append([key, ids])
print("DISK", sys.argv[1], json.dumps(rows), flush=True)
base = Path("/tmp/kyuubiki-hosted-qualification")
expected = "needed" if any((base / flag).is_file() for flag in ("before-services", "inflight-services")) else "visited"
if (len(rows) == 2 and dict(rows).get(keys[1]) == [["qual-beam", expected]]
        and sorted(dict(rows).get(keys[0], [])) == ["qual-beam", "qual-other"]):
    (base / (sys.argv[1] + ".disk-match")).touch()
state = home / "Application Support/kyuubiki"
for ledger in ["hub", "installer"]:
    path = state / (ledger + "-guarded-mutations.jsonl")
    if path.exists() and path.stat().st_size:
        raise SystemExit("unexpected guarded mutation in " + ledger)
for port in (5001, 5002):
    check = subprocess.run(["/usr/sbin/lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN"],
                           capture_output=True, text=True)
    if check.returncode != 1 or check.stderr.strip() or check.stdout.strip():
        raise SystemExit(f"unexpected Agent listener or inconclusive check: port {port}")
print("SERVICE AUDIT: no guarded mutations or Agent listeners at " + sys.argv[1], flush=True)
