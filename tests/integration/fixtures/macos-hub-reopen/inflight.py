"""Hosted fixture: hold the existing services mailbox lock; never write a ticket."""
import fcntl
import json
import os
import signal
import time
from pathlib import Path
from threading import Thread


def observe_first_retry(base, mailbox, old):
    while time.time() * 1000 < old["expires"]:
        with mailbox.open("rb") as slot:
            fcntl.flock(slot, fcntl.LOCK_SH)
            raw = slot.read()
        record = json.loads(raw) if raw else {}
        new = record.get("ticket", {})
        if new and new["id"] != old["id"]:
            remaining = old["expires"] - int(time.time() * 1000)
            if (new["projectId"] != "services" or record.get("sender_guarded") is not True or
                    not (base / "after-relaunch.done").exists() or remaining <= 0):
                raise RuntimeError("new Services request did not meet the strict retry window")
            print(f"FRESH RETRY: ticket {new['id']} replaced {old['id']} with "
                  f"{remaining} ms remaining on the old request", flush=True)
            (base / "fresh-before-expiry.done").touch()
            return
        time.sleep(.01)
    raise TimeoutError("no distinct manual retry observed before the old request expired")


def kill_before_receipt(base, original, installed_pids):
    mailbox = Path.home() / "Library/Application Support/kyuubiki/desktop-services-handoff-v1.json"
    deadline = time.monotonic() + 150
    while not mailbox.exists():
        if time.monotonic() >= deadline:
            raise TimeoutError("no Installer services request")
        time.sleep(.01)

    with mailbox.open("rb") as slot:
        while time.monotonic() < deadline:
            try:
                fcntl.flock(slot, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                time.sleep(.005)
                continue
            slot.seek(0)
            data = slot.read()
            r = json.loads(data) if data else {}
            if r.get("phase") == "pending" and r["ticket"]["projectId"] == "services":
                break
            fcntl.flock(slot, fcntl.LOCK_UN)
            if r.get("phase") not in (None, "starting"):
                raise RuntimeError("missed the pending window: " + str(r.get("phase")))
            time.sleep(.005)
        else:
            raise TimeoutError("services request never became pending")

        ticket = r["ticket"]
        strict = not (base / "allow-legacy-busy").is_file()
        if strict and r.get("sender_guarded") is not True:
            raise RuntimeError("candidate does not use the repaired Services sender")
        # XCTest closes Workbench only after confirming the Installer's foreground window.
        (base / "pending-held.done").touch()
        limit = time.monotonic() + 25
        while True:
            apps = installed_pids()
            if apps.get("Hub") != original:
                raise RuntimeError("original Hub is no longer present")
            if set(apps) == {"Hub", "Installer"}:
                break
            if time.monotonic() >= limit:
                raise TimeoutError("no confirmed foreground Installer")
            time.sleep(.05)
        if time.time() * 1000 >= ticket["expires"]:
            raise RuntimeError("request already expired at fault")
        os.kill(original, signal.SIGKILL)
        while installed_pids().get("Hub") == original:
            if time.monotonic() >= limit:
                raise TimeoutError("original Hub did not exit under the lock")
            time.sleep(.05)
        print(f"INFLIGHT: killed Hub {original} while Installer {apps['Installer']} was open; "
              f"ticket {ticket['id']} still pending under lock", flush=True)
    (base / f"sigkill-{original}.done").touch()

    # Let the real Installer publish its late receipt after the old sender is dead.
    while time.time() * 1000 < ticket["expires"]:
        with mailbox.open("rb") as slot:
            fcntl.flock(slot, fcntl.LOCK_SH)
            raw = slot.read()
        record = json.loads(raw) if raw else {}
        if record.get("ticket") == ticket and record.get("phase") == "selected":
            print("INFLIGHT: observed late Services receipt for original ticket", flush=True)
            (base / "late-receipt.done").touch()
            break
        time.sleep(.05)
    else:
        raise TimeoutError("no genuine late Services receipt")

    if strict:
        Thread(target=observe_first_retry, args=(base, mailbox, ticket), daemon=True).start()
        return

    def mark_expiry():
        time.sleep(max(0, ticket["expires"] / 1000 - time.time()) + .1)
        (base / "old-expired.done").touch()

    Thread(target=mark_expiry, daemon=True).start()
