type Node = {x:number;y:number;z:number};
type Tet = {node_a:number;node_b:number;node_c:number;node_d:number};
// Draw only the three visible exterior faces of the reference box, including actual face diagonals.
export function solidMeshPreview(mesh:{nodes:Node[];elements:Tet[]}) {
  const seen=new Set<string>(), lines:string[]=[];
  const xy=({x,y,z}:Node)=>[76+50*x-50*y,45+15*x+24*y-66*z].join(" ");
  for (const e of mesh.elements) {
    const indices=[e.node_a,e.node_b,e.node_c,e.node_d];
    for (let i=0;i<4;i++) for (let j=i+1;j<4;j++) {
      const a=indices[i],b=indices[j],u=mesh.nodes[a],v=mesh.nodes[b];
      if (!(u.x===2 && v.x===2 || u.y===1 && v.y===1 || u.z===0.5 && v.z===0.5)) continue;
      const key=a<b?a+":"+b:b+":"+a;
      if (!seen.has(key)) {seen.add(key); lines.push("M"+xy(u)+"L"+xy(v));}
    }
  }
  return {path:lines.join(""),nodes:mesh.nodes.length,elements:mesh.elements.length};
}
