"""Check the reviewer gate against the same public pilot bundle as the frozen app."""
import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
BUNDLE = ROOT / "evidence/lab-cantilever/cantilever-cross-host-20261127/cantilever-linux-review.kyuubiki"
spec = importlib.util.spec_from_file_location("review", ROOT / "scripts/verify-cantilever-rc1-export.py")
review = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review)


class ExportReview(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.seed = Path(tmp.name) / "project.json"
        self.output = Path(tmp.name) / "returned.kyuubiki"
        with zipfile.ZipFile(BUNDLE) as z:
            self.seed.write_bytes(z.read("project.json"))

    def edited(self, changes):
        with zipfile.ZipFile(BUNDLE) as source, zipfile.ZipFile(self.output, "w") as out:
            for info in source.infolist():
                if info.filename not in changes:
                    out.writestr(info, source.read(info))
            for name, obj in changes.items():
                if obj is not None:
                    out.writestr(name, json.dumps(obj))
        return self.output

    def test_reference_content_and_digest(self):
        self.assertEqual(review.verify(self.seed, BUNDLE), hashlib.sha256(BUNDLE.read_bytes()).hexdigest())

    def test_wrong_seed(self):
        self.seed.write_bytes(b"{}")
        with self.assertRaisesRegex(ValueError, "wrong RC1 reference"):
            review.verify(self.seed, BUNDLE)

    def test_unindexed_extra_case(self):
        for directory in ["Analysis/jobs", "Analysis/results", "jobs", "results"]:
            with self.subTest(directory=directory), self.assertRaisesRegex(ValueError, "extra records"):
                review.verify(self.seed, self.edited({directory + "/old-case.json": {}}))

    def test_missing_legacy_mirror_or_disagreeing_index(self):
        for changes in [{"jobs/jobs.json": None}, {"results/results.json": []}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                review.verify(self.seed, self.edited(changes))

    def test_boolean_is_not_a_numeric_load_in_legacy_mirror(self):
        job = json.loads(self.seed.read_bytes())["jobs"][0]
        self.assertEqual(job["input"]["nodes"][0]["load_y"], 0)
        job["input"]["nodes"][0]["load_y"] = False
        name = f"jobs/{job['job_id']}.json"
        with self.assertRaisesRegex(ValueError, "differs"):
            review.verify(self.seed, self.edited({name: job}))


if __name__ == "__main__":
    unittest.main()
