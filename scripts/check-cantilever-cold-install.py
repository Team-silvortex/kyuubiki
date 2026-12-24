"""Cold-install a reviewed pilot payload, run six cases, and retain only compact evidence."""
import argparse
import ctypes
import gzip
import hashlib
import importlib.util
import json
import platform
import re
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
PINS = ROOT / "config/lab-cantilever-runtime-candidates.json"
MANIFEST = Path("manifests/runtime-payload.json")
AGENT = Path("bin/kyuubiki-cli")
INSTALLER = Path("bin/kyuubiki-installer")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def sha(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def host():
    os_name = {"Darwin": "macos", "Linux": "linux"}.get(platform.system())
    arch = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "x86_64"}.get(platform.machine())
    require(os_name and arch, "unsupported test host")
    return os_name, arch


def reviewed_pin(key, replay_version=None):
    pins = json.loads(PINS.read_bytes())
    require(pins["schema_version"] == "kyuubiki.lab-runtime-candidates/v2", "wrong pin format")
    active = pins["candidates"].get(key)
    if replay_version is not None and (not active or active["version"] != replay_version):
        old = pins["replay_only"].get(replay_version, {}).get(key)
        require(old is not None and old["version"] == replay_version, "no reviewed candidate for replay")
        return old
    require(active is not None, f"no reviewed candidate for {key}; refusing to derive a pin at runtime")
    for field in ("manifest_sha256", "sdk_example_sha256", "sdk_definition_sha256"):
        require(re.fullmatch("[a-f0-9]{64}", active.get(field, "")), f"missing candidate {field}")
    return active


def reviewed_payload(root, pin, os_name):
    manifest = root / MANIFEST
    require(sha(manifest) == pin["manifest_sha256"], "candidate manifest differs from the reviewed pin")
    data = json.loads(manifest.read_bytes())
    require(data["schema_version"] == "kyuubiki.runtime-payload/v1" and
            data["version"] == pin["version"] and data["platform"] == os_name, "wrong runtime candidate")
    hashes = {}
    for relative in (AGENT, INSTALLER):
        rows = [f for f in data["files"] if f["path"] == relative.as_posix()]
        path = root / relative
        require(len(rows) == 1 and rows[0]["executable"] is True and path.resolve() == path
                and sha(path) == rows[0]["sha256"], f"unverified candidate executable: {relative}")
        hashes[relative.as_posix()] = rows[0]["sha256"]
    return hashes


def image_path(pid, os_name):
    if os_name == "linux":
        return Path(f"/proc/{pid}/exe").resolve(strict=True)
    # Ask the kernel about this child rather than trusting argv[0], PATH or ps output.
    lookup = ctypes.CDLL("/usr/lib/libproc.dylib").proc_pidpath
    lookup.argtypes = [ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32]
    lookup.restype = ctypes.c_int
    buf = ctypes.create_string_buffer(4096)
    require(lookup(pid, buf, len(buf)) > 0, "cannot identify the running Agent image")
    return Path(buf.value.decode()).resolve(strict=True)


def verify_child(child, binary, os_name, expected):
    require(child.poll() is None, "test Agent exited before identity verification")
    image = image_path(child.pid, os_name)
    require(image == binary, "running Agent is outside the cold installation")
    # On Linux, read the kernel's executable reference even if a path has been replaced.
    digest = sha(Path(f"/proc/{child.pid}/exe") if os_name == "linux" else image)
    require(digest == expected, "running Agent differs from cold installation")
    return {"pid": child.pid, "image_in_runtime": AGENT.as_posix(), "sha256": digest,
            "source": "proc_pidpath" if os_name == "macos" else "proc_pid_exe"}


def evidence(run, name, version, definition):
    spec = importlib.util.spec_from_file_location("pilot_audit", ROOT / "scripts/compare-cantilever-pilot.py")
    audit = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(audit)
    manifest, digest, _ = audit.run(run)  # Checks all input/result digests and physical models.
    require(manifest["agent_id"] == name and manifest["sdk_version"] == version and
            manifest["definition_sha256"] == definition,
            "unexpected Agent, SDK version or study definition")
    require(manifest["passed"] is True and all(r["check"]["passed"] is True and
            set(r["check"]["mechanics"]) == set(audit.FIELD_UNITS) and
            all(m["passed"] is True for m in r["check"]["mechanics"].values()) for r in manifest["rows"]),
            "six-case pilot did not pass")
    return {"run_id": manifest["run_id"], "agent_id": name, "predictions_sha256": digest,
            "job_ids": [r["job_id"] for r in manifest["rows"]]}


def verify_nominal_receipts(run):
    manifest = json.loads((run / "predictions.json").read_bytes())
    intent = json.loads((run / "run-intent.json").read_bytes())
    header = ("agent_id", "run_id", "sdk_version", "definition_sha256", "method", "tip_limit_rule")
    require(intent == {"schema": "kyuubiki.cantilever-attempt/v1", **{k: manifest[k] for k in header}},
            "foreign attempt header")
    for row in manifest["rows"]:
        receipt = json.loads((run / (row["case"] + "-receipt.json")).read_bytes())
        require(row["agent_id"] == intent["agent_id"] and receipt == row, "foreign nominal receipt")


def verify_capture(out):
    r = json.loads((out/"cold-install.json").read_bytes())
    require(r["schema_version"] == "kyuubiki.lab-cold-install/v1", "unexpected evidence schema")
    pin = reviewed_pin(r["platform"], r["version"])
    require(r["scope"] == pin["distribution"], "mismatched distribution scope")
    # Historical captures kept their installation identity but did not pin the SDK.
    for field in ("sdk_definition_sha256", "sdk_example_sha256"):
        if field in pin:
            require(r[field] == pin[field], f"wrong reviewed {field}")
    with gzip.open(out/"runtime-payload.json.gz", "rb") as f:
        raw = f.read(4*1024*1024 + 1)
    require(len(raw) <= 4*1024*1024 and
            hashlib.sha256(raw).hexdigest() == r["manifest_sha256"] == pin["manifest_sha256"],
            "capture manifest is not the reviewed candidate")
    payload = json.loads(raw)
    system = r["platform"].split("-")[0]
    a = r["cold_activation"]
    require(a["schema_version"] == "kyuubiki.runtime-activation/v1" and a["generation"] == 1 and
            a["previous_version"] is None and a["relative_path"] == "versions/"+pin["version"] and
            a["platform"] == system == payload["platform"] and
            r["version"] == a["version"] == payload["version"] == pin["version"], "not a matching cold activation")
    expected = {f["path"]: f["sha256"] for f in payload["files"]
                if f["executable"] is True and f["path"] in (AGENT.as_posix(), INSTALLER.as_posix())}
    p = r["process_before"]
    require(r["verified_executables"] == expected and len(expected) == 2 and
            p == r["process_after"] and type(p["pid"]) is int and p["pid"] > 0 and
            p["image_in_runtime"] == AGENT.as_posix() and p["sha256"] == expected[AGENT.as_posix()] and
            p["source"] == {"macos": "proc_pidpath", "linux": "proc_pid_exe"}[system],
            "wrong installed executable or process observation")
    summary = evidence(out/"run", r["agent_id"], r["version"], r["sdk_definition_sha256"])
    require(all(r[k] == v for k, v in summary.items()), "capture does not match the original six jobs")
    if "sdk_example_sha256" in pin:
        verify_nominal_receipts(out / "run")
    return r


def qualify(payload, pilot, out, interruptions=False):
    os_name, arch = host()
    key = os_name + "-" + arch
    pin = reviewed_pin(key)
    expected = reviewed_payload(payload, pin, os_name)
    version = pin["version"]
    require(re.fullmatch(r"\d+\.\d+\.\d+", version), "invalid candidate version")
    require(pilot.is_file(), "build the cantilever_lab_pilot SDK example first")
    sdk_digest = sha(pilot)
    definition = sha(ROOT / "sdks/rust/src/cantilever.rs")
    require(sdk_digest == pin["sdk_example_sha256"] and definition == pin["sdk_definition_sha256"],
            "pilot binary or study definition differs from reviewed pin")
    out.mkdir()  # Never overwrite a previous run.
    with tempfile.TemporaryDirectory(prefix="kyuubiki-cold-install-") as tmp:
        home = Path(tmp).resolve() / "home"
        home.mkdir()
        scratch = home / "tmp"
        scratch.mkdir()
        env = {"HOME": str(home), "TMPDIR": str(scratch), "PATH": "/usr/bin:/bin",
               "LANG": "C", **{"XDG_"+key+"_HOME": str(home/key.lower()) for key in ("CONFIG","STATE","DATA","CACHE")}}
        base = home / ("Library/Application Support" if os_name == "macos" else "config")
        store = base / "kyuubiki/runtime"
        require(not store.exists(), "cold install requires an empty runtime store")
        subprocess.run([payload/INSTALLER, "install-runtime-payload", payload], cwd=home, env=env, check=True, timeout=120)
        records = list((store/"activations").glob("*.json"))
        require(len(records) == 1, "expected a single fresh activation")
        activation = json.loads(records[0].read_bytes())
        require(activation["schema_version"] == "kyuubiki.runtime-activation/v1" and
                activation["generation"] == 1 and activation["version"] == version and activation["platform"] == os_name and
                activation["previous_version"] is None and activation["relative_path"] == "versions/"+version,
                "unexpected fresh activation")
        installed = store / activation["relative_path"]
        binary = installed/AGENT
        require(binary.resolve() == binary and reviewed_payload(installed, pin, os_name) == expected,
                "installed payload does not match candidate")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        name = "lab-cold-" + uuid4().hex
        agent_env = dict(env)
        if interruptions:
            agent_env.update(KYUUBIKI_AGENT_FAULT_INJECTION_HOLD_FILE=str(home/"pilot-hold"),
                             KYUUBIKI_AGENT_FAULT_INJECTION_HOLD_METHOD="solve_beam_1d")
        child = subprocess.Popen([binary, "agent", "--host", "127.0.0.1", "--port", str(port), "--agent-id", name],
                                 cwd=home, env=agent_env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(100):
                require(child.poll() is None, "isolated Agent exited during startup")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                        break
                except OSError:
                    time.sleep(0.05)
            else:
                raise RuntimeError("isolated Agent did not become ready")
            before = verify_child(child, binary, os_name, expected[AGENT.as_posix()])
            subprocess.run([pilot, f"127.0.0.1:{port}", name, out/"run"], cwd=home, env=env, check=True, timeout=90)
            after = verify_child(child, binary, os_name, expected[AGENT.as_posix()])
            require(sha(pilot) == sdk_digest, "pilot binary changed during the trial")
            result = evidence(out/"run", name, version, definition)
            raw = (installed/MANIFEST).read_bytes()
            require(hashlib.sha256(raw).hexdigest() == pin["manifest_sha256"], "installed manifest changed")
            with (out/"runtime-payload.json.gz").open("xb") as f:
                f.write(gzip.compress(raw, mtime=0))
            if interruptions:
                from lib.cantilever_interruption import drills, emit
                recovery = drills(out, pilot, child, port, name, binary, home, env,
                                  lambda process: verify_child(process, binary, os_name, expected[AGENT.as_posix()]))
                require(sha(pilot) == sdk_digest, "pilot binary changed during interruptions")
                emit(out/"interruptions.json", {"schema":"kyuubiki.lab-interruption/v1","agent_id":name,
                     "manifest_sha256":pin["manifest_sha256"], "baseline_run_id":result["run_id"], **recovery})
        finally:
            if child.poll() is None:
                child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
    report = {"schema_version": "kyuubiki.lab-cold-install/v1", "platform": key, "version": version,
              "scope": pin["distribution"], "manifest_sha256": pin["manifest_sha256"],
              "verified_executables": expected, "process_before": before, "process_after": after,
              "cold_activation": activation, "sdk_example_sha256": sdk_digest,
              "sdk_definition_sha256": definition, **result}
    with (out/"cold-install.json").open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2, allow_nan=False)
        f.write("\n")
    return verify_capture(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    run = actions.add_parser("run", help="install into an empty temporary HOME and execute the pilot")
    run.add_argument("--interruptions", action="store_true", help="also exercise reply loss and stop disposable child processes")
    for arg in ("payload", "sdk_example", "new_evidence_dir"):
        run.add_argument(arg, type=Path)
    replay = actions.add_parser("verify", help="replay the retained evidence without executing any binary")
    replay.add_argument("evidence_dir", type=Path)
    replay.add_argument("--interruptions", action="store_true", help="also require all three interruption records")
    args = parser.parse_args()
    result = (verify_capture(args.evidence_dir) if args.action == "verify" else
              qualify(args.payload.resolve(), args.sdk_example.resolve(), args.new_evidence_dir.resolve(), args.interruptions))
    if args.interruptions:
        from lib.cantilever_interruption import verify_drills
        verify_drills(args.evidence_dir if args.action == "verify" else args.new_evidence_dir, result)
    print(f"{args.action}: {result['platform']} {result['version']}: {result['run_id']} verified.")
