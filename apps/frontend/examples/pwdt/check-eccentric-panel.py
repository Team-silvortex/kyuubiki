# Read a reopened horizontal pin/roller plate with vertical top-edge loads.
top = (await ky.invoke("model/inspectPanelEdge", {"edge": "top"}))["boundary"]
left, right = top["rangeM"]
span = right - left
fy = moment = 0.0
has_local_load = False
for rule in top["declarations"]:
    if rule["kind"] == "spanLoads":
        has_local_load = True
        for part in rule["spans"]:
            a, b = part["fromM"], part["toM"]
            assert left <= a < b <= right and part["x"] == 0
            fy += part["y"]
            moment += part["y"] * ((a - left) + (b - a) / 2)
            ky.log("interval (m,N): %.6f, %.6f, %.6f" % (a, b, part["y"]))
        continue
    if rule["kind"] not in ("totalLoad", "pointLoad", "spanLoad"):
        continue
    assert rule["x"] == 0, "This example checks vertical loading only"
    if rule["kind"] == "pointLoad":
        has_local_load = True
        at = rule["atM"]
        node = (await ky.invoke("model/inspectPanelEdge", {"edge": "top", "atM": at}))["boundary"]["point"]
        assert node["xM"] == at
        ky.log("point load (N):", rule["y"], "at x (m):", at, "combined nodal Fy (N):", node["loadY"])
        arm = at - left
    elif rule["kind"] == "spanLoad":
        has_local_load = True
        arm = (rule["fromM"] - left) + (rule["toM"] - rule["fromM"]) / 2
    else:
        arm = span / 2
    fy += rule["y"]
    moment += rule["y"] * arm
assert has_local_load, "No point or interval force found"
ry_right = -moment / span
expected = [-fy - ry_right, ry_right]
ky.log("applied Fy, moment about left (N, Nm):", fy, moment)
series = ky.state()["panelConvergence"]
assert series["source"] == "editor" and series["rows"], "Run the editor mesh check first"
checked = 0
for row in series["rows"]:
    balance = row.get("forceBalance")
    if balance is None:
        ky.log("reactions not reported:", row["jobId"])
        continue
    assert balance["supportCount"] == 2
    ends = sorted(balance["supports"], key=lambda s: s["atM"][0])
    assert [s["atM"][0] for s in ends] == [left, right] and ends[0]["atM"][1] == ends[1]["atM"][1]
    measured = [s["reactionN"][1] for s in ends]
    for got, want in zip(measured, expected):
        assert abs(got - want) <= 1e-7 * max(1.0, abs(want)), (got, want)
    ky.log(row["nodes"], "nodes; measured / expected (N):", measured, expected)
    checked += 1
if checked == len(series["rows"]):
    ky.log("eccentric balance:", checked, "grids verified")
