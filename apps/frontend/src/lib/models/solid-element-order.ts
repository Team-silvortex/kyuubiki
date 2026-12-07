export function elementOrder(value:unknown):"P1"|"P2" {
  if (value===undefined || value==="P1") return "P1";
  if (value==="P2") return value;
  throw new RangeError("Expected elementOrder P1 or P2.");
}
