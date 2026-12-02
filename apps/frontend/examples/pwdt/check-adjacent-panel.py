# Read-only check: uniform top/right loads on a rectangular plate with a bottom pin and roller.
async def inspect(side, **query):
    return (await ky.invoke("model/inspectPanelEdge", {"edge": side, **query}))["boundary"]

top, right = await inspect("top"), await inspect("right")
for side in ("left", "bottom"):
    boundary = await inspect(side)
    assert all(r["kind"] in ("supports", "pointSupport") for r in boundary["declarations"]), "This example loads only the top and right sides"
left_x, right_x = top["rangeM"]
bottom_y, top_y = right["rangeM"]
a, b = (await inspect("top", atM=right_x))["point"], (await inspect("right", atM=top_y))["point"]
assert a == b and [a["xM"], a["yM"]] == [right_x, top_y]
width, height = right_x - left_x, top_y - bottom_y
fx = fy = moment = 0.0
for edge, dx, dy in [(top, width/2, height), (right, width, height/2)]:
    assert len(edge["declarations"]) == 1 and edge["declarations"][0]["kind"] == "totalLoad"
    force = edge["declarations"][0]
    fx += force["x"]
    fy += force["y"]
    moment += dx*force["y"] - dy*force["x"]
ry_right = -moment/width
series = ky.state()["panelConvergence"]
assert series["source"] == "editor" and series["rows"]

def near(actual, expected):
    assert abs(actual-expected) <= 1e-7 * max(1,abs(expected)), (actual,expected)

checked = 0
for row in series["rows"]:
    balance = row.get("forceBalance")
    if balance is None:
        ky.log("reactions not reported:", row["jobId"])
        continue
    assert balance["supportCount"] == 2
    pin, roller = sorted(balance["supports"], key=lambda p:p["atM"][0])
    assert pin["atM"] == [left_x,bottom_y] and roller["atM"] == [right_x,bottom_y]
    assert roller["reactionN"][0] is None
    ox, oy = balance["originM"]
    expected_moment = moment + (left_x-ox)*fy - (bottom_y-oy)*fx
    for actual, expected in zip(balance["appliedN"], [fx,fy]):
        near(actual,expected)
    for residual in balance["residualN"]:
        near(residual,0)
    near(balance["appliedMomentNm"],expected_moment)
    near(balance["reactionMomentNm"],-expected_moment)
    near(balance["residualMomentNm"],0)
    near(pin["reactionN"][0],-fx)
    near(pin["reactionN"][1],-fy-ry_right)
    near(roller["reactionN"][1],ry_right)
    checked += 1
if checked == len(series["rows"]):
    ky.log("adjacent balance:", checked, "grids; force (N)", [fx,fy], "moment about pin (Nm)", moment)
