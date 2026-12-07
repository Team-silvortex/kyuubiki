"""Reviewer-only: check a Lab RC1 export against the sealed installed resource."""
import argparse
import hashlib
import io
import json
import zipfile
from pathlib import Path

SEED_SHA = "a9fb44d4012de1ae4fbb047a88d4cb8212bf3bf7db9e38ba1e76bf7f0da44ea4"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def same_json(a, b):
    # JSON has separate boolean and number types; Python considers True == 1.
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(same_json(a[k], b[k]) for k in a)
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same_json(x, y) for x, y in zip(a, b))
    return isinstance(a, bool) == isinstance(b, bool) and a == b


def verify_records(names, read, group, records):
    for directory, index, canonical in [
        (f"Analysis/{group}", "index", True), (group, group, False)
    ]:
        index_path = f"{directory}/{index}.json"
        entries = {f"{directory}/{r['job_id'].lower() if canonical else r['job_id']}.json": r
                   for r in records}
        found = {name for name in names if name.startswith(directory + "/") and name.endswith(".json")}
        require(found == set(entries) | {index_path}, f"{directory}: missing or extra records")
        require(same_json(read(index_path), records), f"{index_path} differs")
        for name, record in entries.items():
            require(same_json(read(name), record), f"{name} differs")


def verify(seed, output):
    source = seed.read_bytes()
    require(hashlib.sha256(source).hexdigest() == SEED_SHA, "wrong RC1 reference")
    expected = json.loads(source)
    with output.open("rb") as stream:
        data = stream.read(8_000_000)
    require(len(data) < 8_000_000, "not a six-case pilot export")
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = set(z.namelist())
        require(len(z.infolist()) == len(names), "duplicate archive entry")

        def read(name):
            require(z.getinfo(name).file_size <= 1_000_000, "unexpected archive member size")
            return json.loads(z.read(name))

        actual = read("project.json")
        for key in ("project_schema_version", "project", "models", "model_versions",
                    "active_model_id", "active_version_id", "workspace_snapshot", "jobs", "results"):
            require(same_json(actual[key], expected[key]), f"{key} differs from RC1")
        for group in ("jobs", "results"):
            verify_records(names, read, group, expected[group])
    return hashlib.sha256(data).hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("seed", type=Path)
    parser.add_argument("export", type=Path)
    args = parser.parse_args()
    try:
        digest = verify(args.seed, args.export)
    except (ValueError, KeyError, OSError, zipfile.BadZipFile) as error:
        parser.exit(1, f"RC1 export not verified: {error}\n")
    print("Six-case content matches RC1; exported file SHA-256:", digest)
