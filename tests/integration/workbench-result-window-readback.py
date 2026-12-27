"""Read-only probe: pages from the same local job the Workbench inspected."""
import json
import re
import sys

from kyuubiki_sdk import KyuubikiAgentClient, KyuubikiSession

port, job = sys.argv[1:]
number = int(port)
if not 1024 < number < 65536 or number in (3000, 4000, 5001, 5002) or not re.fullmatch("[a-f0-9]{16}", job):
    raise ValueError("expected a private test port and job")

session = KyuubikiSession.from_control_plane(f"http://127.0.0.1:{number}")
client = KyuubikiAgentClient(session)
for kind in ("nodes", "elements"):
    for page in client.iter_result_chunks(job, kind, page_size=240, max_pages=4):
        print(json.dumps(page, allow_nan=False))
