# Compare three points with the project's face clamp (x_min when the project uses three points).
face = (await ky.invoke("model/inspectSolidFace", {"side": "x_max"}))["solid"]
report = (await ky.invoke("model/checkSolidMeshes", {
    "side": face["side"], "faceToken": face["faceToken"], "compareSupports": True,
}))["check"]
area = report["area"]
clamp = "clamp_x_min" if face["support"] == "three_points" else face["support"]
assert area["support"] == clamp and area["areaM2"] == {"x": 0.5, "y": 1, "z": 2}[clamp.split("_")[1]]
for series, counts in [(report, [3, 3, 3]), (area, [4, 9, 25])]:
    assert [r["balance"]["supportedNodes"] for r in series["rows"]] == counts
    assert series["rows"][0]["change"] is None and series["rows"][0]["probe"]["change"] is None
assert (await ky.invoke("model/inspectSolidMeshes", {}))["check"] == report
ky.log("verified-solid-supports:", [(p["nodes"], p["probe"]["magnitude"], a["probe"]["magnitude"])
                                   for p, a in zip(report["rows"], area["rows"])])
