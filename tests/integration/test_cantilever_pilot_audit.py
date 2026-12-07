"""Replay the sealed six-case evidence without installing an Agent or touching lab data."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("audit", ROOT / "scripts/compare-cantilever-pilot.py")
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)
BUNDLE = ROOT / "evidence/lab-cantilever/cantilever-cross-host-20261127/beam-cross-host-evidence.tar.gz"
RUNS = ("cantilever-lab-week1-20261127", "cantilever-linux-week2-20261127")


def unpack_sealed_runs(directory):
    if hashlib.sha256(BUNDLE.read_bytes()).hexdigest() != "ac980743b633e8a82dbbc0fcc57dbe8d4d54d3e8bc06d485a8408a42b072a420":
        raise ValueError("wrong sealed cantilever evidence archive")
    runs = [Path(directory) / name for name in RUNS]
    with tarfile.open(BUNDLE) as source:
        names = ["predictions.json"] + [f"{c}-{k}.json" for c in audit.CASES for k in ("input", "result")]
        for out in runs:
            out.mkdir()
            for name in names:
                with source.extractfile(f"tmp/{out.name}/{name}") as f:
                    (out / name).write_bytes(f.read())
    return runs


class PilotAudit(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.runs = unpack_sealed_runs(tmp.name)

    def change(self, out, kind, edit):
        # Update the digest too: wrong physics must fail even with intact file integrity.
        path = out / f"T3-F1-{kind}.json"
        value = json.loads(path.read_bytes())
        edit(value)
        path.write_text(json.dumps(value), encoding="utf-8")
        manifest = out / "predictions.json"
        value = json.loads(manifest.read_bytes())
        row = next(r for r in value["rows"] if r["case"] == "T3-F1")
        row[kind + "_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
        manifest.write_text(json.dumps(value), encoding="utf-8")

    def test_sealed_cross_host_results(self):
        report = audit.compare(*self.runs)
        self.assertTrue(report["passed"])
        self.assertEqual(len(report["rows"]), 18)
        self.assertEqual({(r["case"], r["quantity"]) for r in report["mechanics"]},
                         {(c, k) for c in audit.CASES for k in audit.FIELD_UNITS})

    def test_both_hosts_submit_same_wrong_section_and_echo_it(self):
        def wrong(model):
            model["elements"][0]["section_modulus"] *= 1000
        for out in self.runs:
            self.change(out, "input", wrong)
            self.change(out, "result", lambda v: wrong(v["input"]))
        with self.assertRaisesRegex(ValueError, "wrong SI section"):
            audit.compare(*self.runs)

    def test_bool_is_not_a_zero_load(self):
        self.change(self.runs[0], "result", lambda v: v["input"]["nodes"][0].update(load_y=False))
        with self.assertRaisesRegex(ValueError, "restraint or load"):
            audit.compare(*self.runs)

    def test_good_displacement_at_wrong_station(self):
        self.change(self.runs[1], "result", lambda v: v["nodes"][1].update(x=0.2))
        with self.assertRaisesRegex(ValueError, "misplaced displacement"):
            audit.compare(*self.runs)

    def test_correct_displacements_do_not_excuse_shared_wrong_energy(self):
        for out in self.runs:
            self.change(out, "result", lambda v: v.update(total_strain_energy=2*v["total_strain_energy"]))
        report = audit.compare(*self.runs)
        self.assertTrue(all(r["passed"] for r in report["rows"]))
        self.assertFalse(report["passed"])
        self.assertEqual([(r["case"], r["quantity"]) for r in report["mechanics"] if not r["passed"]],
                         [("T3-F1", "total_strain_energy")])

    def test_null_digest_is_not_an_unchecked_read(self):
        manifest = self.runs[0] / "predictions.json"
        data = json.loads(manifest.read_bytes())
        data["rows"][0]["result_sha256"] = None
        manifest.write_text(json.dumps(data), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            audit.compare(*self.runs)


if __name__ == "__main__":
    unittest.main()
