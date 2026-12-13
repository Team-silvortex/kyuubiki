export function downloadGate(kind: string, value: unknown) {
  const link = document.createElement("a");
  link.download = "workflow-regression-" + kind + ".json";
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
