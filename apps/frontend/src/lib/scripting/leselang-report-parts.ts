const limit=4096,encoder=new TextEncoder();

// A Leselang string is limited to 4096 UTF-8 bytes. Never split a Unicode scalar.
export function reportChunks(serialized:string):string[] {
  const parts:string[]=[];
  let text="",used=0;
  for (const char of serialized) {
    const cp=char.codePointAt(0)!;
    const size=cp<0x80?1:cp<0x800?2:cp<0x10000?3:4;
    if (used+size>limit) {parts.push(text);text="";used=0;}
    text+=char;used+=size;
  }
  parts.push(text);
  return parts;
}

export function meshReportParts(serialized:string):Record<string,string> {
  const bytes=encoder.encode(serialized).length;
  if (bytes<=limit) return {mesh_report:serialized};
  const parts=reportChunks(serialized);
  if (parts.length>62) throw new Error("Solid mesh report exceeds the scoped Leselang object budget.");
  const names=parts.map((_,i)=>"mesh_part_"+i);
  return {mesh_report:JSON.stringify({format:"kyuubiki.mesh-report.parts/v1",bytes,parts:names}),
    ...Object.fromEntries(parts.map((value,i)=>[names[i],value]))};
}
