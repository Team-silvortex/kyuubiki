# Load the built-in 200 mm cantilever with its three saved cases first.
# This small cross-check submits 24 jobs (2 materials x 2 widths x 2 thicknesses x 3 cases).
plan = {
    "materials": [
        {"name": "A", "modulusGPa": 69, "densityKgM3": 2700},
        {"name": "B", "modulusGPa": 200, "densityKgM3": 7800},
    ],
    "widthsMm": [12, 12.002],
    "thicknessesMm": [4.876, 4.9],
    "maxDisplacementMm": 1,
    "maxStressMPa": 15,
}
preview = await ky.invoke("state/planBeamDesignSweep", {"plan": plan})
assert preview["jobs"] == 24 and preview["lengthMm"] == 200
assert preview["cases"] == ["F ×1", "F ×2", "F ×3"]
scope = preview["progress"]
assert scope["status"] == "idle", "Export or finish the current sweep first; open a new copy to try this example."
run = (await ky.invoke("state/runBeamDesignSweep", {
    "contextId": scope["contextId"], "runId": scope["runId"],
    "plan": preview["plan"], "maxParallel": 2,
}))["progress"]
report = (await ky.invoke("state/beamDesignReport", {"runId": run["runId"]}))["report"]
assert report["outcome"] == "feasible", report["outcome"]
for row in report["designs"]:
    if row["id"] in report["lightestIds"]:
        ky.log(row["material"]["name"], row["widthMm"], "x", row["thicknessMm"], "mm", row["massG"], "g")
        for case in row["results"]:
            ky.log(case["name"], case["maxDisplacement"], "m", case["maxStress"], "Pa", case["workerId"])
ky.log("verified-beam-designs:", report["completed"], report["lightestIds"])
