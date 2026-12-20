# Start from a loaded beam, truss or frame with no saved cases.
# Scale forces, moments and member loads, never the supports. No solver dispatch here.
import asyncio

snapshot = await ky.invoke("state/listLoadCases")
assert not snapshot["cases"], "Choose a model with no cases, or use compare-load-cases.py"
created = await ky.invoke("state/createLoadSweep", {
    "token": snapshot["token"], "name": "F", "factors": [1, 2, 3],
})
assert created["changed"]
for attempt in range(40):
    current = await ky.invoke("state/listLoadCases")
    if current["progress"]["contextId"] != snapshot["progress"]["contextId"]:
        break
    await asyncio.sleep(0.05)
assert [case["name"] for case in current["cases"]] == created["names"]
assert not any(case["missing"] for case in current["cases"])
ky.log("verified-load-sweep:", ", ".join(created["names"]))
