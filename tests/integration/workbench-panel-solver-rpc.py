"""Opt-in browser fixture: pass the posted mesh unchanged to a loopback development Agent."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "sdks/python"))
from kyuubiki_sdk.solver_rpc import SolverRpcClient

if __name__ == "__main__":
    client = SolverRpcClient("127.0.0.1", int(sys.argv[1]))
    print(json.dumps(client.solve_study("plane_quad_2d", json.load(sys.stdin))["result"], allow_nan=False))
