import assert from "node:assert/strict";

function close(value, expected) {
  assert.ok(Number.isFinite(value) && Math.abs(value - expected) <= 1e-10 + 1e-8*Math.abs(expected),
    "measured " + value + ", expected " + expected);
}

// Independent, statically determinate solution. End forces from joint balance,
// displacements from elongations. Units: N, mm, MPa; no production solver code.
function triangle(design, force, row) {
  const {nodes,pin,roller,loadNode,modulusGPa,bars} = design;
  const [a,h] = [300,180], length = Math.hypot(a,h);
  const [fx,fy] = force, E = modulusGPa*1000;
  assert.deepEqual(nodes[pin],[0,0]);
  assert.deepEqual(nodes[roller],[2*a,0]);
  assert.deepEqual(nodes[loadNode],[a,h]);
  const endpoints = [[pin,roller],[pin,loadNode],[roller,loadNode]];
  const indices = endpoints.map(([i,j])=>bars.findIndex(b => (b[0]===i && b[1]===j) || (b[0]===j && b[1]===i)));
  assert.equal(new Set(indices).size,3);
  const left = length*(fy/h + fx/a)/2;
  const right = length*(fy/h - fx/a)/2;
  const stress = [-right*a/length,left,right].map((n,k)=>n/bars[indices[k]][2]);
  for (const [k,s] of stress.entries()) close(row.stressesMPa[indices[k]],s);
  const roll = 2*a*stress[0]/E;
  const u = ((stress[1]-stress[2])*length**2/E + a*roll)/(2*a);
  const v = ((stress[1]+stress[2])*length**2/E - a*roll)/(2*h);
  close(row.maxMm,Math.max(Math.abs(roll),Math.hypot(u,v)));
  close(row.energyJ,(fx*u+fy*v)/2000);
  close(row.peakMPa,Math.max(...stress.map(Math.abs)));
}

// Mixed reference equations in mm/N. Unknowns are member tensions then free
// nodal movements. No assembled FEM stiffness or production helper is used.
export function reference({nodes,bars,pin,roller,loadNode,modulusGPa},force,added=[]) {
  const free = nodes.flatMap((_,i) => i===pin ? [] : i===roller ? [2*i] : [2*i,2*i+1]);
  const n = bars.length+free.length;
  assert.ok(nodes.length<=12 && bars.length<=32);
  const matrix = Array.from({length:n},()=>Array(n+1).fill(0));
  for (const [m,[i,j,area]] of bars.entries()) {
    const v = nodes[j].map((x,d)=>x-nodes[i][d]);
    const length = Math.hypot(...v);
    matrix[m][m] = -length/(modulusGPa*1000*area);
    for (const [k,dof] of free.entries()) {
      const f = bars.length+k;
      const node = Math.floor(dof/2);
      const sign = node===j ? 1 : node===i ? -1 : 0;
      matrix[m][f] = matrix[f][m] = sign*v[dof%2]/length;
      if (node===loadNode) matrix[f][n] = force[dof%2];
      for (const [target,x,y] of added) if (node===target) matrix[f][n] = dof%2 ? y : x;
    }
  }
  for (let k=0;k<n;k++) {
    let pivot = k;
    for (let j=k+1;j<n;j++)
      if (Math.abs(matrix[j][k])>Math.abs(matrix[pivot][k])) pivot=j;
    [matrix[pivot],matrix[k]] = [matrix[k],matrix[pivot]];
    const divisor = matrix[k][k];
    assert.ok(Math.abs(divisor)>1e-14,"reference mechanism");
    for (let j=k;j<=n;j++) matrix[k][j] /= divisor;
    for (let i=0;i<n;i++) if (i!==k) {
      const multiplier = matrix[i][k];
      for (let j=k;j<=n;j++) matrix[i][j] -= multiplier*matrix[k][j];
    }
  }
  const displacements = nodes.map(()=>[0,0]);
  for (const [i,dof] of free.entries()) displacements[Math.floor(dof/2)][dof%2] = matrix[bars.length+i][n];
  const stresses = bars.map((b,i)=>matrix[i][n]/b[2]);
  return {displacements,stresses};
}

// A post-study control, never a proposal. For a fixed linear truss scaling all
// areas by k scales both displacement and stress by 1/k. This bounds only the
// family of *uniform* sections on the author's topology, not the global optimum.
export function uniformBenchmark(design,brief) {
  const uniform = {...design,bars:design.bars.map(([i,j])=>[i,j,100])};
  let maxMm=0, peakMPa=0;
  for (const [i,force] of brief.forcesN.entries()) {
    const {displacements,stresses} = reference(uniform,force,brief.additionalLoadsN?.[i]);
    maxMm = Math.max(maxMm,...displacements.map(v=>Math.hypot(...v)));
    peakMPa = Math.max(peakMPa,...stresses.map(Math.abs));
  }
  const areaMm2 = Math.max(1,100*maxMm/brief.displacementMm,100*peakMPa/brief.stressMPa);
  const length = uniform.bars.reduce((s,[i,j])=>{
    const [x,y] = uniform.nodes[i], [u,v] = uniform.nodes[j];
    return s+Math.hypot(x-u,y-v);
  },0);
  const stock = brief.sectionStockMm2?.filter(a=>a>=areaMm2).sort((a,b)=>a-b)[0];
  return {areaMm2,volumeCm3:length*areaMm2/1000,withinRange:areaMm2<=10000,
    ...(stock && {stockAreaMm2:stock,stockVolumeCm3:length*stock/1000})};
}

export function mixedSolution(design,force,row,result,added=[]) {
  const {displacements,stresses} = reference(design,force,added);
  assert.equal(result.nodes.length,displacements.length);
  assert.equal(result.elements.length,stresses.length);
  const errors = {displacementMm:0,stressMPa:0,energyJ:0};
  for (const [i,[u,v]] of displacements.entries()) {
    const {ux,uy} = result.nodes[i];
    close(1000*ux,u);
    close(1000*uy,v);
    errors.displacementMm = Math.max(errors.displacementMm,Math.hypot(1000*ux-u,1000*uy-v));
  }
  for (const [k,stress] of stresses.entries()) {
    close(row.stressesMPa[k],stress);
    close(result.elements[k].stress/1e6,stress);
    errors.stressMPa = Math.max(errors.stressMPa,Math.abs(result.elements[k].stress/1e6-stress));
  }
  close(row.maxMm,Math.max(...displacements.map(v=>Math.hypot(...v))));
  close(row.peakMPa,Math.max(...stresses.map(Math.abs)));
  const [x,y] = displacements[design.loadNode];
  const work = added.reduce((w,[node,fx,fy])=>w+displacements[node][0]*fx+displacements[node][1]*fy,
    x*force[0]+y*force[1]);
  const energy = work/2000;
  close(row.energyJ,energy);
  errors.energyJ = Math.abs(row.energyJ-energy);
  return errors;
}

export function checkInput(input, design, force, added=[]) {
  assert.equal(input.nodes.length,design.nodes.length);
  assert.equal(input.elements.length,design.bars.length);
  for (const [k,n] of input.nodes.entries()) {
    close(n.x*1000,design.nodes[k][0]);
    close(n.y*1000,design.nodes[k][1]);
    assert.equal(n.fix_x,k===design.pin);
    assert.equal(n.fix_y,k===design.pin || k===design.roller);
    const side = added.find(([id])=>id===k);
    assert.deepEqual([n.load_x,n.load_y],k===design.loadNode ? force : side ? side.slice(1) : [0,0]);
  }
  for (const [k,b] of input.elements.entries()) {
    const [i,j,area] = design.bars[k];
    assert.deepEqual([b.node_i,b.node_j],[i,j]);
    close(b.area*1e6,area);
    close(b.youngs_modulus/1e9,design.modulusGPa);
  }
}

export function compareSolves(doc, rows, triangular = true) {
  const {brief,designs} = doc, ids = new Set(), versions = new Set();
  const maxError = {displacementMm:0,stressMPa:0,energyJ:0};
  let best = null, smallest = Infinity;
  assert.equal(rows.length,designs.length*brief.forcesN.length);
  for (const [i, d] of designs.entries()) {
    const {design,results} = d;
    assert.equal(d.number,i+1);
    assert.equal(results.length,brief.forcesN.length);
    const volume = design.bars.reduce((sum,[a,b,area])=>{
      if (brief.sectionStockMm2) assert.ok(brief.sectionStockMm2.includes(area));
      const [[x1,y1],[x2,y2]] = [design.nodes[a],design.nodes[b]];
      return sum + area*Math.sqrt((x1-x2)**2+(y1-y2)**2)/1000;
    },0);
    close(d.volumeCm3,volume);
    let max = 0, peak = 0;
    for (const [k,row] of results.entries()) {
      const force = brief.forcesN[k];
      const stored = rows.find(s=>s.jobId===row.jobId);
      assert.equal(row.version,ids.size+1);
      assert.equal(stored.projectId,doc.jobGroup);
      assert.equal(stored.projectId,row.projectId);
      assert.equal(stored.versionId,row.versionId);
      assert.equal(stored.workerId,row.workerId);
      assert.match(row.workerId,/^rust-agent-rpc@owned-live-(agent|peer)$/);
      ids.add(stored.jobId);
      versions.add(stored.versionId);
      checkInput(stored.result.input,design,force,brief.additionalLoadsN?.[k]);
      close(row.maxMm,stored.result.max_displacement*1000);
      close(row.peakMPa,stored.result.max_stress/1e6);
      close(row.energyJ,stored.result.total_strain_energy);
      if (triangular) triangle(design,force,row);
      const errors = mixedSolution(design,force,row,stored.result,brief.additionalLoadsN?.[k]);
      for (const key of Object.keys(maxError)) maxError[key] = Math.max(maxError[key],errors[key]);
      max = Math.max(max,row.maxMm);
      peak = Math.max(peak,row.peakMPa);
    }
    close(max,d.maxMm);
    close(peak,d.peakMPa);
    assert.equal(d.pass,max<=brief.displacementMm && peak<=brief.stressMPa);
    if (d.pass && volume<smallest) { best = i+1; smallest = volume; }
  }
  assert.equal(ids.size,rows.length);
  assert.equal(versions.size,rows.length);
  assert.equal(doc.best,best);
  return maxError;
}

export async function verifyLibrary(request, api, doc, writes) {
  const read = async path => {
    const response = await request.get(api+"/api/v1/"+path,{maxRedirects:0});
    try {
      assert.equal(response.status(),200);
      return await response.json();
    } finally { await response.dispose(); }
  };
  const ids = [];
  for (const d of doc.designs) {
    for (const [k,row] of d.results.entries()) {
      const {job,result} = await read("jobs/"+encodeURIComponent(row.jobId));
      const {version} = await read("model-versions/"+encodeURIComponent(row.versionId));
      const saved = writes[1+2*ids.length], run = writes[2+2*ids.length];
      if (ids.length) assert.ok(saved.path.endsWith("/after/"+ids.at(-1)));
      assert.equal(version.model_id,doc.designs[0].results[0].modelId);
      assert.equal(version.project_id,doc.jobGroup);
      assert.equal(version.version_number,ids.length+1);
      assert.equal(version.version_id,row.versionId);
      assert.equal(job.model_version_id,row.versionId);
      assert.equal(run.body.model_version_id,row.versionId);
      assert.equal(job.status,"completed");
      assert.equal(job.job_id,row.jobId);
      for (const input of [saved.body.payload,version.payload,run.body,result.input])
        checkInput(input,d.design,doc.brief.forcesN[k],doc.brief.additionalLoadsN?.[k]);
      ids.push(row.versionId);
    }
  }
  const {versions} = await read("models/"+encodeURIComponent(doc.designs[0].results[0].modelId)+"/versions");
  assert.deepEqual(versions.map(v=>v.version_id).sort(),ids.sort());
}

export async function checkTrussViewport(frame, doc, rows) {
  const preview=frame.locator("[data-study-preview]");
  let reviewed=null;
  if (await frame.locator("[data-truss-follow]").count() && doc.best) {
    const best=doc.designs[doc.best-1];
    const max=metric=>best.results.reduce((a,b)=>metric(a)>=metric(b)?a:b);
    const governing=max(r=>Math.max(r.maxMm/doc.brief.displacementMm,r.peakMPa/doc.brief.stressMPa));
    const check=async row=>{
      assert.equal(await preview.getAttribute("data-review-job"),row.jobId);
      assert.equal(await frame.locator("[data-live-job]").getAttribute("data-live-job"),row.jobId);
      assert.equal(await preview.getAttribute("data-study-preview"),String(row.version));
    };
    await check(governing);
    assert.equal(await preview.getAttribute("data-review-design"),String(doc.best));
    await frame.locator("#study-peak-stress").click();
    const stress=max(r=>r.peakMPa);
    await check(stress);
    const {elements}=rows.find(row=>row.jobId===stress.jobId).result;
    const titles=await frame.locator("line.bar--base title").allTextContents();
    assert.equal(titles.length,best.design.bars.length);
    for (const [i,title] of titles.entries()) assert.ok(title.endsWith(elements[i].stress.toExponential(4)+" Pa"));
    await frame.locator("#study-peak-deformation").click();
    const displacement=max(r=>r.maxMm);
    await check(displacement);
    reviewed={governing:governing.jobId,stress:stress.jobId,displacement:displacement.jobId,
      geometry:await checkGeometry(frame,best.design,rows,displacement)};
    await frame.locator("#study-return-head").click();
    assert.equal(await preview.count(),0);
    assert.equal(await frame.locator("[data-live-job]").getAttribute("data-live-job"),doc.designs.at(-1).results.at(-1).jobId);
  }
  const {design,results}=doc.designs.at(-1);
  return {...await checkGeometry(frame,design,rows,results.at(-1)),reviewed};
}

async function checkGeometry(frame, design, rows, result) {
  const { nodes } = rows.find(row => row.jobId === result.jobId).result;
  const geometry = await frame.locator("svg[data-line-scale]").evaluate(svg => {
    const box = svg.querySelector("clipPath rect");
    const segments = selector => Array.from(svg.querySelectorAll(selector), line =>
      ["x1", "y1", "x2", "y2"].map(key => Number(line.getAttribute(key))));
    return {
      scale: Number(svg.getAttribute("data-line-scale")),
      label: svg.querySelector("[data-truss-scale]")?.getAttribute("data-truss-scale"),
      clip: ["x", "y", "width", "height"].map(key => Number(box.getAttribute(key))),
      base: segments("line.bar--base"), deformed: segments("line.bar--deformed-truss"),
    };
  });
  const { base, deformed, scale, clip: [x, y, width, height] } = geometry;
  if (geometry.label!==undefined) assert.equal(Number(geometry.label),scale);
  assert.equal(base.length, design.bars.length);
  assert.equal(deformed.length, base.length);
  assert.ok(scale > 0 && Number.isFinite(scale));
  const [i, j] = design.bars[0];
  const px = Math.hypot(base[0][0]-base[0][2], base[0][1]-base[0][3]) /
    Math.hypot(nodes[i].x-nodes[j].x, nodes[i].y-nodes[j].y);
  for (const [index, [a,b]] of design.bars.entries()) {
    for (const [offset, node] of [[0, nodes[a]], [2, nodes[b]]]) {
      const X = deformed[index][offset], Y = deformed[index][offset + 1];
      assert.ok(X > x && X < x + width && Y > y && Y < y + height, "deformed member is clipped");
      close(X, base[index][offset] + node.ux * scale * px);
      close(Y, base[index][offset + 1] - node.uy * scale * px);
    }
  }
  return geometry;
}
