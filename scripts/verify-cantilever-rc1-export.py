"""Reviewer-only: check a Lab RC1 export against the sealed installed resource."""
import argparse
import hashlib
import json
import zipfile
from pathlib import Path

SEED_SHA = "a9fb44d4012de1ae4fbb047a88d4cb8212bf3bf7db9e38ba1e76bf7f0da44ea4"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(seed, output):
    source = seed.read_bytes()
    require(hashlib.sha256(source).hexdigest() == SEED_SHA, "wrong RC1 reference")
    expected = json.loads(source)
    require(output.stat().st_size < 8_000_000, "not a six-case pilot export")
    with zipfile.ZipFile(output) as z:
        require(len(z.namelist()) == len(set(z.namelist())), "duplicate archive entry")

        def read(name):
            require(z.getinfo(name).file_size <= 1_000_000, "unexpected archive member size")
            return json.loads(z.read(name))

        actual = read("project.json")
        for key in ("project_schema_version", "project", "models", "model_versions",
                    "active_model_id", "active_version_id", "workspace_snapshot", "jobs", "results"):
            require(actual[key] == expected[key], f"{key} differs from RC1")
        for group in ("jobs", "results"):
            require(read(f"Analysis/{group}/index.json") == expected[group], f"{group} index differs")
            for item in expected[group]:
                require(read(f"Analysis/{group}/{item['job_id'].lower()}.json") == item,
                        f"{group}: {item['job_id']} differs")
    return hashlib.sha256(output.read_bytes()).hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seed", type=Path)
    parser.add_argument("export", type=Path)
    args = parser.parse_args()
    print("Six-case content matches RC1; exported file SHA-256:", verify(args.seed, args.export))
