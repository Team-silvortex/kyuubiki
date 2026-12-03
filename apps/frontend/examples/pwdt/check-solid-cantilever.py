# Mesh stability is a result, not a prerequisite for a successful study.
args = {"side": "x_max"}
before = (await ky.invoke("model/inspectSolidFace", args))["solid"]
report = (await ky.invoke("model/checkSolidMeshes", {
    **args, "faceToken": before["faceToken"], "study": "cantilever_bending",
}))["check"]
assert report["study"] == "cantilever_bending"
assert [r["nodes"] for r in report["rows"]] == [8, 27, 125]
readings = [r["bending"] for r in report["rows"]]
for row in readings:
    assert row["tipZM"] < 0 and row["energyJ"] > 0 and row["workResidual"] < 1e-8
stable = all(max(r["tipChange"], r["energyChange"]) <= 0.02 for r in readings[1:])
assert report["status"] == ("stable" if stable else "unstable"), report
assert (await ky.invoke("model/inspectSolidFace", args))["solid"] == before
ky.log("solid-cantilever:", report["status"], [(r["tipZM"], r["energyJ"]) for r in readings])
