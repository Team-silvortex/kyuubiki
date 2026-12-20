# Workbench PWDT: open Samples > Mechanical > cantilever-load-sweep in a fresh model.
# The bundled 200 mm beam has saved downward end loads of 1, 2 and 3 N.
# Two materials x three widths x two heights x three loads x two scenarios = 72 jobs.
# These symmetric bounds are example assumptions, not a material certificate.
plan = {
    "materials": [
        {"name": "A", "modulusGPa": 69, "densityKgM3": 2700},
        {"name": "B", "modulusGPa": 200, "densityKgM3": 7800},
    ],
    "widthsMm": [12.838, 12.839, 13.034],
    "thicknessesMm": [4.975, 5],
    "maxDisplacementMm": 1,
    "maxStressMPa": 15,
    "uncertainty": {"widthMm": 0.025, "thicknessMm": 0.025,
                    "modulusPct": [3, 5], "loadPct": 10},
}
preview = await ky.invoke("state/planBeamDesignSweep", {"plan": plan})
assert preview["jobs"] == 72 and preview["lengthMm"] == 200
assert preview["cases"] == ["F ×1", "F ×2", "F ×3"]
scope = preview["progress"]
assert scope["status"] == "idle", "Finish or export the previous sweep, then open a fresh model."
run = (await ky.invoke("state/runBeamDesignSweep", {
    "contextId": scope["contextId"], "runId": scope["runId"],
    "plan": preview["plan"], "maxParallel": 4,
}))["progress"]
result = (await ky.invoke("state/beamDesignReport", {"runId": run["runId"]}))["report"]
assert result["outcome"] == "feasible" and result["objective"] == "min_upper_mass"
assert result["completed"] == 72 and result["nominalFeasibleCount"] == 12
assert result["lightestIds"] == ["D4"] and not result["designs"][1]["passed"]
best = result["designs"][3]
assert [row["tipForceN"] for row in best["results"]] == [-1, -2, -3, -1.1, -2.2, -3.3]
ky.log("mass g / upper g:", best["massG"], best["envelope"]["maxMassG"])
for row in best["results"]:
    ky.log(row["scenario"], row["tipForceN"], "N:", row["maxDisplacement"] * 1000,
           "mm", row["maxStress"] / 1e6, "MPa", row["workerId"])
# An alternative if 5 mm is an as-built limit rather than a nominal limit.
inside = [d for d in result["designs"]
          if d["passed"] and d["envelope"]["upperThicknessMm"] <= 5]
ky.log("as-built <= 5 mm:", min(inside, key=lambda d: d["envelope"]["maxMassG"])["id"])
ky.log("verified-beam-envelope:", result["completed"], result["lightestIds"])
