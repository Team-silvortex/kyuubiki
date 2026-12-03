"""Bounded loopback fixture for two specific nominal beam cases on a disposable Agent."""
import hashlib
import json
import signal
import socket
import struct
import subprocess
import time


def require(ok, message):
    if not ok:
        raise ValueError(message)


def emit(path, value):
    with path.open("x", encoding="utf-8") as f:
        json.dump(value, f, indent=2, allow_nan=False)
        f.write("\n")


def exact(sock, n):
    out = bytearray()
    while len(out) < n:
        chunk = sock.recv(n-len(out))
        if not chunk:
            raise EOFError("incomplete pilot frame")
        out.extend(chunk)
    return bytes(out)


def frame(sock):
    header = exact(sock, 4)
    n, = struct.unpack(">I", header)
    require(0 < n <= 1024*1024, "not a pilot frame")
    raw = exact(sock, n)
    return header + raw, json.loads(raw)


def inspect(pilot, directory, env):
    p = subprocess.run([pilot, "--inspect", directory], cwd=directory, env=env,
                       capture_output=True, timeout=10)
    require(p.returncode == 2, f"expected incomplete inspection: {p.stderr!r}")
    report = json.loads(p.stdout)
    require(report["status"] == "incomplete" and [c["state"] for c in report["cases"]] ==
            ["verified", "outcome_unknown", *(["not_started"]*4)], "wrong recovery boundary")
    return report


def list_hashes(directory):
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in directory.iterdir()}


def scenario(mode, directory, baseline, pilot, agent, port, name, home, env):
    directory.mkdir()
    run = directory/"run"
    jobs = []
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        listener.settimeout(10)
        client = subprocess.Popen([pilot, "127.0.0.1:"+str(listener.getsockname()[1]), name, run],
                                  cwd=home, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        try:
            for case in (None, "T3-F1", "T3-F2"):
                downstream, _ = listener.accept()
                with downstream, socket.create_connection(("127.0.0.1", port), timeout=5) as upstream:
                    downstream.settimeout(5)
                    wire, req = frame(downstream)
                    if case is None:
                        require(req["method"] == "describe_agent" and req["params"] == {}, "unexpected discovery")
                    else:
                        expected = json.loads((baseline/f"{case}-input.json").read_bytes())
                        run_id = json.loads((run/"run-intent.json").read_bytes())["run_id"]
                        expected["job_id"] = f"{run_id}-{case}"
                        require(req["method"] == "solve_beam_1d" and req["params"] == expected and
                                json.loads((run/f"{case}-input.json").read_bytes()) == expected,
                                "unexpected solve or missing persisted intent")
                        jobs.append(expected["job_id"])
                        if case=="T3-F2" and mode != "lost_reply":
                            (home/"pilot-hold").write_text(jobs[-1], encoding="utf-8")
                    upstream.sendall(wire)
                    for _ in range(64):
                        raw, reply = frame(upstream)
                        require(reply["id"] == req["id"], "unexpected response identity")
                        terminal = "ok" in reply
                        if terminal:
                            require(reply["ok"] is True and "result" in reply, "Agent rejected pilot solve")
                            if case:
                                require(reply["result"]["input"] == {k:v for k,v in expected.items() if k!="job_id"},
                                        "Agent replied for another model")
                        if case == "T3-F2" and (terminal or mode != "lost_reply"):
                            boundary = "terminal_result" if terminal else reply["event"]
                            if mode != "lost_reply":
                                require(boundary == "heartbeat" and reply["progress"]["job_id"] == jobs[-1],
                                        "no original admitted job heartbeat during test hold")
                            if mode == "client_disconnect":
                                client.kill()
                                client.wait(timeout=5)
                                (home/"pilot-hold").unlink()
                                # Let the original request finish. No terminal response goes to the dead client.
                                for _ in range(64):
                                    _, end = frame(upstream)
                                    require(end["id"] == req["id"], "wrong post-disconnect response")
                                    if "ok" in end:
                                        require(end["ok"] is True and end["result"]["input"] ==
                                                {k:v for k,v in expected.items() if k!="job_id"}, "wrong post-disconnect solve")
                                        break
                                else:
                                    raise ValueError("missing post-disconnect result")
                            elif mode == "agent_stop":
                                agent.kill()
                                require(agent.wait(timeout=5) == -signal.SIGKILL, "Agent not force-stopped")
                                (home/"pilot-hold").unlink()
                            break  # never deliver the target frame to the caller
                        downstream.sendall(raw)
                        if terminal:
                            break
                    else:
                        raise ValueError("unexpected number of pilot frames")
            _, err = client.communicate(timeout=10)
            if mode == "client_disconnect":
                require(client.returncode == -signal.SIGKILL, "client not terminated")
            else:
                require(client.returncode != 0 and jobs[-1].encode() in err and b"outcome unknown" in err,
                        "client did not surface the interrupted job")
            listener.setblocking(False)
            try:
                extra, _ = listener.accept()
            except BlockingIOError:
                pass
            else:
                extra.close()
                raise ValueError("unexpected extra connection or retry")
        finally:
            if client.poll() is None:
                client.kill()
            client.wait(timeout=5)
            client.stderr.close()
    original = list_hashes(run)
    observed = inspect(pilot, run, env)
    require(inspect(pilot, run, env) == observed and list_hashes(run) == original, "inspection changed pilot records")
    require(observed["agent_id"] == name and jobs == [c["job_id"] for c in observed["cases"][:2]],
            "wrong recovered Agent or job")
    report = {"scenario": mode, "second_case_last_frame_at_fixture": boundary,
              "forwarded_jobs": jobs, "client_exit": client.returncode, "inspection": observed,
              "original_files_sha256": original}
    emit(directory/"drill.json", report)
    return report


def restart_probe(binary, port, name, home, env, verify):
    replacement = subprocess.Popen([binary, "agent", "--host", "127.0.0.1", "--port", str(port),
                                    "--agent-id", name], cwd=home, env=env,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            require(replacement.poll() is None, "replacement Agent stopped")
            try:
                conn = socket.create_connection(("127.0.0.1", port), timeout=1)
                break
            except OSError:
                time.sleep(.05)
        else:
            raise ValueError("replacement Agent unavailable")
        with conn:
            data = json.dumps({"rpc_version":1,"id":"lab-restart-check","method":"describe_agent","params":{}}).encode()
            conn.sendall(struct.pack(">I",len(data))+data)
            _, reply = frame(conn)
            require(reply["id"] == "lab-restart-check" and reply["ok"] is True and
                    reply["result"]["deployment_readiness"]["agent_id"] == name, "wrong restarted Agent")
        return verify(replacement)
    finally:
        if replacement.poll() is None:
            replacement.terminate()
        try:
            replacement.wait(timeout=10)
        except subprocess.TimeoutExpired:
            replacement.kill()
            replacement.wait()


def drills(out, pilot, agent, port, name, binary, home, env, verify):
    observations = []
    for mode in ("lost_reply", "client_disconnect", "agent_stop"):
        verify(agent)
        observations.append(scenario(mode, out/mode, out/"run", pilot, agent, port, name, home, env))
    replacement = restart_probe(binary, port, name, home, env, verify)
    require(replacement["pid"] != agent.pid, "replacement process not distinguished")
    for r in observations:
        run = out/r["scenario"]/"run"
        require(inspect(pilot, run, env) == r["inspection"] and list_hashes(run) == r["original_files_sha256"],
                "restart changed the original run")
    return {"original_pid":agent.pid, "restarted_image":replacement,
            "run_ids":[r["inspection"]["run_id"] for r in observations]}


def verify_drills(out, baseline):
    def read(path):
        return json.loads(path.read_bytes())
    summary = read(out/"interruptions.json")
    p = baseline["process_before"]
    require(summary["schema"] == "kyuubiki.lab-interruption/v1" and
            summary["agent_id"] == baseline["agent_id"] and summary["baseline_run_id"] == baseline["run_id"] and
            summary["manifest_sha256"] == baseline["manifest_sha256"] and summary["original_pid"] == p["pid"],
            "drills not bound to original installation")
    new = summary["restarted_image"]
    require(type(new["pid"]) is int and new["pid"] > 0 and new["pid"] != p["pid"] and
            new == {**p, "pid":new["pid"]}, "wrong replacement Agent image")
    ids = []
    for mode in ("lost_reply", "client_disconnect", "agent_stop"):
        directory = out/mode
        run = directory/"run"
        r = read(directory/"drill.json")
        seen = r["inspection"]
        intent = read(run/"run-intent.json")
        run_id = intent["run_id"]
        ids.append(run_id)
        require(intent["schema"] == "kyuubiki.cantilever-attempt/v1" and
                intent["method"] == "solve_beam_1d" and intent["definition_sha256"] == baseline["sdk_definition_sha256"]
                and intent["sdk_version"] == baseline["version"] and intent["agent_id"] == baseline["agent_id"],
                "wrong attempt header")
        cases = list(zip((f"T{t}-F{i}" for t in (3,4) for i in (1,2,3)),
                         ["verified","outcome_unknown",*(["not_started"]*4)]))
        expected = [{"case":c,"job_id":f"{run_id}-{c}","state":s} for c,s in cases]
        require(seen == {"run_id":run_id,"agent_id":intent["agent_id"],"status":"incomplete","cases":expected}
                and r["forwarded_jobs"] == [c["job_id"] for c in expected[:2]], "wrong interruption classification")
        stage = "terminal_result" if mode == "lost_reply" else "heartbeat"
        require(r["scenario"] == mode and r["second_case_last_frame_at_fixture"] == stage and
                r["client_exit"] == (-signal.SIGKILL if mode == "client_disconnect" else 1), "wrong interruption evidence")
        hashes = list_hashes(run)
        require(hashes == r["original_files_sha256"] and set(hashes) == {"run-intent.json","T3-F1-input.json",
                "T3-F1-result.json","T3-F1-receipt.json","T3-F2-input.json"}, "changed or unexpected original record")
        for case,_ in cases[:2]:
            model = read(run/f"{case}-input.json")
            require(model == {**read(out/"run"/f"{case}-input.json"),"job_id":f"{run_id}-{case}"}, "foreign pilot input")
        receipt = read(run/"T3-F1-receipt.json")
        reference = read(out/"run"/"predictions.json")["rows"][0]
        require(receipt == {**reference, "job_id":expected[0]["job_id"], "agent_id":intent["agent_id"],
                            "input_sha256":hashes["T3-F1-input.json"], "result_sha256":hashes["T3-F1-result.json"]}
                and read(run/"T3-F1-result.json") == read(out/"run"/"T3-F1-result.json"),
                "foreign verified receipt")
    require(ids == summary["run_ids"] and len(set([baseline["run_id"], *ids])) == 4, "duplicate or missing run ID")
