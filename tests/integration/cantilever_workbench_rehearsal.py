"""Replay the numerical check and Workbench round trip from one sealed pilot cohort."""
import os
from pathlib import Path
import subprocess
import tempfile

from test_cantilever_pilot_audit import BUNDLE, ROOT, audit, unpack_sealed_runs


def main():
    with tempfile.TemporaryDirectory(prefix="kyuubiki-cantilever-") as directory:
        mac, linux = unpack_sealed_runs(directory)
        if not audit.compare(mac, linux)["passed"]:
            raise SystemExit("sealed Mac/Linux cases failed the analytical comparison")
        archive = BUNDLE.with_name("cantilever-linux-review.kyuubiki")
        # The earlier cross-host cohort predates the journal. Keep its provenance
        # separate from the complete, independently inspectable SDK attempt.
        run = ROOT / "evidence/lab-cantilever/interruptions-macos-arm64-3.8.5-20261203/run"
        review = Path(directory) / "sdk.kyuubiki.json"
        subprocess.run(["cargo", "run", "--locked", "--manifest-path", "sdks/rust/Cargo.toml",
                        "--example", "cantilever_lab_pilot", "--", "--export-review", str(run), str(review)],
                       cwd=ROOT, check=True)
        env = dict(os.environ, KYUUBIKI_PILOT_LINUX_RUN=str(linux),
                   KYUUBIKI_PILOT_HANDOFF_ARCHIVE=str(archive), KYUUBIKI_PILOT_SDK_REVIEW=str(review))
        for opt in ("KYUUBIKI_PILOT_REOPEN_ARCHIVE", "KYUUBIKI_EXCHANGE_SCREENSHOT",
                    "KYUUBIKI_PILOT_REVIEW_SCREENSHOT"):
            env.pop(opt, None)  # A rehearsal must not publish or overwrite user artifacts.
        print("Six sealed Mac/Linux cases passed analytical checks; replaying in Workbench.", flush=True)
        subprocess.run(["node", "--test", "tests/integration/workbench-ui-archive-reopen.test.mjs"],
                       cwd=ROOT, env=env, check=True)


if __name__ == "__main__":
    main()
