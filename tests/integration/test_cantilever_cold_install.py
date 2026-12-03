"""Read-only regression on the real cold-installed Agent evidence."""
import gzip
import hashlib
import importlib.util
import json
import shutil
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("cold", ROOT / "scripts/check-cantilever-cold-install.py")
cold = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cold)
SEALED = ROOT / "evidence/lab-cantilever/cold-macos-arm64-3.8.5-20261203"
DRILLS = ROOT / "evidence/lab-cantilever/interruptions-macos-arm64-3.8.5-20261203"
drill_spec = importlib.util.spec_from_file_location("drill", ROOT / "scripts/lib/cantilever_interruption.py")
drill = importlib.util.module_from_spec(drill_spec)
drill_spec.loader.exec_module(drill)


class ColdInstall(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name) / "capture"
        shutil.copytree(SEALED, self.out)

    def edit(self, fn):
        path = self.out / "cold-install.json"
        report = json.loads(path.read_bytes())
        fn(report)
        path.write_text(json.dumps(report), encoding="utf-8")

    def test_original_evidence(self):
        r = cold.verify_capture(self.out)
        self.assertEqual(len(r["job_ids"]), 6)
        self.assertEqual(r["predictions_sha256"], "dff3c5273e2d1188f535faef30a041ea952b9ec52ff7ee2bc1ff9a1d141d73bf")

    def test_prior_install_is_not_a_cold_install(self):
        self.edit(lambda r: r["cold_activation"].update(previous_version="3.7.8"))
        with self.assertRaisesRegex(ValueError, "cold activation"):
            cold.verify_capture(self.out)

    def test_process_replacement_is_not_the_original_execution(self):
        self.edit(lambda r: r["process_after"].update(pid=r["process_before"]["pid"]+1))
        with self.assertRaisesRegex(ValueError, "process observation"):
            cold.verify_capture(self.out)

    def test_job_from_another_run(self):
        self.edit(lambda r: r["job_ids"].__setitem__(0, "other-run-T3-F1"))
        with self.assertRaisesRegex(ValueError, "original six jobs"):
            cold.verify_capture(self.out)

    def test_different_seal(self):
        (self.out/"runtime-payload.json.gz").write_bytes(gzip.compress(b"{}"))
        with self.assertRaisesRegex(ValueError, "reviewed candidate"):
            cold.verify_capture(self.out)


class InterruptionRecovery(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name) / "capture"
        shutil.copytree(DRILLS, self.out)
        self.baseline = cold.verify_capture(self.out)

    def edit(self, rel, change):
        path = self.out / rel
        obj = json.loads(path.read_bytes())
        change(obj)
        path.write_text(json.dumps(obj), encoding="utf-8")

    def verify(self):
        drill.verify_drills(self.out, self.baseline)

    def test_all_three_interruptions_replay_without_writes(self):
        def snapshot():
            return {p: hashlib.sha256(p.read_bytes()).digest() for p in self.out.rglob("*") if p.is_file()}
        before = snapshot()
        self.verify()
        self.verify()
        self.assertEqual(before, snapshot())

    def test_receipt_from_other_attempt_even_with_updated_digest(self):
        filename = "T3-F1-receipt.json"
        path = self.out / "agent_stop/run" / filename
        shutil.copyfile(self.out / "lost_reply/run" / filename, path)
        self.edit("agent_stop/drill.json", lambda r: r["original_files_sha256"].update(
            {filename: hashlib.sha256(path.read_bytes()).hexdigest()}))
        with self.assertRaisesRegex(ValueError, "foreign verified receipt"):
            self.verify()

    def test_retry_is_not_recovery(self):
        self.edit("lost_reply/drill.json", lambda r: r["forwarded_jobs"].append(r["forwarded_jobs"][-1]))
        with self.assertRaisesRegex(ValueError, "classification"):
            self.verify()

    def test_unknown_cannot_become_success(self):
        self.edit("client_disconnect/drill.json", lambda r: r["inspection"]["cases"][1].update(state="verified"))
        with self.assertRaisesRegex(ValueError, "classification"):
            self.verify()

    def test_restart_must_be_a_new_process(self):
        self.edit("interruptions.json", lambda r: r["restarted_image"].update(pid=r["original_pid"]))
        with self.assertRaisesRegex(ValueError, "replacement Agent"):
            self.verify()


if __name__ == "__main__":
    unittest.main()
