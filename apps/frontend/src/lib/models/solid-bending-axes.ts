// Parent is the previous grid on the same branch, never the other equal-cost grid.
export const bendingAxes=[
  {grid:[2,2,2],parent:null},
  {grid:[4,2,2],parent:0},{grid:[2,2,4],parent:0},
  {grid:[8,2,2],parent:1},{grid:[2,2,8],parent:2},
] as const;
export type BendingGrid=typeof bendingAxes[number]["grid"];
type Reading={tipZM:number;energyJ:number};

export function compareBendingAxes(rows:{grid?:BendingGrid;bending?:Reading}[]) {
  if (rows.length!==bendingAxes.length) throw new Error("Incomplete directional mesh study.");
  const readings=rows.map(({grid,bending},i)=>{
    if (!bending || !grid || grid.some((v,j)=>v!==bendingAxes[i].grid[j]) ||
        !Number.isFinite(bending.tipZM) || bending.tipZM>=0 || !Number.isFinite(bending.energyJ) || bending.energyJ<=0)
      throw new Error("Unexpected directional mesh result.");
    return bending;
  });
  function changes(k:keyof Reading) {
    const base=readings[0][k];
    const relative=(i:number)=>Math.abs((readings[i][k]-base)/base);
    const length=relative(3),thickness=relative(4);
    if (!Number.isFinite(length) || !Number.isFinite(thickness)) throw new Error("Unrepresentable directional mesh change.");
    const larger=Math.abs(length-thickness)<=1e-8*Math.max(1,length,thickness)?"tie"
      :length>thickness?"length":"thickness";
    return {length,thickness,larger} as const;
  }
  return {tip:changes("tipZM"),energy:changes("energyJ")};
}
