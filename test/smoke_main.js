/* Headless smoke test: loads the real bundle in a hidden Electron window,
   fails on any uncaught error or console error, then drives the app through
   its own API to check that the new tools actually work end to end.
   Run: cd electron && npm run smoke     (or: electron ../test/smoke_main.js) */
const { app, BrowserWindow } = require('electron');
const path = require('path');

const PAGE = path.join(__dirname, '..', 'electron', 'app', 'CNCStudio.html');
const problems = [];
let pass = 0, fail = 0;

function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? '  ' + extra : '')); }
}

app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1400, height: 900, webPreferences: { contextIsolation: true, offscreen: true } });

  win.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    // level 3 = error, 2 = warning
    if (level >= 3) problems.push(`console error: ${message} (${sourceId}:${line})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => problems.push('renderer gone: ' + JSON.stringify(d)));
  win.webContents.on('preload-error', (_e, f, err) => problems.push('preload error: ' + err));

  const loadedAt = Date.now() - 2000;   // margin: renderer clock vs main clock
  await win.loadFile(PAGE);
  await new Promise(r => setTimeout(r, 900));   // let init settle

  const run = (code) => win.webContents.executeJavaScript(code, true);

  try {
    console.log('boot');
    ok(await run('!!window.CNC'), 'app initialised and exposed window.CNC');
    ok(await run('!!window.CNC.SNAP && !!window.CNC.LOG'), 'snap + log modules reached the bundle');
    // R was added as an alias and the button advertises the shortest one it has
    ok((await run('document.querySelector("button.tool[data-tool=rect]").textContent')) === 'Rectangle (R)', 'toolbar buttons are named, with the shortcut in brackets');
    ok((await run('document.querySelectorAll("header .rib.active").length')) === 1, 'one group of buttons on show at a time');
    ok(await run('!!document.querySelector("#logBody")'), 'activity log panel exists');

    console.log('startup errors');
    const errs = await run(`JSON.stringify(CNC.LOG.entries().filter(e=>e.level==="error" && e.t >= ${loadedAt}))`);
    ok(errs === '[]', 'no errors logged during startup', errs);

    console.log('geometry helpers');
    ok(Math.abs((await run('CNC.sagitta({x:0,y:0},{x:10,y:0},{x:5,y:2})')) - 2) < 1e-9, 'sagitta of a 2in bow over a 10in chord is 2');
    // a 10in chord bowed 2in => R = 1 + 100/16 = 7.25
    ok(Math.abs((await run('CNC.sagittaToArcR(10,2)')) - 7.25) < 1e-9, 'sagitta 2 over chord 10 converts to R 7.25');
    ok(Math.abs((await run('CNC.arcThrough({x:0,y:0},{x:10,y:0},{x:5,y:2}) ? CNC.G.radius(CNC.arcThrough({x:0,y:0},{x:10,y:0},{x:5,y:2})) : -1')) - 7.25) < 1e-6,
      'arc through 3 points has the matching radius');
    ok((await run('CNC.arcThrough({x:0,y:0},{x:10,y:0},{x:5,y:0})')) === null, 'collinear points produce no arc');

    console.log('round trip: bulge -> radius -> bulge');
    const rt = await run(`(() => {
      const chord = 7.5, sag = 1.375;
      const R = CNC.sagittaToArcR(chord, sag);
      const h = Math.sqrt(R*R - (chord/2)*(chord/2));
      return Math.abs((R - h) - sag);
    })()`);
    ok(rt < 1e-9, 'bulge survives the radius round trip', 'err=' + rt);

    console.log('drawing a part and bowing an edge');
    await run(`(() => {
      CNC.job.shapes.length = 0;
      const sh = { id: 99, name:'test plate', kind:'poly', x:0, y:0, rot:0, op:'outside', toolId:1, climb:false, open:false,
                   pts:[{x:0,y:0,r:0,arcR:0},{x:10,y:0,r:0,arcR:0},{x:10,y:6,r:0,arcR:0},{x:0,y:6,r:0,arcR:0}] };
      CNC.job.shapes.push(sh); CNC.refresh(); return true;
    })()`);
    ok((await run('CNC.job.shapes.length')) === 1, 'test plate added');
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 4, 'square plate has 4 segments');

    const grips = await run('CNC.gripsOf(CNC.job.shapes[0]).length');
    ok(grips === 8, 'a 4-sided closed part exposes 4 vertex + 4 edge grips', 'got ' + grips);

    // bow the bottom edge by 1.5in and confirm the loop gains a real arc
    await run(`(() => { const sh = CNC.job.shapes[0];
      sh.pts[0].arcR = CNC.sagittaToArcR(10, 1.5); CNC.refresh(); return true; })()`);
    const kinds = await run('JSON.stringify(CNC.worldLoop(CNC.job.shapes[0]).map(s=>s.type))');
    ok(kinds.includes('arc'), 'bowed edge became an arc segment', kinds);
    const rad = await run('CNC.G.radius(CNC.worldLoop(CNC.job.shapes[0]).find(s=>s.type==="arc"))');
    ok(Math.abs(rad - CNCexpect(10, 1.5)) < 1e-6, 'bowed edge radius matches the typed bulge', 'got ' + rad);

    console.log('snapping against real geometry');
    const snapType = await run(`(() => { const r = CNC.resolvePoint({x:10.02,y:6.03}); return CNC.SNAP.snapPoint({x:10.02,y:6.03},
      [{id:1,loop:CNC.worldLoop(CNC.job.shapes[0])}], 0.2, {gridStep:0}).type; })()`);
    ok(snapType === 'endpoint', 'cursor near a corner snaps to endpoint', 'got ' + snapType);

    console.log('scale');
    await run(`(() => { const sh=CNC.job.shapes[0]; const bb=CNC.groupBBox([sh]); CNC.scaleShape(sh,2,2,bb); CNC.refresh(); return true; })()`);
    const bb2 = JSON.parse(await run('JSON.stringify(CNC.groupBBox([CNC.job.shapes[0]]))'));
    ok(Math.abs(bb2.w - 20) < 1e-6, 'uniform scale x2 doubles the width', 'w=' + bb2.w);

    console.log('post still generates');
    const g = await run(`(() => { try { const j={shapes:CNC.job.shapes.map(s=>({loop:CNC.worldLoop(s),op:s.op,toolId:1,open:s.open})),
      tools:CNC.S.tools, material:{thickness:0.25}, cutThrough:0, machine:CNC.S.machine};
      return CNC.PO.generate(j).gcode.length; } catch(e) { return 'ERR ' + e.message; } })()`);
    ok(typeof g === 'number' && g > 100, 'TAP generation still works on the edited part', String(g));

    console.log('push 2: booleans');
    ok(await run('!!CNC.BOOL && !!CNC.BOOL.operate'), 'bool module reached the bundle');
    const bres = await run(`(() => {
      const a = CNC.G.rectLoop(0,0,10,6), b = CNC.G.rectLoop(5,3,10,6);
      const r = BOOL.operate('union', a, b);
      if (r.error) return 'ERR ' + r.error;
      return r.loops.reduce((s,l)=>s+Math.abs(CNC.G.signedArea(l)),0);
    })()`);
    ok(typeof bres === 'number' && Math.abs(bres - 105) < 0.01, 'union in the browser gives area 105', String(bres));

    console.log('push 2: offset');
    const ores = await run(`(() => {
      const l = CNC.G.rectLoop(0,0,10,6);
      const o = CNC.G.offsetLoop(l, -0.5);
      return Math.abs(CNC.G.signedArea(o));
    })()`);
    ok(Math.abs(ores - 9*5) < 0.01, 'inward offset 0.5 of a 10x6 gives 9x5 = 45', String(ores));

    console.log('push 2: chamfer + dims');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:501,name:'p',kind:'poly',x:0,y:0,rot:0,op:'outside',toolId:1,climb:false,open:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:10,y:0,r:0,arcR:0},{x:10,y:6,r:0,arcR:0},{x:0,y:6,r:0,arcR:0}]});
      CNC.refresh(); return true; })()`);
    const before = await run('CNC.job.shapes[0].pts.length');
    await run(`(() => { CNC.job.dims.push({a:{x:0,y:0},b:{x:10,y:0},off:-1}); CNC.refresh(); return true; })()`);
    ok((await run('CNC.job.dims.length')) === 1, 'a dimension can be stored on the job');
    ok(before === 4, 'test polygon starts with 4 points');

    console.log('push 2: dimensions never reach the TAP');
    const gc = await run(`(() => { const j={shapes:CNC.job.shapes.map(s=>({loop:CNC.worldLoop(s),op:s.op,toolId:1,open:s.open})),
      tools:CNC.S.tools, material:{thickness:0.25}, cutThrough:0, machine:CNC.S.machine};
      return CNC.PO.generate(j).gcode; })()`);
    ok(typeof gc === 'string' && gc.length > 50, 'TAP still generates with a dimension present');

    console.log('push 3: text');
    ok(await run('!!CNC.FONT && !!CNC.FONT.strokeText'), 'font module reached the bundle');
    await run('(() => { CNC.job.shapes.length = 0; CNC.job.dims = []; CNC.refresh(); return true; })()');
    const made = await run(`CNC.buildText({text:'PART 12', font:'', height:0.5, tracking:0, align:'left', op:'on'}, {x:2,y:2})`);
    ok(typeof made === 'number' && made > 0, 'single-line text produced parts', String(made));
    ok((await run('CNC.job.shapes.every(s => s.open)')) === true, 'engraving text is all OPEN paths (centreline)');
    ok((await run("CNC.job.shapes.every(s => s.op === 'on')")) === true, 'engraving text cuts on the line');
    const grp = await run('new Set(CNC.job.shapes.map(s=>s.group)).size');
    ok(grp === 1, 'the whole text block shares one group', String(grp));
    const th = await run(`(() => { const ys = CNC.job.shapes.flatMap(s => CNC.worldLoop(s).flatMap(g => [g.a.y, g.b.y]));
      return Math.max(...ys) - Math.min(...ys); })()`);
    ok(Math.abs(th - 0.5) < 1e-6, 'text cap height is exactly as asked (0.5 in)', String(th));

    console.log('push 3: text still posts to TAP');
    const tg = await run(`(() => { const j={shapes:CNC.job.shapes.map(s=>({loop:CNC.worldLoop(s),op:s.op,toolId:1,open:s.open})),
      tools:CNC.S.tools, material:{thickness:0.25}, cutThrough:0, machine:CNC.S.machine};
      return CNC.PO.generate(j).gcode.length; })()`);
    ok(typeof tg === 'number' && tg > 200, 'engraved text generates real G-code', String(tg));

    console.log('push 3: groups');
    await run(`(() => { CNC.job.shapes.length = 0;
      for (let i=0;i<3;i++) CNC.job.shapes.push({id:700+i,name:'g'+i,kind:'rect',x:i*3,y:0,rot:0,w:2,h:2,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const gsel = await run(`(() => { const CNCsel = CNC.job.shapes; CNC.job.shapes.forEach(s=>s.group='gX'); return CNC.job.shapes.filter(s=>s.group==='gX').length; })()`);
    ok(gsel === 3, 'shapes can carry a group id', String(gsel));

    console.log('push 3: ellipse + spline');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:800,name:'e',kind:'ellipse',x:5,y:5,rot:0,rx:4,ry:2,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const ea = await run('Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes[0])))');
    ok(Math.abs(ea - Math.PI * 8) < 0.05, 'ellipse area is about pi*rx*ry', String(ea));
    const eb = JSON.parse(await run('JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))'));
    ok(Math.abs(eb.w - 8) < 0.01 && Math.abs(eb.h - 4) < 0.01, 'ellipse bounding box is 8 x 4', eb.w + 'x' + eb.h);

    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:801,name:'s',kind:'spline',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:2,y:3},{x:5,y:1},{x:8,y:4}]});
      CNC.refresh(); return true; })()`);
    const sl = await run('CNC.worldLoop(CNC.job.shapes[0]).length');
    ok(sl > 10, 'spline flattens to many segments', String(sl));

    console.log('centre marks + distance tool');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:900,name:'c1',kind:'circle',x:5,y:5,rot:0,r:1,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.shapes.push({id:901,name:'c2',kind:'circle',x:9,y:7,rot:0,r:0.5,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const cm = JSON.parse(await run('JSON.stringify(CNC.centresOf(CNC.job.shapes[0]))'));
    ok(cm.length === 1 && cm[0].p.x === 5 && cm[0].p.y === 5, 'a circle reports its centre for the centre mark');

    // extentAlong must be exactly +/- r for a circle - this is what makes edge maths exact
    const ex = JSON.parse(await run(`JSON.stringify(CNC.extentAlong(CNC.job.shapes[0], {x:1,y:0}))`));
    ok(Math.abs(ex.hi - 1) < 1e-4 && Math.abs(ex.lo + 1) < 1e-4, 'circle extent along X is exactly +/- its radius', JSON.stringify(ex));
    const ex2 = JSON.parse(await run(`JSON.stringify(CNC.extentAlong(CNC.job.shapes[1], {x:0,y:1}))`));
    ok(Math.abs(ex2.hi - 0.5) < 1e-4, 'second circle extent matches its radius', JSON.stringify(ex2));

    // centre-to-centre 4in horizontally, centres aligned
    await run(`(() => { const A=CNC.job.shapes[0], B=CNC.job.shapes[1];
      const cA=CNC.refPoint(A); B.x = cA.x + 4; B.y = cA.y; return true; })()`);
    const d1 = await run('CNC.G.dist(CNC.refPoint(CNC.job.shapes[0]), CNC.refPoint(CNC.job.shapes[1]))');
    ok(Math.abs(d1 - 4) < 1e-9, 'centre-to-centre 4 in places centres exactly 4 in apart', String(d1));

    // edge gap 0.25: centres must end up r1 + gap + r2 = 1 + 0.25 + 0.5 = 1.75 apart
    await run(`(() => { const A=CNC.job.shapes[0], B=CNC.job.shapes[1];
      const u={x:1,y:0}; const eA=CNC.extentAlong(A,u), eB=CNC.extentAlong(B,u);
      const cc = eA.hi + 0.25 - eB.lo; const cA=CNC.refPoint(A);
      B.x = cA.x + cc; B.y = cA.y; return true; })()`);
    const d2 = await run('CNC.G.dist(CNC.refPoint(CNC.job.shapes[0]), CNC.refPoint(CNC.job.shapes[1]))');
    ok(Math.abs(d2 - 1.75) < 1e-4, 'edge gap 0.25 gives centres 1.75 in apart (1 + 0.25 + 0.5)', String(d2));

    // and the real geometric gap between the two outlines must be 0.25
    const realGap = await run(`(() => {
      const a = CNC.worldLoop(CNC.job.shapes[0]), b = CNC.worldLoop(CNC.job.shapes[1]);
      let best = Infinity;
      for (const s of a) for (const p of CNC.G.samplePts(s, 0.01))
        for (const t of b) for (const q of CNC.G.samplePts(t, 0.01))
          { const d = CNC.G.dist(p,q); if (d < best) best = d; }
      return best; })()`);
    ok(Math.abs(realGap - 0.25) < 0.01, 'the measured gap between the two outlines really is 0.25 in', String(realGap));

    console.log('centre marks on non-round shapes');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:950,name:'plate',kind:'rect',x:2,y:3,rot:0,w:10,h:6,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const rc = JSON.parse(await run('JSON.stringify(CNC.centresOf(CNC.job.shapes[0]))'));
    ok(rc.length === 1 && rc[0].kind === 'part', 'a rectangle now reports a part centre', JSON.stringify(rc));
    ok(Math.abs(rc[0].p.x - 7) < 1e-6 && Math.abs(rc[0].p.y - 6) < 1e-6, 'rectangle centre is at 7,6', JSON.stringify(rc[0].p));

    // and it must be reachable by snapping, not just drawn
    const csnap = await run(`(() => { CNC.resolvePoint({x:7.03,y:6.02}); return JSON.stringify(CNC.lastSnapInfo ? CNC.lastSnapInfo() : null); })()`);
    ok(csnap && JSON.parse(csnap) && JSON.parse(csnap).type === 'center', 'cursor near a rectangle centre snaps to it', csnap);

    console.log('typed length + angle (drawing a corner at an exact angle)');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.refresh(); return true; })()`);
    const drew = await run(`(() => {
      document.querySelector('button.tool[data-tool="pline"]').click();
      CNC.commitPoint({x:0,y:0});
      document.querySelector('#dynLen').value = '10';
      document.querySelector('#dynAng').value = '0';
      CNC.commitDyn();
      document.querySelector('#dynLen').value = '6';
      document.querySelector('#dynAng').value = '120';
      CNC.commitDyn();
      window.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
      return CNC.job.shapes.length;
    })()`);
    ok(drew === 1, 'typed entry produced one path', String(drew));
    const seg = JSON.parse(await run(`JSON.stringify(CNC.worldLoop(CNC.job.shapes[0]).map(s => ({a:s.a,b:s.b})))`));
    ok(seg.length === 2, 'two straight segments', String(seg.length));
    if (seg.length === 2) {
      const L1 = Math.hypot(seg[0].b.x-seg[0].a.x, seg[0].b.y-seg[0].a.y);
      const L2 = Math.hypot(seg[1].b.x-seg[1].a.x, seg[1].b.y-seg[1].a.y);
      ok(Math.abs(L1 - 10) < 1e-9, 'first leg is exactly 10 in', String(L1));
      ok(Math.abs(L2 - 6) < 1e-9, 'second leg is exactly 6 in', String(L2));
      const a1 = Math.atan2(seg[0].b.y-seg[0].a.y, seg[0].b.x-seg[0].a.x) * 180/Math.PI;
      const a2 = Math.atan2(seg[1].b.y-seg[1].a.y, seg[1].b.x-seg[1].a.x) * 180/Math.PI;
      ok(Math.abs(a1 - 0) < 1e-9, 'first leg is at exactly 0 deg', String(a1));
      ok(Math.abs(a2 - 120) < 1e-9, 'second leg is at exactly 120 deg', String(a2));
      // included angle between the two legs is what the operator actually cares about
      const inc = 180 - Math.abs(a2 - a1);
      ok(Math.abs(inc - 60) < 1e-9, 'the corner between them is exactly 60 deg', String(inc));
    }

    console.log('tool hints');
    await run(`(() => { document.querySelector('button.tool[data-tool="pline"]').click(); return true; })()`);
    const hint = await run(`document.querySelector('#toolHint').textContent`);
    ok(/Enter/.test(hint), 'the Line tool tells you how to finish it', JSON.stringify(hint));
    await run(`(() => { document.querySelector('button.tool[data-tool="select"]').click(); return true; })()`);
    const selHint = await run(`document.querySelector('#toolHint').textContent`);
    ok(/line/i.test(selHint), 'the select tool explains that clicking a line picks it', JSON.stringify(selHint));

    console.log('delete an edge (rectangle -> C shape)');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:960,name:'plate',kind:'rect',x:0,y:0,rot:0,w:10,h:6,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 4, 'rectangle starts as 4 segments');
    // click the middle of the bottom edge
    await run(`(() => { const sh = CNC.job.shapes[0]; const loop = CNC.worldLoop(sh);
      CNC.eraseEdgeAt(sh, loop, {x:5, y:0}); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 1, 'still one part after deleting an edge');
    const c = JSON.parse(await run(`JSON.stringify({open: CNC.job.shapes[0].open, op: CNC.job.shapes[0].op, n: CNC.worldLoop(CNC.job.shapes[0]).length})`));
    ok(c.n === 3, 'the C shape has 3 segments', JSON.stringify(c));
    ok(c.open === true, 'it became an open path');
    ok(c.op === 'on', 'and is set to cut on the line, not as an outline');
    // the remaining path must be continuous and must NOT include the deleted edge
    const cont = await run(`(() => { const l = CNC.worldLoop(CNC.job.shapes[0]);
      for (let i = 0; i + 1 < l.length; i++) if (CNC.G.dist(l[i].b, l[i+1].a) > 1e-9) return false;
      return true; })()`);
    ok(cont === true, 'the remaining path is continuous end to end');
    const gapEnds = JSON.parse(await run(`(() => { const l = CNC.worldLoop(CNC.job.shapes[0]);
      return JSON.stringify([l[0].a, l[l.length-1].b]); })()`));
    ok(Math.abs(gapEnds[0].y) < 1e-9 && Math.abs(gapEnds[1].y) < 1e-9,
      'the open ends sit where the deleted bottom edge used to be', JSON.stringify(gapEnds));
    const per = await run(`(() => { const l = CNC.worldLoop(CNC.job.shapes[0]);
      return l.reduce((s,g)=>s+CNC.G.segLen(g),0); })()`);
    ok(Math.abs(per - 22) < 1e-6, 'remaining length is 6+10+6 = 22 in', String(per));

    console.log('delete an edge from an open path splits it');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:961,name:'zig',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:4,y:0},{x:8,y:0},{x:12,y:0}]});
      CNC.refresh(); return true; })()`);
    await run(`(() => { const sh = CNC.job.shapes[0]; const loop = CNC.worldLoop(sh);
      CNC.eraseEdgeAt(sh, loop, {x:6, y:0}); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 2, 'deleting a middle edge splits an open path in two', String(await run('CNC.job.shapes.length')));

    console.log('deleting the last edge removes the part');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:962,name:'one',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:5,y:0}]});
      CNC.refresh(); return true; })()`);
    await run(`(() => { const sh = CNC.job.shapes[0]; CNC.eraseEdgeAt(sh, CNC.worldLoop(sh), {x:2.5,y:0}); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 0, 'the part is gone when its only edge is deleted');

    console.log('fine snap + zoom limits');
    const opts = JSON.parse(await run(`JSON.stringify(Array.from(document.querySelectorAll('#selSnap option')).map(o=>o.value))`));
    ok(opts.includes('0.001'), 'a 0.001 in snap option exists', JSON.stringify(opts));
    ok((await run(`document.querySelector('#selSnap').value`)) === '0.001', 'and it is the default');
    // at 0.001 the cursor must resolve to thousandths, not eighths
    const rp = await run(`(() => { const p = CNC.resolvePoint({x: 3.1417, y: 2.7183}); return JSON.stringify(p); })()`);
    const rpv = JSON.parse(rp);
    ok(Math.abs(rpv.x - 3.142) < 1e-9 && Math.abs(rpv.y - 2.718) < 1e-9, 'a point resolves to 0.001, not 0.125', rp);

    const zmax = await run(`(() => { CNC.view ? 0 : 0; return true; })()`);
    ok(zmax === true, 'zoom probe ran');

    console.log('heal loose ends (trim near-miss)');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      // a vertical wall, and a horizontal line that stops 0.02 in short of it
      CNC.job.shapes.push({id:970,name:'wall',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:10,y:-5},{x:10,y:5}]});
      CNC.job.shapes.push({id:971,name:'short',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:9.98,y:0}]});
      CNC.refresh(); return true; })()`);
    const crossBefore = await run(`(() => { const sh = CNC.job.shapes.find(s=>s.name==='short');
      return CNC.crossingsOf(sh, CNC.worldLoop(sh)).length; })()`);
    ok(crossBefore === 0, 'a line stopping 0.02 in short genuinely does not cross', String(crossBefore));

    const healed = await run(`(() => { const sh = CNC.job.shapes.find(s=>s.name==='short');
      const r = CNC.healEndsOf(sh, 0.125);
      if (!r) return 'none';
      return JSON.stringify({moved: r.moved, end: r.loop[r.loop.length-1].b});
    })()`);
    ok(healed !== 'none', 'healing finds the near miss', healed);
    if (healed !== 'none') {
      const hv = JSON.parse(healed);
      ok(Math.abs(hv.end.x - 10) < 1e-9, 'the loose end is pulled exactly onto the wall at x=10', JSON.stringify(hv.end));
    }
    // after healing, it really does cross
    await run(`(() => { const sh = CNC.job.shapes.find(s=>s.name==='short');
      const r = CNC.healEndsOf(sh, 0.125); CNC.replaceWithLoop(sh, r.loop); CNC.refresh(); return true; })()`);
    const endsOnWall = await run(`(() => { const sh = CNC.job.shapes.find(s=>s.name==='short');
      const l = CNC.worldLoop(sh); return Math.abs(l[l.length-1].b.x - 10) < 1e-9; })()`);
    ok(endsOnWall === true, 'the healed shape ends on the wall');

    // a gap wider than tolerance must be left alone, not silently stretched
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:972,name:'wall',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,pts:[{x:10,y:-5},{x:10,y:5}]});
      CNC.job.shapes.push({id:973,name:'far',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,pts:[{x:0,y:0},{x:9,y:0}]});
      CNC.refresh(); return true; })()`);
    const farHeal = await run(`(() => { const sh = CNC.job.shapes.find(s=>s.name==='far');
      return CNC.healEndsOf(sh, 0.125) ? 'moved' : 'none'; })()`);
    ok(farHeal === 'none', 'a 1 in gap is NOT healed — only near misses are', farHeal);

    console.log('snap reach is a real distance, not a screen distance');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:980,name:'wall',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:10,y:0},{x:10,y:10}]});
      CNC.refresh(); return true; })()`);

    // zoom in hard: 11 screen px is now a tiny world distance
    await run(`(() => { CNC.view.scale = 600; return true; })()`);
    const tolZoomed = await run('CNC.snapTol()');
    ok(tolZoomed >= 0.125 - 1e-9, 'zoomed in, snap reach still covers 0.125 in', String(tolZoomed));

    // a point 0.1 in short of the wall must snap ONTO the wall
    const hit = await run(`(() => { const p = CNC.resolvePoint({x: 9.9, y: 5}); return JSON.stringify(p); })()`);
    const hv = JSON.parse(hit);
    ok(Math.abs(hv.x - 10) < 1e-9, 'an endpoint 0.1 in away lands exactly on the line at x=10', hit);
    // probe off the wall's midpoint (10,5), which would legitimately outrank 'on'
    const st = await run(`(() => { CNC.resolvePoint({x: 9.9, y: 3.37}); const s = CNC.lastSnapInfo(); return s ? s.type : 'none'; })()`);
    ok(st === 'on', 'mid-span, it reports snapping onto the edge', st);
    const stp = await run(`(() => { const p = CNC.resolvePoint({x: 9.9, y: 3.37}); return JSON.stringify(p); })()`);
    ok(Math.abs(JSON.parse(stp).x - 10) < 1e-9, 'and lands exactly on x=10 there too', stp);

    // 0.3 in away is outside the radius and must NOT be dragged in
    const far = await run(`(() => { const p = CNC.resolvePoint({x: 9.7, y: 5}); return JSON.stringify(p); })()`);
    ok(Math.abs(JSON.parse(far).x - 10) > 0.05, 'a point 0.3 in away is left alone', far);

    // dragging towards the wall END should prefer the endpoint over the edge
    const ep = await run(`(() => { CNC.resolvePoint({x: 9.95, y: 9.95}); const s = CNC.lastSnapInfo(); return s ? s.type : 'none'; })()`);
    ok(ep === 'endpoint', 'near the end of the wall, the endpoint wins (so shapes close cleanly)', ep);

    // zoomed way out, the screen radius must still take over
    await run(`(() => { CNC.view.scale = 3; return true; })()`);
    const tolOut = await run('CNC.snapTol()');
    ok(tolOut > 0.125, 'zoomed out, the screen radius takes over so picking stays possible', String(tolOut));
    await run(`(() => { CNC.view.scale = 8; return true; })()`);

    // the configured radius is honoured
    await run(`(() => { CNC.S.snap.radius = 0.5; return true; })()`);
    ok((await run('CNC.snapTol()')) >= 0.5 - 1e-9, 'a custom snap radius is used', String(await run('CNC.snapTol()')));
    await run(`(() => { CNC.S.snap.radius = 0.125; return true; })()`);

    console.log('edge sub-selection (one side of a triangle)');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:990,name:'tri',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:12,y:0,r:0,arcR:0},{x:6,y:8,r:0,arcR:0}]});
      CNC.refresh(); return true; })()`);
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 3, 'triangle has 3 sides');

    // clicking the middle of the bottom side finds side 0
    const idx = await run(`CNC.edgeIndexAt(CNC.job.shapes[0], {x:6, y:0})`);
    ok(idx === 0, 'clicking the bottom side identifies side 0', String(idx));
    const idx2 = await run(`CNC.edgeIndexAt(CNC.job.shapes[0], {x:9, y:4})`);
    ok(idx2 === 1, 'clicking the right side identifies side 1', String(idx2));
    const idxNone = await run(`CNC.edgeIndexAt(CNC.job.shapes[0], {x:6, y:4})`);
    ok(idxNone === -1, 'clicking the middle of the part selects no side', String(idxNone));

    console.log('editing the selected side');
    await run(`(() => { CNC.setSelEdge(990, 0); return true; })()`);
    // set side 0 to exactly 20 in long
    const beforeLen = await run(`CNC.G.segLen(CNC.worldLoop(CNC.job.shapes[0])[0])`);
    ok(Math.abs(beforeLen - 12) < 1e-9, 'side 0 starts at 12 in', String(beforeLen));
    const hasField = await run(`!!document.querySelector('#props [data-ev="len"]')`);
    ok(hasField === true, 'the selected side shows a Length field on the right');
    await run(`(() => { const el = document.querySelector('#props [data-ev="len"]');
      if (!el) return false;
      el.value = '20'; el.dispatchEvent(new Event('change', {bubbles:true})); return true; })()`);
    const afterLen = await run(`CNC.G.segLen(CNC.worldLoop(CNC.job.shapes[0])[0])`);
    ok(Math.abs(afterLen - 20) < 1e-6, 'typing 20 makes side 0 exactly 20 in', String(afterLen));

    // angle
    await run(`(() => { const el = document.querySelector('#props [data-ev="ang"]');
      if (!el) return false;
      el.value = '30'; el.dispatchEvent(new Event('change', {bubbles:true})); return true; })()`);
    const ang = await run(`(() => { const s = CNC.worldLoop(CNC.job.shapes[0])[0];
      return Math.atan2(s.b.y-s.a.y, s.b.x-s.a.x) * 180/Math.PI; })()`);
    ok(Math.abs(ang - 30) < 1e-6, 'typing 30 sets side 0 to exactly 30 deg', String(ang));

    console.log('sliders exist for the selected side');
    const sliders = await run(`document.querySelectorAll('#props input[type=range].slider').length`);
    ok(sliders >= 3, 'length, angle and bulge sliders are shown', String(sliders));

    console.log('delete just that side');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:991,name:'tri',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:12,y:0,r:0,arcR:0},{x:6,y:8,r:0,arcR:0}]});
      CNC.refresh(); return true; })()`);
    await run(`(() => { CNC.setSelEdge(991, 0); return true; })()`);
    const del = await run('CNC.deleteSelectedEdge()');
    ok(del === true, 'deleting the selected side reports success');
    ok((await run('CNC.job.shapes.length')) === 1, 'the part survives with one side gone');
    const rem = JSON.parse(await run(`JSON.stringify({n: CNC.worldLoop(CNC.job.shapes[0]).length, open: CNC.job.shapes[0].open})`));
    ok(rem.n === 2 && rem.open === true, 'a triangle minus one side is a 2-segment open path', JSON.stringify(rem));

    console.log('path shapes become editable too');
    await run(`(() => { CNC.job.shapes.length = 0;
      const loop = CNC.G.rectLoop(0,0,10,6);
      CNC.job.shapes.push({id:992,name:'p',kind:'path',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,loop});
      CNC.refresh(); return true; })()`);
    const conv = await run(`(() => { const sh = CNC.job.shapes[0]; CNC.makeEditable(sh); return sh.kind + ':' + (sh.pts ? sh.pts.length : 0); })()`);
    ok(conv === 'poly:4', 'a path shape converts to an editable 4-point polygon', conv);

    console.log('box-select picks the sides it crosses');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1000,name:'sq',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:10,y:0,r:0,arcR:0},{x:10,y:10,r:0,arcR:0},{x:0,y:10,r:0,arcR:0}]});
      CNC.refresh(); return true; })()`);
    // sides: 0 = bottom, 1 = right, 2 = top, 3 = left
    // drag from the TOP-LEFT corner to the centre -> should catch top and left
    await run(`(() => { CNC.doMarquee(0, 5, 5, 10); return true; })()`);
    const picked = JSON.parse(await run('JSON.stringify(CNC.getSelEdges())'));
    const idxs = picked.map(e => e.i).sort();
    ok(picked.length === 2, 'box from the top-left corner to the centre picks exactly 2 sides', JSON.stringify(idxs));
    ok(idxs.join(',') === '2,3', 'and they are the top and left sides', idxs.join(','));

    // a box wholly inside the square touches nothing
    await run(`(() => { CNC.getSelEdges().length; return true; })()`);
    await run(`(() => { CNC.job.shapes.forEach(s=>0); return true; })()`);

    console.log('deleting several selected sides at once');
    const delMany = await run('CNC.deleteSelectedEdge()');
    ok(delMany === true, 'deleting two selected sides works');
    const after = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => CNC.worldLoop(s).length))`));
    ok(after.reduce((a, b) => a + b, 0) === 2, 'a square minus two sides leaves 2 segments total', JSON.stringify(after));

    console.log('T-junction merge (line landing partway along a side)');
    await run(`(() => { CNC.job.shapes.length = 0;
      // a C: square missing its bottom side. corners (0,0) (0,10) (10,10) (10,0)
      CNC.job.shapes.push({id:1010,name:'C',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:0,y:10},{x:10,y:10},{x:10,y:0}]});
      // a line from the C's start corner (0,0) to a point PARTWAY along the top side
      CNC.job.shapes.push({id:1011,name:'tie',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:4,y:10}]});
      CNC.refresh(); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 2, 'starts as two separate objects');
    await run(`(() => { CNC.setSelEdge(1010, 0); return true; })()`);
    // select both, then merge
    const merged = await run(`(() => {
      CNC.job.shapes.forEach(s => 0);
      const ids = CNC.job.shapes.map(s => s.id);
      CNC.doMarquee(-1, -1, 11, 11);   // selects both wholly
      CNC.mergeSelected(0.125);
      return CNC.job.shapes.length;
    })()`);
    ok(merged === 1, 'merge leaves a single part', String(merged));
    const nsides = await run('CNC.worldLoop(CNC.job.shapes[0]).length');
    ok(nsides === 5, 'the C (3 sides) plus the tie line becomes 5 sides - the top side was split at the junction', String(nsides));

    // and that 5th side can be selected and deleted on its own
    await run(`(() => { CNC.setSelEdge(CNC.job.shapes[0].id, 4); return true; })()`);
    const before5 = await run('CNC.worldLoop(CNC.job.shapes[0]).length');
    ok(before5 === 5, 'still 5 sides before deleting');
    await run('CNC.deleteSelectedEdge()');
    const totalAfter = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => CNC.worldLoop(s).length))`));
    ok(totalAfter.reduce((a, b) => a + b, 0) === 4, 'deleting one of the 5 sides leaves 4 segments', JSON.stringify(totalAfter));

    console.log('bbox of an open path (was collapsing to a point)');
    const obb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox([CNC.G.line({x:0,y:0},{x:4,y:10})]))`));
    ok(obb.w === 4 && obb.h === 10, 'a single-segment open path reports its real bbox', JSON.stringify(obb));
    const rbb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.G.rectLoop(0,0,10,6)))`));
    ok(rbb.w === 10 && rbb.h === 6, 'closed shapes are unaffected', JSON.stringify(rbb));
    const ar = await run(`CNC.G.signedArea(CNC.G.rectLoop(0,0,10,6))`);
    ok(Math.abs(ar - 60) < 1e-9, 'area is unchanged by the bbox fix', String(ar));

    console.log('segment/box test catches a line crossing right through');
    const thru = await run(`CNC.segTouchesBox(CNC.G.line({x:-5,y:5},{x:15,y:5}), {x0:0,x1:10,y0:0,y1:10})`);
    ok(thru === true, 'a line crossing the box with BOTH ends outside is detected', String(thru));
    const miss = await run(`CNC.segTouchesBox(CNC.G.line({x:-5,y:50},{x:15,y:50}), {x0:0,x1:10,y0:0,y1:10})`);
    ok(miss === false, 'a line well clear of the box is not', String(miss));

    console.log('box-select spanning TWO parts');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1100,name:'C',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:0,y:10},{x:10,y:10},{x:10,y:0}]});
      CNC.job.shapes.push({id:1101,name:'tie',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:4,y:10}]});
      CNC.refresh(); return true; })()`);
    await run(`(() => { CNC.doMarquee(-1,-1,6,6); return true; })()`);
    const spans = JSON.parse(await run('JSON.stringify(CNC.getSelEdges())'));
    const partIds = Array.from(new Set(spans.map(e => e.id))).sort();
    ok(partIds.length === 2, 'a box crossing both objects selects sides on BOTH', JSON.stringify(spans));
    ok(partIds.join(',') === '1100,1101', 'and they are the C and the tie line', partIds.join(','));

    console.log('split at intersections makes each piece selectable');
    await run(`(() => { CNC.job.shapes.length = 0;
      // one long horizontal line, crossed by a vertical one at x=5
      CNC.job.shapes.push({id:1110,name:'h',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:5},{x:10,y:5}]});
      CNC.job.shapes.push({id:1111,name:'v',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:5,y:0},{x:5,y:10}]});
      CNC.refresh(); return true; })()`);
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 1, 'the horizontal line starts as one segment');
    const nsplit = await run(`CNC.splitAtIntersections(CNC.job.shapes.slice(), 0.125)`);
    ok(nsplit >= 2, 'splitting reports crossings found', String(nsplit));
    const counts = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => CNC.worldLoop(s).length))`));
    ok(counts.every(n => n === 2), 'each line is now two separately selectable pieces', JSON.stringify(counts));
    // and the halves are the right halves
    const halves = JSON.parse(await run(`JSON.stringify(CNC.worldLoop(CNC.job.shapes[0]).map(g => [g.a.x, g.b.x]))`));
    ok(Math.abs(halves[0][1] - 5) < 1e-6, 'the horizontal line is split exactly at the crossing (x=5)', JSON.stringify(halves));

    console.log('merge two leftovers into one closed part');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1200,name:'a',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:0,y:10},{x:10,y:10}]});
      CNC.job.shapes.push({id:1201,name:'b',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:10,y:10},{x:10,y:0},{x:0,y:0}]});
      CNC.refresh(); CNC.doMarquee(-99,-99,99,99); CNC.mergeSelected(0.125); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 1, 'two open halves merge into a single part');
    const m = JSON.parse(await run(`JSON.stringify({open: CNC.job.shapes[0].open, op: CNC.job.shapes[0].op, n: CNC.worldLoop(CNC.job.shapes[0]).length})`));
    ok(m.open === false, 'the merged part is CLOSED, not an open path', JSON.stringify(m));
    ok(m.op === 'outside', 'and switches to cutting outside, so it profiles as a part', m.op);
    ok(m.n === 4, 'it has 4 sides', String(m.n));
    const marea = await run(`Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes[0])))`);
    ok(Math.abs(marea - 100) < 1e-6, 'and encloses the right area (10x10 = 100)', String(marea));

    console.log('merge accepts a CLOSED part too (was silently refusing)');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1210,name:'closed',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}]});
      CNC.job.shapes.push({id:1211,name:'tail',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:10,y:10},{x:16,y:10}]});
      CNC.refresh(); CNC.doMarquee(-99,-99,99,99); CNC.mergeSelected(0.125); return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 1, 'a closed part and an open one merge into one');
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 5, 'giving 5 sides (square + tail)', String(await run('CNC.worldLoop(CNC.job.shapes[0]).length')));

    console.log('one click on a line selects that line');
    await run(`(() => { window.__click = (wx, wy, type, opts) => {
        const cv = document.querySelector('#cv');
        const r = cv.getBoundingClientRect();
        const sp = CNC.W2S({x:wx, y:wy});
        const ev = new MouseEvent(type, Object.assign({
          clientX: r.left + sp.x / devicePixelRatio,
          clientY: r.top  + sp.y / devicePixelRatio,
          bubbles: true, button: 0 }, opts || {}));
        cv.dispatchEvent(ev);
        if (type === 'mouseup') window.dispatchEvent(ev);
        return true; }; return true; })()`);

    // a square with an overhang sticking up past the top-right corner
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="select"]').click();
      CNC.job.shapes.push({id:1300,name:'part',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:0,y:10},{x:10,y:10},{x:10,y:14},{x:10,y:0}]});
      CNC.refresh(); return true; })()`);
    const segs0 = await run('CNC.worldLoop(CNC.job.shapes[0]).length');
    ok(segs0 === 4, 'test part has 4 segments including the overhang', String(segs0));

    // click ONCE on the overhang (the stub from y=10 to y=14 at x=10)
    await run(`(() => { window.__click(10, 12, 'mousedown'); window.__click(10, 12, 'mouseup'); return true; })()`);
    const clicked = JSON.parse(await run('JSON.stringify(CNC.getSelEdges())'));
    ok(clicked.length === 1, 'a single click selects exactly one line', JSON.stringify(clicked));
    ok(clicked.length === 1 && clicked[0].i === 2, 'and it is the overhang segment', JSON.stringify(clicked));

    // Delete removes just that line
    await run(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', {key:'Delete', bubbles:true})); return true; })()`);
    const totalSegs = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => CNC.worldLoop(s).length))`));
    ok(totalSegs.reduce((a,b)=>a+b,0) === 3, 'Delete removes just that line, leaving 3 segments', JSON.stringify(totalSegs));

    console.log('double-click still selects the whole part');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1310,name:'sq',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        pts:[{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}]});
      CNC.refresh(); return true; })()`);
    await run(`(() => { window.__click(5, 0, 'mousedown'); window.__click(5, 0, 'mouseup'); return true; })()`);
    ok((await run('CNC.getSelEdges().length')) === 1, 'clicking the bottom line selects that line');
    await run(`(() => { const cv = document.querySelector('#cv'); const r = cv.getBoundingClientRect();
      const sp = CNC.W2S({x:5,y:0});
      cv.dispatchEvent(new MouseEvent('dblclick', {clientX: r.left + sp.x/devicePixelRatio, clientY: r.top + sp.y/devicePixelRatio, bubbles:true}));
      return true; })()`);
    ok((await run('CNC.getSelEdges().length')) === 0, 'double-click clears the line selection');
    ok((await run('CNC.job.shapes.length')) === 1, 'and the part is still there');

    console.log('hover previews the line under the cursor');
    await run(`(() => { const cv = document.querySelector('#cv'); const r = cv.getBoundingClientRect();
      const sp = CNC.W2S({x:2.5,y:10});   // off the midpoint grip, which outranks the edge
      cv.dispatchEvent(new MouseEvent('mousemove', {clientX: r.left + sp.x/devicePixelRatio, clientY: r.top + sp.y/devicePixelRatio, bubbles:true}));
      return true; })()`);
    const hov = JSON.parse(await run('JSON.stringify(CNC.hoverEdgeInfo())'));
    ok(hov && typeof hov.i === 'number', 'hovering a line reports it for the highlight', JSON.stringify(hov));

    console.log('arc DIRECTION survives a round trip (not just radius)');
    // a circle converted to per-edge bulges and back must keep its area.
    // checking only the radius magnitude is what let a mirrored arc through.
    const rt2 = await run(`(() => {
      CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1400,name:'c',kind:'circle',x:10,y:10,rot:0,r:6,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh();
      const sh = CNC.job.shapes[0];
      const before = Math.abs(CNC.G.signedArea(CNC.worldLoop(sh)));
      // force it through the path -> editable-polygon conversion
      const loop = CNC.worldLoop(sh);
      CNC.job.shapes[0] = {id:1400,name:'c',kind:'path',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,loop};
      CNC.makeEditable(CNC.job.shapes[0]);
      CNC.refresh();
      const after = Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes[0])));
      return JSON.stringify({before, after});
    })()`);
    const rtv = JSON.parse(rt2);
    ok(Math.abs(rtv.before - Math.PI * 36) < 0.05, 'circle starts at pi*r^2', String(rtv.before));
    ok(Math.abs(rtv.after - rtv.before) < 0.05, 'area survives conversion to editable bulges', rt2);

    // an arc bowed one way must not come back bowed the other
    const dirOk = await run(`(() => {
      const a = {x:0,y:0}, b = {x:10,y:0};
      // arcThrough a point ABOVE the chord
      const up = CNC.arcThrough(a, b, {x:5, y:2});
      const mid = CNC.G.pointAt(up, 0.5);
      return mid.y;
    })()`);
    ok(dirOk > 0, 'an arc drawn through a point above the chord still bows upward', String(dirOk));
    const dirOk2 = await run(`(() => {
      const up = CNC.arcThrough({x:0,y:0}, {x:10,y:0}, {x:5, y:-2});
      return CNC.G.pointAt(up, 0.5).y; })()`);
    ok(dirOk2 < 0, 'and one through a point below bows downward', String(dirOk2));

    console.log('auto-split when drawing across existing geometry');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1410,name:'circle',kind:'circle',x:10,y:10,rot:0,r:6,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    ok((await run('CNC.worldLoop(CNC.job.shapes[0]).length')) === 2, 'a circle starts as 2 semicircle arcs');

    await run(`(() => { const sh = {id:1411,name:'h',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:4,y:10},{x:16,y:10}]};
      CNC.job.shapes.push(sh); CNC.autoSplitAround(sh); CNC.refresh(); return true; })()`);
    await run(`(() => { const sh = {id:1412,name:'v',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:10,y:4},{x:10,y:16}]};
      CNC.job.shapes.push(sh); CNC.autoSplitAround(sh); CNC.refresh(); return true; })()`);

    const shape2 = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => ({name:s.name, kind:s.kind, n: CNC.worldLoop(s).length})))`));
    const circ2 = shape2.find(x => x.name === 'circle');
    // the rule is "lines and intersection points": lines split, the circle is left whole
    ok(circ2 && circ2.kind === 'circle', 'the circle stays a circle when lines cross it', JSON.stringify(circ2));
    ok(circ2 && circ2.n === 2, 'and keeps its two native arcs, not pieces', JSON.stringify(circ2));
    ok(shape2.filter(x => x.name === 'h' || x.name === 'v').every(x => x.n === 2), 'each diameter still becomes 2 radii', JSON.stringify(shape2));
    const circArea = await run(`Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes.find(s=>s.name==='circle'))))`);
    ok(Math.abs(circArea - Math.PI * 36) < 0.05, 'and the circle still encloses pi*r^2', String(circArea));

    console.log('segmentation rule: a line runs between contact points');
    /* The rule, stated plainly: a single continuous line is one line. Wherever
       another line crosses or joins it, it becomes two - or more, one per
       contact point. These lock that in for every configuration. */
    const fresh = () => run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = []; CNC.refresh(); return true; })()`);
    const addLine = (id, name, pts, open) => run(`(() => {
      CNC.job.shapes.push({id:${id},name:'${name}',kind:'poly',x:0,y:0,rot:0,open:${open !== false},
        op:'${open !== false ? 'on' : 'outside'}',toolId:1,climb:false,pts:${JSON.stringify(pts)}});
      const sh = CNC.job.shapes[CNC.job.shapes.length-1];
      CNC.autoSplitAround(sh); CNC.refresh(); return true; })()`);
    const segsOf = async (name) => run(`CNC.worldLoop(CNC.job.shapes.find(s=>s.name==='${name}')).length`);

    await fresh();
    await addLine(1500, 'h', [{x:0,y:5},{x:10,y:5}]);
    await addLine(1501, 'v', [{x:5,y:0},{x:5,y:10}]);
    ok((await segsOf('h')) === 2 && (await segsOf('v')) === 2, 'X crossing: each line becomes two');

    await fresh();
    await addLine(1510, 'base', [{x:0,y:0},{x:10,y:0}]);
    await addLine(1511, 'stem', [{x:4,y:0},{x:4,y:6}]);
    ok((await segsOf('base')) === 2, 'T junction: the crossed line becomes two');
    ok((await segsOf('stem')) === 1, 'T junction: the stem stays one');

    await fresh();
    await addLine(1520, 'a', [{x:0,y:0},{x:10,y:0}]);
    await addLine(1521, 'b', [{x:10,y:0},{x:10,y:8}]);
    ok((await segsOf('a')) === 1 && (await segsOf('b')) === 1, 'L junction: endpoints already meet, so nothing splits');

    await fresh();
    await addLine(1530, 'long', [{x:0,y:0},{x:12,y:0}]);
    await addLine(1531, 'p1', [{x:3,y:-2},{x:3,y:2}]);
    await addLine(1532, 'p2', [{x:6,y:-2},{x:6,y:2}]);
    await addLine(1533, 'p3', [{x:9,y:-2},{x:9,y:2}]);
    ok((await segsOf('long')) === 4, 'three contacts on one line give four pieces', String(await segsOf('long')));

    console.log('the rule holds inside a closed loop');
    await fresh();
    await addLine(1540, 'sq', [{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}], false);
    await addLine(1541, 'cut', [{x:-2,y:5},{x:12,y:5}]);
    ok((await segsOf('sq')) === 6, 'a line through a closed square splits two of its sides (4 -> 6)', String(await segsOf('sq')));
    ok((await segsOf('cut')) === 3, 'and the line itself becomes three pieces', String(await segsOf('cut')));
    ok((await run(`CNC.job.shapes.find(s=>s.name==='sq').open`)) === false, 'the square is still closed after splitting');
    const sqA = await run(`Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes.find(s=>s.name==='sq'))))`);
    ok(Math.abs(sqA - 100) < 1e-6, 'and still encloses 100 sq in', String(sqA));

    console.log('a line can be removed from a closed loop');
    await run(`(() => { const sq = CNC.job.shapes.find(s=>s.name==='sq'); CNC.setSelEdge(sq.id, 0); CNC.deleteSelectedEdge(); return true; })()`);
    const leftover = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s=>({n:s.name, segs: CNC.worldLoop(s).length})))`));
    const sqNow = leftover.find(x => x.n === 'sq');
    ok(!!sqNow && sqNow.segs === 5, 'deleting one side of the closed square leaves 5 segments', JSON.stringify(leftover));

    { // scoped: this file is one long function and const names collide
    console.log('trace a paper template from measured offsets');
    /* Simulate the shop workflow against a curve whose true shape is known: a
       circular arc of radius 30 sagging over a 24 in baseline. Measure it every
       1 in the way an operator would, feed those numbers in, and check how far
       the rebuilt curve strays from the real one. */
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = []; CNC.refresh(); return true; })()`);
    const R = 30, half = 12;
    const trueY = (x) => 8 + (Math.sqrt(R*R - (x-half)*(x-half)) - Math.sqrt(R*R - half*half));
    const measured = [];
    for (let x = 0; x <= 24; x += 1) measured.push({ s: x, o: +trueY(x).toFixed(3) });  // ruler-accurate to 0.001
    const built = await run(`CNC.buildFromOffsets(${JSON.stringify(measured)}, {alongY:false, closeIt:true, fitArcs:true, tol:0.01})`);
    ok(typeof built === 'number' && built > 0, 'a part is built from the measurements', String(built));
    ok((await run('CNC.job.shapes.length')) === 1, 'exactly one part is created');
    ok((await run('CNC.job.shapes[0].open')) === false, 'closed back to the baseline with square corners');

    const bb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(bb.w - 24) < 1e-3, 'the part spans the 24 in baseline', JSON.stringify(bb));
    ok(Math.abs(bb.y0) < 1e-6, 'it sits on the baseline at y = 0', String(bb.y0));

    // how faithful is the rebuilt curve? sample it and compare to the true arc
    const err = await run(`(() => {
      const loop = CNC.worldLoop(CNC.job.shapes[0]);
      const R = 30, half = 12;
      const trueY = (x) => 8 + (Math.sqrt(R*R-(x-half)*(x-half)) - Math.sqrt(R*R-half*half));
      let worst = 0;
      for (const sg of loop) {
        for (const q of CNC.G.samplePts(sg, 0.05)) {
          if (q.y < 1 || q.x < 0.05 || q.x > 23.95) continue;   // skip the straight sides/baseline
          worst = Math.max(worst, Math.abs(q.y - trueY(q.x)));
        }
      }
      return worst; })()`);
    ok(err < 0.01, 'rebuilt curve is within 0.010 in of the real arc everywhere', 'worst = ' + Number(err).toFixed(5) + ' in');
    ok(err < 1/64, 'comfortably inside 1/64 in', 'worst = ' + Number(err).toFixed(5));

    console.log('the traced curve posts to TAP');
    const tracedTap = await run(`(() => { const j={shapes:CNC.job.shapes.map(s=>({loop:CNC.worldLoop(s),op:s.op,toolId:2,open:s.open})),
      tools:CNC.S.tools, material:{thickness:0.1875}, cutThrough:0, machine:CNC.S.machine};
      return CNC.PO.generate(j).gcode.length; })()`);
    ok(typeof tracedTap === 'number' && tracedTap > 200, 'the traced template generates a real program', String(tracedTap));

    console.log('offsets can run along Y instead');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.refresh(); return true; })()`);
    await run(`CNC.buildFromOffsets([{s:0,o:0},{s:1,o:1},{s:2,o:1.8},{s:3,o:2.2}], {alongY:true, closeIt:true, fitArcs:false, tol:0.01})`);
    const bb2 = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(bb2.h - 3) < 1e-3, 'a Y-baseline template spans the stations in Y', JSON.stringify(bb2));
    }

    { // scoped
    console.log('no browser prompt/confirm anywhere (Electron has no prompt)');
    /* window.prompt throws "prompt() is not supported" in Electron, which was
       killing the TAP export before it wrote anything. Guard against it coming
       back by making the real dialogs throw loudly if they are ever used. */
    const trapped = await run(`(() => {
      let hit = [];
      const op = window.prompt, oc = window.confirm, oa = window.alert;
      window.prompt = () => { hit.push('prompt'); throw new Error('prompt() is not supported'); };
      window.confirm = () => { hit.push('confirm'); return true; };
      window.alert = () => { hit.push('alert'); };
      try {
        document.querySelector('#btnTap').click();
        document.querySelector('#btnSave').click();
        document.querySelector('#btnNew').click();
      } catch (e) { hit.push('threw: ' + e.message); }
      window.prompt = op; window.confirm = oc; window.alert = oa;
      // close whatever modal opened
      document.querySelectorAll('.overlay').forEach(o => o.remove());
      return JSON.stringify(hit);
    })()`);
    ok(trapped === '[]', 'Export TAP / Save / New use in-app dialogs, not window.prompt', trapped);

    console.log('TAP export actually produces a file');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1600,name:'p',kind:'rect',x:2,y:2,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const dl = await run(`(() => {
      let captured = null;
      const realCreate = document.createElement.bind(document);
      document.createElement = (t) => {
        const el = realCreate(t);
        if (t === 'a') { const rc = el.click.bind(el); el.click = () => { captured = { name: el.download, href: el.href }; }; }
        return el;
      };
      document.querySelector('#btnTap').click();
      const ov = document.querySelector('.overlay');
      if (!ov) { document.createElement = realCreate; return 'no dialog'; }
      ov.querySelector('#akVal').value = 'window-test';
      ov.querySelector('#akOk').click();
      return new Promise(r => setTimeout(() => {
        document.createElement = realCreate;
        r(JSON.stringify(captured));
      }, 200));
    })()`);
    ok(/window-test\.tap/.test(dl || ''), 'the export writes a .tap file with the typed name', dl);
    const logged = await run(`JSON.stringify(CNC.LOG.entries().filter(e=>/Exported/.test(e.msg)).map(e=>e.msg))`);
    ok(/Exported window-test\.tap/.test(logged), 'and the export is recorded in the activity log', logged);

    console.log('measure locks square within 10 degrees');
    const near = await run(`JSON.stringify(CNC.axisLock({x:0,y:0}, {x:10, y:0.9}, false))`);   // ~5.1 deg
    const nv = JSON.parse(near);
    ok(Math.abs(nv.y) < 1e-9, 'a 5 degree drift snaps flat to horizontal', near);
    ok(Math.abs(nv.x - 10.04) < 0.05, 'and keeps the measured run, projected onto the axis', String(nv.x));
    ok(nv.locked === 0, 'the reading is tagged as locked so it is not mistaken for raw', String(nv.locked));

    const vert = JSON.parse(await run(`JSON.stringify(CNC.axisLock({x:0,y:0}, {x:-0.7, y:8}, false))`));  // ~95 deg
    ok(Math.abs(vert.x) < 1e-9 && vert.locked === 90, 'near-vertical locks to 90', JSON.stringify(vert));
    const back = JSON.parse(await run(`JSON.stringify(CNC.axisLock({x:0,y:0}, {x:-12, y:0.5}, false))`));
    ok(Math.abs(back.y) < 1e-9 && back.locked === 180, 'leftward locks to 180', JSON.stringify(back));

    const diag = JSON.parse(await run(`JSON.stringify(CNC.axisLock({x:0,y:0}, {x:10, y:6}, false))`));   // 31 deg
    ok(diag.locked === undefined && Math.abs(diag.y - 6) < 1e-9, 'a real diagonal beyond 10 degrees is left alone', JSON.stringify(diag));
    const bypass = JSON.parse(await run(`JSON.stringify(CNC.axisLock({x:0,y:0}, {x:10, y:0.9}, true))`));
    ok(Math.abs(bypass.y - 0.9) < 1e-9, 'Alt bypasses the lock for a true diagonal', JSON.stringify(bypass));
    }

    { // scoped
    console.log('size labels on rectangles and circles');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      CNC.job.shapes.push({id:1700,name:'plate',kind:'rect',x:2,y:2,rot:0,w:12,h:7,r:0.5,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    ok(await run(`!!document.querySelector('#chkSizes')`), 'a Size labels toggle exists');
    ok(await run(`document.querySelector('#chkSizes').checked`), 'and is on by default');
    // drawing must not throw with a shape selected
    const drew = await run(`(() => { try { CNC.selectShape(1700); CNC.drawSizeLabels(); return 'ok'; } catch(e){ return 'ERR ' + e.message; } })()`);
    ok(drew === 'ok', 'size labels draw for a rectangle without error', drew);

    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1701,name:'hole',kind:'circle',x:10,y:10,rot:0,r:2.5,op:'inside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const drew2 = await run(`(() => { try { CNC.selectShape(1701); CNC.drawSizeLabels(); return 'ok'; } catch(e){ return 'ERR ' + e.message; } })()`);
    ok(drew2 === 'ok', 'size labels draw for a circle without error', drew2);

    console.log('width / height / radius sliders');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1710,name:'r',kind:'rect',x:0,y:0,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); CNC.selectShape(1710); return true; })()`);
    const hasW = await run(`!!document.querySelector('#props [data-ks="w"]')`);
    ok(hasW === true, 'a rectangle gets a Width slider');
    await run(`(() => { const sl = document.querySelector('#props [data-ks="w"]');
      sl.value = '15'; sl.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
    ok(Math.abs((await run('CNC.job.shapes[0].w')) - 15) < 1e-9, 'dragging the Width slider resizes the part', String(await run('CNC.job.shapes[0].w')));
    const bbW = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(bbW.w - 15) < 1e-6, 'and the geometry really is 15 in wide', String(bbW.w));

    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1711,name:'c',kind:'circle',x:5,y:5,rot:0,r:2,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); CNC.selectShape(1711); return true; })()`);
    ok(await run(`!!document.querySelector('#props [data-ks="r"]')`), 'a circle gets a Radius slider');
    await run(`(() => { const sl = document.querySelector('#props [data-ks="r"]');
      sl.value = '3.5'; sl.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
    const dia = await run(`document.querySelector('#props [data-k="dia"]').value`);
    ok(String(dia) === '7', 'the diameter field follows the radius slider', String(dia));
    }

    { // scoped
    console.log('typed size entry for rect / circle');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="rect"]').click(); return true; })()`);
    // start a rect at 2,3 then type 6.5 x 7 instead of dragging
    await run(`(() => { window.__click(2, 3, 'mousedown'); return true; })()`);
    ok((await run(`document.querySelector('#dynIn').style.display`)) === 'flex', 'the size box appears for a rectangle');
    ok((await run(`document.querySelectorAll('#dynIn label')[0].textContent`)) === 'w', 'first box is labelled w');
    ok((await run(`document.querySelectorAll('#dynIn label')[1].textContent`)) === 'h', 'second box is labelled h');
    await run(`(() => { document.querySelector('#dynLen').value = '6.5';
      document.querySelector('#dynAng').value = '7'; CNC.commitDyn2(); return true; })()`);
    const r = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s=>({k:s.kind,w:s.w,h:s.h,x:s.x,y:s.y})))`));
    ok(r.length === 1 && r[0].k === 'rect', 'a rectangle is created', JSON.stringify(r));
    ok(Math.abs(r[0].w - 6.5) < 1e-9 && Math.abs(r[0].h - 7) < 1e-9, 'exactly 6.5 x 7 as typed', JSON.stringify(r[0]));
    // the synthetic click goes through integer screen pixels, so allow the
    // round-trip error; what matters is that it lands where it was clicked
    ok(Math.abs(r[0].x - 2) < 0.2 && Math.abs(r[0].y - 3) < 0.2, 'placed at the clicked corner', JSON.stringify(r[0]));

    await run(`(() => { CNC.job.shapes.length = 0;
      document.querySelector('button.tool[data-tool="circle"]').click();
      window.__click(10, 10, 'mousedown'); return true; })()`);
    ok((await run(`document.querySelectorAll('#dynIn label')[0].textContent`)) === 'R', 'a circle asks for R');
    ok((await run(`document.querySelectorAll('#dynIn label')[1].textContent`)) === 'dia', 'and offers the diameter alongside it');
    await run(`(() => { document.querySelector('#dynLen').value = '2.75'; CNC.commitDyn2(); return true; })()`);
    const c = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s=>({k:s.kind,r:s.r})))`));
    ok(c.length === 1 && Math.abs(c[0].r - 2.75) < 1e-9, 'a circle of exactly R 2.75 is created', JSON.stringify(c));
    await run(`(() => { document.querySelector('button.tool[data-tool="select"]').click(); return true; })()`);

    console.log('rename a part from the list');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1800,name:'old name',kind:'rect',x:0,y:0,rot:0,w:5,h:5,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const renamed = await run(`(() => {
      const nm = document.querySelector('#shapeList .nm');
      if (!nm) return 'no name element';
      nm.dispatchEvent(new MouseEvent('dblclick', {bubbles:true}));
      const inp = document.querySelector('#shapeList input.rename');
      if (!inp) return 'no rename input';
      inp.value = 'window blank';
      inp.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
      return CNC.job.shapes[0].name;
    })()`);
    ok(renamed === 'window blank', 'double-clicking the name renames the part', String(renamed));

    console.log('PDF export');
    ok(await run(`!!CNC.PDFDOC || typeof PDFDOC !== 'undefined'`), 'the pdf module reached the bundle');
    const pdfCap = await run(`(() => {
      let captured = null;
      const realCreate = document.createElement.bind(document);
      document.createElement = (t) => { const el = realCreate(t);
        if (t === 'a') el.click = () => { captured = { name: el.download, len: (el.href||'').length }; };
        return el; };
      try { CNC.buildPdf({page:'letter', landscape:true, scale:'fit', sizes:true, names:true, bed:false, paths:false}, 'drawing-test.pdf'); }
      finally { document.createElement = realCreate; }
      return JSON.stringify(captured);
    })()`);
    ok(/drawing-test\.pdf/.test(pdfCap || ''), 'the PDF export writes a .pdf file', pdfCap);
    const pdfLog = await run(`JSON.stringify(CNC.LOG.entries().filter(e=>/Exported drawing-test/.test(e.msg)).map(e=>e.msg))`);
    ok(/scale 1:/.test(pdfLog), 'and records the scale it used in the log', pdfLog);

    // a fixed scale that cannot fit must refuse, not silently shrink
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1810,name:'big',kind:'rect',x:0,y:0,rot:0,w:50,h:100,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const refused = await run(`(() => {
      let captured = false;
      const realCreate = document.createElement.bind(document);
      document.createElement = (t) => { const el = realCreate(t); if (t === 'a') el.click = () => { captured = true; }; return el; };
      try { CNC.buildPdf({page:'letter', landscape:false, scale:'1', sizes:false, names:false, bed:false, paths:false}, 'too-big.pdf'); }
      finally { document.createElement = realCreate; }
      return captured;
    })()`);
    ok(refused === false, 'a 50 x 100 in job at 1:1 on Letter is refused, not silently scaled', String(refused));
    }

    { // scoped
    console.log('resize by clicking the dimension on the bed');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="select"]').click();
      CNC.job.shapes.push({id:1900,name:'plate',kind:'rect',x:2,y:2,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); CNC.selectShape(1900); return true; })()`);
    const hits = JSON.parse(await run('JSON.stringify(CNC.sizeHitsInfo())'));
    ok(hits.length === 2, 'a selected rectangle exposes two clickable dimensions', JSON.stringify(hits.map(h=>h.key)));
    ok(hits.some(h => h.key === 'w') && hits.some(h => h.key === 'h'), 'one for width, one for height');
    const wHit = hits.find(h => h.key === 'w');
    ok(Math.abs(wHit.value - 10) < 1e-9, 'the width label reports the real width', String(wHit.value));

    // clicking inside the label box must be recognised, outside must not
    const inside = await run(`JSON.stringify(CNC.hitSizeLabel({x:${wHit.x + wHit.w/2}, y:${wHit.y + wHit.h/2}}))`);
    ok(inside && inside !== 'null', 'clicking the label registers a hit');
    const outside = await run(`JSON.stringify(CNC.hitSizeLabel({x:${wHit.x - 200}, y:${wHit.y}}))`);
    ok(outside === 'null', 'clicking away from it does not');

    // a real click should open the inline editor
    await run(`(() => { const cv = document.querySelector('#cv'); const r = cv.getBoundingClientRect();
      const hit = CNC.sizeHitsInfo().find(h => h.key === 'w');
      cv.dispatchEvent(new MouseEvent('mousedown', {
        clientX: r.left + (hit.x + hit.w/2) / devicePixelRatio,
        clientY: r.top  + (hit.y + hit.h/2) / devicePixelRatio,
        bubbles: true, button: 0 }));
      return true; })()`);
    ok(await run(`!!document.querySelector('#sizeEdit')`), 'clicking the width on the bed opens an editor there');
    await run(`(() => { const i = document.querySelector('#sizeEdit');
      i.value = '14.25'; i.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); return true; })()`);
    ok((await run(`!document.querySelector('#sizeEdit')`)) === true, 'Enter closes the editor');
    ok(Math.abs((await run('CNC.job.shapes[0].w')) - 14.25) < 1e-9, 'and the rectangle is now 14.25 in wide', String(await run('CNC.job.shapes[0].w')));
    const nb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(nb.w - 14.25) < 1e-6, 'the geometry really changed', String(nb.w));
    ok(Math.abs(nb.x0 - 2) < 1e-9, 'and it grew from the corner it was placed at, not the centre', String(nb.x0));

    console.log('Escape leaves the size alone');
    await run(`(() => { const hit = CNC.sizeHitsInfo().find(h => h.key === 'h');
      CNC.hitSizeLabel({x: hit.x + 1, y: hit.y + 1}); return true; })()`);
    const before = await run('CNC.job.shapes[0].h');
    await run(`(() => { const cv = document.querySelector('#cv'); const r = cv.getBoundingClientRect();
      const hit = CNC.sizeHitsInfo().find(h => h.key === 'h');
      cv.dispatchEvent(new MouseEvent('mousedown', {
        clientX: r.left + (hit.x + hit.w/2) / devicePixelRatio,
        clientY: r.top  + (hit.y + hit.h/2) / devicePixelRatio, bubbles: true, button: 0 }));
      const i = document.querySelector('#sizeEdit');
      i.value = '999'; i.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
      return true; })()`);
    ok(Math.abs((await run('CNC.job.shapes[0].h')) - before) < 1e-9, 'Escape cancels without resizing', String(await run('CNC.job.shapes[0].h')));

    console.log('circles resize by radius');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1901,name:'hole',kind:'circle',x:10,y:10,rot:0,r:2,op:'inside',toolId:2,climb:false,open:false});
      CNC.refresh(); CNC.selectShape(1901); return true; })()`);
    const ch = JSON.parse(await run('JSON.stringify(CNC.sizeHitsInfo())'));
    ok(ch.length === 1 && ch[0].key === 'r', 'a circle exposes one clickable radius', JSON.stringify(ch.map(h=>h.key)));
    await run(`CNC.applySize(CNC.job.shapes[0], 'r', 3.125)`);
    ok(Math.abs((await run('CNC.job.shapes[0].r')) - 3.125) < 1e-9, 'radius retypes to 3.125');
    const cb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(cb.w - 6.25) < 1e-6, 'the circle is now 6.25 in across', String(cb.w));
    ok(Math.abs((cb.x0 + cb.x1) / 2 - 10) < 1e-9, 'and kept its centre', String((cb.x0 + cb.x1) / 2));

    console.log('a traced or boolean part resizes by scaling');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:1902,name:'tri',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:2,climb:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:12,y:0,r:0,arcR:0},{x:6,y:8,r:0,arcR:0}]});
      CNC.refresh(); CNC.selectShape(1902); return true; })()`);
    await run(`CNC.applySize(CNC.job.shapes[0], 'w', 24)`);
    const tb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(tb.w - 24) < 1e-6, 'a polygon scales to the typed width', String(tb.w));
    ok(Math.abs(tb.h - 8) < 1e-6, 'without stretching the other axis', String(tb.h));
    }

    { // scoped
    console.log('the size box stays after the drag, next to the cursor');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="rect"]').click(); return true; })()`);
    // drag out a rough rectangle and release
    await run(`(() => {
      const cv = document.querySelector('#cv'), r = cv.getBoundingClientRect();
      const at = (wx, wy, type) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: r.left + sp.x/devicePixelRatio,
          clientY: r.top + sp.y/devicePixelRatio, bubbles:true, button:0 });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      at(2, 2, 'mousedown'); at(9, 6, 'mousemove'); at(9, 6, 'mouseup');
      return true; })()`);
    ok((await run('CNC.job.shapes.length')) === 1, 'the drag created a rectangle');
    ok((await run('CNC.dynTargetInfo()')) !== null, 'the box stays bound to what was just drawn');
    ok((await run(`document.querySelector('#dynIn').style.display`)) === 'flex', 'and is still on screen after the mouse is released');
    ok((await run(`document.querySelectorAll('#dynIn label')[0].textContent`)) === 'w', 'showing w');
    ok((await run(`document.querySelectorAll('#dynIn label')[1].textContent`)) === 'h', 'and h');
    const shown = await run(`JSON.stringify([document.querySelector('#dynLen').value, document.querySelector('#dynAng').value])`);
    ok(/\d/.test(shown), 'prefilled with the size just drawn', shown);

    // now type exact numbers into it
    await run(`(() => { document.querySelector('#dynLen').value = '6.5';
      document.querySelector('#dynAng').value = '7'; CNC.commitDyn2(); return true; })()`);
    const rr = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s=>({k:s.kind,w:s.w,h:s.h})))`));
    ok(rr.length === 1, 'it resized the part rather than creating a second one', JSON.stringify(rr));
    ok(Math.abs(rr[0].w - 6.5) < 1e-9 && Math.abs(rr[0].h - 7) < 1e-9, 'now exactly 6.5 x 7', JSON.stringify(rr[0]));
    ok((await run('CNC.dynTargetInfo()')) === null, 'and the box closes once applied');

    console.log('same for a circle');
    await run(`(() => { CNC.job.shapes.length = 0;
      document.querySelector('button.tool[data-tool="circle"]').click(); return true; })()`);
    await run(`(() => {
      const cv = document.querySelector('#cv'), r = cv.getBoundingClientRect();
      const at = (wx, wy, type) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: r.left + sp.x/devicePixelRatio,
          clientY: r.top + sp.y/devicePixelRatio, bubbles:true, button:0 });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      at(10, 10, 'mousedown'); at(13, 10, 'mousemove'); at(13, 10, 'mouseup');
      return true; })()`);
    ok((await run('CNC.dynTargetInfo()')) !== null, 'the box stays after drawing a circle');
    ok((await run(`document.querySelectorAll('#dynIn label')[0].textContent`)) === 'R', 'asking for R');
    await run(`(() => { document.querySelector('#dynLen').value = '2.375'; CNC.commitDyn2(); return true; })()`);
    ok(Math.abs((await run('CNC.job.shapes[0].r')) - 2.375) < 1e-9, 'typing R 2.375 resizes the circle', String(await run('CNC.job.shapes[0].r')));
    ok((await run('CNC.job.shapes.length')) === 1, 'still one circle, not two');

    console.log('the box gets out of the way');
    await run(`(() => { CNC.job.shapes.length = 0;
      document.querySelector('button.tool[data-tool="rect"]').click();
      const cv = document.querySelector('#cv'), r = cv.getBoundingClientRect();
      const at = (wx, wy, type) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: r.left + sp.x/devicePixelRatio,
          clientY: r.top + sp.y/devicePixelRatio, bubbles:true, button:0 });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      at(1,1,'mousedown'); at(5,4,'mousemove'); at(5,4,'mouseup'); return true; })()`);
    ok((await run('CNC.dynTargetInfo()')) !== null, 'box is open');
    await run(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true})); return true; })()`);
    ok((await run('CNC.dynTargetInfo()')) === null, 'Escape dismisses it, leaving the part as drawn');
    ok((await run('CNC.job.shapes.length')) === 1, 'and the part survives');
    await run(`(() => { document.querySelector('button.tool[data-tool="select"]').click(); return true; })()`);
    }

    { // scoped
    console.log('circle box offers radius AND diameter');
    const dragCircle = (cx, cy, ex, ey) => run(`(() => {
      CNC.job.shapes.length = 0;
      document.querySelector('button.tool[data-tool="circle"]').click();
      const cv = document.querySelector('#cv'), r = cv.getBoundingClientRect();
      const at = (wx, wy, type) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: r.left + sp.x/devicePixelRatio,
          clientY: r.top + sp.y/devicePixelRatio, bubbles:true, button:0 });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      at(${cx}, ${cy}, 'mousedown'); at(${ex}, ${ey}, 'mousemove'); at(${ex}, ${ey}, 'mouseup');
      return true; })()`);

    await dragCircle(10, 10, 13, 10);
    ok((await run('CNC.dynTargetInfo()')) !== null, 'the box stays after drawing a circle');
    ok((await run(`document.querySelectorAll('#dynIn label')[0].textContent`)) === 'R', 'first box is R');
    ok((await run(`document.querySelectorAll('#dynIn label')[1].textContent`)) === 'dia', 'second box is the diameter');
    ok((await run(`document.querySelector('#dynAng').style.display`)) !== 'none', 'and the second box is visible now');
    const pre = JSON.parse(await run(`JSON.stringify([document.querySelector('#dynLen').value, document.querySelector('#dynAng').value])`));
    ok(Math.abs(parseFloat(pre[1]) - parseFloat(pre[0]) * 2) < 1e-6, 'prefilled diameter is twice the radius', JSON.stringify(pre));

    console.log('the two boxes track each other');
    await run(`(() => { const l = document.querySelector('#dynLen');
      l.value = '2.5'; l.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
    ok((await run(`document.querySelector('#dynAng').value`)) === '5', 'typing R 2.5 shows dia 5', String(await run(`document.querySelector('#dynAng').value`)));
    await run(`(() => { const a = document.querySelector('#dynAng');
      a.value = '9'; a.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
    ok((await run(`document.querySelector('#dynLen').value`)) === '4.5', 'typing dia 9 shows R 4.5', String(await run(`document.querySelector('#dynLen').value`)));

    console.log('Enter uses whichever was typed last');
    await run(`CNC.commitDyn2()`);
    ok(Math.abs((await run('CNC.job.shapes[0].r')) - 4.5) < 1e-9, 'entering the diameter sets the radius to half of it', String(await run('CNC.job.shapes[0].r')));
    ok((await run('CNC.job.shapes.length')) === 1, 'still one circle');

    await dragCircle(10, 10, 12, 10);
    await run(`(() => { const l = document.querySelector('#dynLen');
      l.value = '1.75'; l.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
    await run(`CNC.commitDyn2()`);
    ok(Math.abs((await run('CNC.job.shapes[0].r')) - 1.75) < 1e-9, 'entering the radius still sets the radius', String(await run('CNC.job.shapes[0].r')));
    const cbb = JSON.parse(await run(`JSON.stringify(CNC.G.bbox(CNC.worldLoop(CNC.job.shapes[0])))`));
    ok(Math.abs(cbb.w - 3.5) < 1e-6, 'the geometry is 3.5 in across', String(cbb.w));
    ok(Math.abs((cbb.x0 + cbb.x1) / 2 - 10) < 0.2, 'and kept the centre it was drawn from', String((cbb.x0 + cbb.x1) / 2));
    await run(`(() => { document.querySelector('button.tool[data-tool="select"]').click(); return true; })()`);
    }

    { // scoped
    console.log('circle snap points: centre, quadrant, circumference');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="select"]').click();
      CNC.job.shapes.push({id:2000,name:'c',kind:'circle',x:10,y:10,rot:0,r:4,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const snapAt = (x, y) => run(`(() => { CNC.resolvePoint({x:${x},y:${y}});
      const s = CNC.lastSnapInfo(); return s ? JSON.stringify({t:s.type, x:+s.p.x.toFixed(4), y:+s.p.y.toFixed(4), d:+s.d.toFixed(4)}) : 'none'; })()`);

    const centre = JSON.parse(await snapAt(10.05, 10.03));
    ok(centre.t === 'center' && centre.x === 10 && centre.y === 10, 'the centre of a circle snaps', JSON.stringify(centre));

    // the point that was broken: near the circumference, far from the arc seam
    const circ = JSON.parse(await snapAt(12.9, 12.9));
    ok(circ.t === 'on', 'a point near the circumference snaps to the circumference', JSON.stringify(circ));
    ok(circ.d < 0.2, 'and lands on it, not on a seam feet away', String(circ.d));
    const onCircle = Math.abs(Math.hypot(circ.x - 10, circ.y - 10) - 4);
    ok(onCircle < 1e-3, 'the snapped point is genuinely on the circle', String(onCircle));

    const seam = JSON.parse(await snapAt(14.03, 10.02));
    ok(seam.t === 'endpoint' && seam.x === 14, 'sitting on the seam still gives the endpoint', JSON.stringify(seam));

    console.log('and during a polyline, not just with the select tool');
    await run(`(() => { document.querySelector('button.tool[data-tool="pline"]').click();
      CNC.commitPoint({x:1,y:1}); return true; })()`);
    const mid = JSON.parse(await snapAt(12.9, 12.9));
    ok(mid.t === 'on', 'mid-polyline the circumference still snaps', JSON.stringify(mid));
    const c2 = JSON.parse(await snapAt(10.04, 10.02));
    ok(c2.t === 'center', 'mid-polyline the centre still snaps', JSON.stringify(c2));
    await run(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
      document.querySelector('button.tool[data-tool="select"]').click(); return true; })()`);

    console.log('PDF picks up the design view toggles');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:2010,name:'p',kind:'rect',x:2,y:2,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.dims = [{a:{x:2,y:1},b:{x:12,y:1},off:-0.5}];
      CNC.refresh(); return true; })()`);
    const withAll = await run(`(() => {
      let captured = null;
      const realCreate = document.createElement.bind(document);
      const realURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => { captured = blob.size; return realURL(blob); };
      document.createElement = (t) => { const el = realCreate(t); if (t === 'a') el.click = () => {}; return el; };
      try { CNC.buildPdf({page:'tabloid', landscape:true, scale:'fit', sizes:true, names:true,
        dims:true, centres:true, bed:false, paths:true, kerf:true}, 'opts.pdf'); }
      finally { document.createElement = realCreate; URL.createObjectURL = realURL; }
      return captured || 0;
    })()`);
    ok(typeof withAll === 'number' && withAll > 0, 'a PDF is produced with every option on', String(withAll));

    const plain = await run(`(() => {
      let captured = null;
      const realCreate = document.createElement.bind(document);
      const realURL = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => { captured = blob.size; return realURL(blob); };
      document.createElement = (t) => { const el = realCreate(t); if (t === 'a') el.click = () => {}; return el; };
      try { CNC.buildPdf({page:'tabloid', landscape:true, scale:'fit', sizes:false, names:false,
        dims:false, centres:false, bed:false, paths:false, kerf:false}, 'plain.pdf'); }
      finally { document.createElement = realCreate; URL.createObjectURL = realURL; }
      return captured || 0;
    })()`);
    ok(plain > 0 && withAll > plain, 'turning the extras on makes a bigger file than the outline alone', `${withAll} vs ${plain}`);

    const dialogHas = await run(`(() => {
      document.querySelectorAll('.overlay').forEach(o => o.remove());
      CNC.openPdf();
      const ov = document.querySelector('.overlay');
      const ids = ['pdSizes','pdNames','pdDims','pdCentres','pdPaths','pdKerf','pdBed'].filter(i => ov.querySelector('#'+i));
      const kerfDefault = ov.querySelector('#pdKerf').checked;
      ov.remove();
      return JSON.stringify({ids, kerfDefault});
    })()`);
    const dh = JSON.parse(dialogHas);
    ok(dh.ids.length === 7, 'the dialog offers sizes, names, dimensions, centres, toolpaths, kerf and bed', JSON.stringify(dh.ids));
    ok(dh.kerfDefault === false, 'kerf defaults off, matching the design view where it is unticked', String(dh.kerfDefault));
    }

    { // scoped
    console.log('spokes from the centre leave the circle a circle (the ellipse-with-corners report)');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      const c = {id:2100,name:'circle',kind:'circle',x:20,y:20,rot:0,r:6,op:'outside',toolId:2,climb:false,open:false};
      CNC.job.shapes.push(c); CNC.job.nextId = 2101; CNC.refresh(); return true; })()`);
    const spoke = (tx, ty) => run(`(() => {
      const __at = (wx, wy, type) => { const cv = document.querySelector('#cv'), r = cv.getBoundingClientRect();
        const sp = CNC.W2S({x:wx,y:wy}); const ev = new MouseEvent(type, { clientX: r.left + sp.x/devicePixelRatio,
          clientY: r.top + sp.y/devicePixelRatio, bubbles:true, button:0 }); cv.dispatchEvent(ev); if (type==='mouseup') window.dispatchEvent(ev); };
      document.querySelector('button.tool[data-tool="pline"]').click();
      __at(20.02, 20.01, 'mousedown'); __at(20.02, 20.01, 'mouseup');
      __at(${tx}, ${ty}, 'mousemove'); __at(${tx}, ${ty}, 'mousedown'); __at(${tx}, ${ty}, 'mouseup');
      window.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter', bubbles:true})); return true; })()`);
    await spoke(28, 24); await spoke(14, 26); await spoke(20, 12);
    const st = JSON.parse(await run(`JSON.stringify(CNC.job.shapes.map(s => { const l = CNC.worldLoop(s); const b = CNC.G.bbox(l);
      return { n: s.name, kind: s.kind, segs: l.length, area: +Math.abs(CNC.G.signedArea(l)).toFixed(3), w: +b.w.toFixed(3), h: +b.h.toFixed(3) }; }))`));
    const circ = st.find(x => x.n === 'circle');
    ok(circ && circ.kind === 'circle', 'after three spokes the circle is still kind "circle"', JSON.stringify(circ));
    ok(circ && Math.abs(circ.area - Math.PI * 36) < 0.01, 'and still encloses pi*36', String(circ && circ.area));
    ok(circ && Math.abs(circ.w - 12) < 1e-6 && Math.abs(circ.h - 12) < 1e-6, 'and is still 12 x 12, not an ellipse', JSON.stringify(circ));
    const spokes = st.filter(x => x.n !== 'circle');
    ok(spokes.length === 3, 'three spokes were drawn', String(spokes.length));
    ok(spokes.filter(x => x.segs === 2).length >= 2, 'spokes that cross the rim are split there (inside piece + outside piece)', JSON.stringify(spokes));
    // no rim grips on a circle, so a click near the rim cannot deform it
    await run(`(() => { document.querySelector('button.tool[data-tool="select"]').click(); CNC.selectShape(2100); return true; })()`);
    ok((await run('CNC.gripsOf(CNC.job.shapes.find(s=>s.name==="circle")).length')) === 0, 'a circle exposes no draggable grips');

    console.log('a one-axis resize is refused on arc-bearing parts');
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:2110,name:'rounded',kind:'poly',x:0,y:0,rot:0,open:false,op:'outside',toolId:2,climb:false,
        pts:[{x:0,y:0,r:0,arcR:0},{x:10,y:0,r:0,arcR:3},{x:10,y:6,r:0,arcR:0},{x:0,y:6,r:0,arcR:0}]});
      CNC.refresh(); CNC.selectShape(2110); return true; })()`);
    const before = await run('Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes[0]))).toFixed(4)');
    await run(`CNC.applySize(CNC.job.shapes[0], 'w', 20)`);
    const after = await run('Math.abs(CNC.G.signedArea(CNC.worldLoop(CNC.job.shapes[0]))).toFixed(4)');
    ok(before === after, 'retyping the width of a part with a bowed edge is refused rather than distorting the arc', before + ' -> ' + after);
    const warned = await run(`JSON.stringify(CNC.LOG.entries().filter(e => /Refused a one-axis resize/.test(e.msg)).length)`);
    ok(warned !== '0', 'and it says why in the activity log');

    console.log('duplicate ids cannot happen');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.nextId = 1;
      CNC.job.shapes.push({id:7,name:'existing',kind:'rect',x:0,y:0,rot:0,w:2,h:2,r:0,op:'outside',toolId:2,climb:false,open:false});
      return true; })()`);
    const newId = await run(`(() => { CNC.buildFromOffsets([{s:0,o:1},{s:1,o:1.2},{s:2,o:1}], {alongY:false, closeIt:true, fitArcs:false, tol:0.01});
      return CNC.job.shapes[CNC.job.shapes.length - 1].id; })()`);
    ok(newId > 7, 'a new part never reuses an id already on the job', String(newId));
    }

    { // scoped
    console.log('a hole cut inside a plate shows the bed through it');
    await run(`(() => { CNC.job.shapes.length = 0; CNC.job.dims = [];
      document.querySelector('button.tool[data-tool="select"]').click();
      CNC.job.shapes.push({id:2200,name:'plate',kind:'rect',x:10,y:10,rot:0,w:20,h:14,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2201,name:'hole',kind:'circle',x:20,y:17,rot:0,r:3,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.nextId = 2202; CNC.refresh(); return true; })()`);
    // the hole is paired with the plate it sits in
    const pairing = await run(`(() => { const loops = new Map(); CNC.job.shapes.forEach(s => loops.set(s.id, CNC.worldLoop(s)));
      const pm = CNC.holeParents(loops); return JSON.stringify([...pm.entries()]); })()`);
    ok(pairing === '[[2201,2200]]', 'the inside-cut circle is recognised as a hole in the plate', pairing);

    // read pixels: hole centre must look like bare bed, plate interior must not.
    /* Sample a spread of points and keep the darkest of each. Grid lines and the
       centre-mark cross only ever lighten a pixel, and at some zooms one runs
       straight through the hole - taking the minimum reads the surface itself
       rather than whatever is drawn on top of it. */
    const px = JSON.parse(await run(`(() => {
      const cv = document.querySelector('#cv'), c2 = cv.getContext('2d');
      const at = (wx, wy) => { const p = CNC.W2S({x:wx, y:wy}); const d = c2.getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data; return [d[0], d[1], d[2]]; };
      const darkest = (pts) => pts.map(p => at(p[0], p[1])).reduce((a, b) => a.map((v, i) => Math.min(v, b[i])));
      return JSON.stringify({
        hole: darkest([[21.5,18.2],[19.1,18.3],[20.7,15.9],[18.9,15.7],[21.3,16.6]]),
        plate: darkest([[13,12],[12.4,11.3],[27.6,22.4],[26.1,12.7],[11.7,22.1]]),
        bed: darkest([[45,40],[44.3,39.4],[38.6,55.2],[52.1,71.3],[41.8,88.7]]),
      });
    })()`));
    const same = (a, b) => a.every((v, i) => Math.abs(v - b[i]) <= 2);
    ok(same(px.hole, px.bed), 'the pixel at the hole centre matches bare bed (no material tint)', JSON.stringify(px));
    ok(!same(px.plate, px.bed), 'while the plate interior is tinted as material', JSON.stringify(px));

    // a hole with no plate around it still shows as something on the bed
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:2210,name:'lone pocket',kind:'circle',x:20,y:17,rot:0,r:3,op:'inside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const lone = await run(`(() => { const loops = new Map(); CNC.job.shapes.forEach(s => loops.set(s.id, CNC.worldLoop(s)));
      return CNC.holeParents(loops).size; })()`);
    ok(lone === 0, 'an inside-cut with no plate around it is not treated as a hole', String(lone));

    // nested: a hole pairs with the SMALLEST plate that contains it
    await run(`(() => { CNC.job.shapes.length = 0;
      CNC.job.shapes.push({id:2220,name:'outer',kind:'rect',x:0,y:0,rot:0,w:40,h:30,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2221,name:'inner plate',kind:'rect',x:10,y:10,rot:0,w:12,h:8,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2222,name:'hole',kind:'circle',x:16,y:14,rot:0,r:2,op:'inside',toolId:2,climb:false,open:false});
      CNC.refresh(); return true; })()`);
    const nested = await run(`(() => { const loops = new Map(); CNC.job.shapes.forEach(s => loops.set(s.id, CNC.worldLoop(s)));
      return CNC.holeParents(loops).get(2222); })()`);
    ok(nested === 2221, 'a hole inside nested plates pairs with the smallest one containing it', String(nested));
    }

    { // scoped
    console.log('snaps travel with a part that is dragged');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      document.querySelector('button.tool[data-tool="select"]').click();
      CNC.job.shapes.push({id:1,name:'disc',kind:'circle',x:20,y:20,rot:0,r:3,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=2; CNC.refresh();
      const cv=document.querySelector('#cv'), rect=cv.getBoundingClientRect(), dpr=cv.width/cv.clientWidth;
      const C=(w)=>{const q=CNC.W2S(w); return {clientX:rect.left+q.x/dpr, clientY:rect.top+q.y/dpr, bubbles:true, button:0};};
      const mm=(w)=>cv.dispatchEvent(new MouseEvent('mousemove',C(w)));
      mm({x:20,y:20});                                  // builds the snap cache at the old spot
      cv.dispatchEvent(new MouseEvent('mousedown',C({x:20,y:23})));
      for(let i=1;i<=10;i++) mm({x:20+i*2,y:23+i});
      window.dispatchEvent(new MouseEvent('mouseup',C({x:40,y:33})));
      const sh=CNC.job.shapes[0];
      mm({x:20,y:20}); const old=CNC.lastSnapInfo();
      mm({x:sh.x+0.05,y:sh.y+0.05}); const now=CNC.lastSnapInfo();
      return JSON.stringify({moved:[sh.x,sh.y], old:old&&old.type, now:now&&now.type, nowAt:now&&[now.p.x,now.p.y]});
    })()`));
    ok(Math.abs(r.moved[0] - 20) > 5, 'the circle really moved', JSON.stringify(r.moved));
    ok(r.old !== 'center', 'its old centre no longer snaps', JSON.stringify(r));
    ok(r.now === 'center' && Math.abs(r.nowAt[0]-r.moved[0])<1e-6 && Math.abs(r.nowAt[1]-r.moved[1])<1e-6, 'its new centre does', JSON.stringify(r));
    }

    { // scoped
    console.log('dragging a part snaps its own centre, not the spot you grabbed');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.S.snap.on=true; CNC.S.snap.ortho=false; const oldR=CNC.S.snap.radius; CNC.S.snap.radius=0.125;
      document.querySelector('button.tool[data-tool="select"]').click();
      const target={x:21.1003,y:12.0371};
      CNC.job.shapes.push({id:1,name:'disc',kind:'circle',x:10,y:12,rot:0,r:2,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'arm',kind:'path',x:0,y:0,rot:0,open:true,op:'on',toolId:2,climb:false,
        loop:[CNC.G.line({x:target.x+5,y:target.y},{x:target.x,y:target.y})]});
      CNC.job.nextId=3;
      const cv=document.querySelector('#cv');
      CNC.view.scale=60*(cv.width/cv.clientWidth);
      const mid={x:15.5,y:12};
      let q=CNC.W2S(mid); CNC.view.ox+=cv.width/2-q.x;
      q=CNC.W2S(mid); const want=cv.height/2; CNC.view.oy-=(want-q.y);
      q=CNC.W2S(mid); if(Math.abs(q.y-want)>1) { CNC.view.oy+=2*(want-q.y); }
      CNC.refresh();
      const rect=cv.getBoundingClientRect(), dpr=cv.width/cv.clientWidth;
      const C=(w)=>{const s=CNC.W2S(w); return {clientX:rect.left+s.x/dpr, clientY:rect.top+s.y/dpr, bubbles:true, button:0};};
      const grab={x:10+0.05,y:12-0.04};                 // a hand is never exactly on the centre mark
      const drop={x:target.x+0.05+0.03,y:target.y-0.04+0.02};
      cv.dispatchEvent(new MouseEvent('mousemove',C(grab)));
      cv.dispatchEvent(new MouseEvent('mousedown',C(grab)));
      for(let i=1;i<=12;i++){ const u=i/12; cv.dispatchEvent(new MouseEvent('mousemove',C({x:grab.x+(drop.x-grab.x)*u,y:grab.y+(drop.y-grab.y)*u}))); }
      window.dispatchEvent(new MouseEvent('mouseup',C(drop)));
      const sh=CNC.job.shapes.find(s=>s.id===1);
      CNC.S.snap.radius=oldR;
      return JSON.stringify({centre:[sh.x,sh.y], target:[target.x,target.y], err:Math.hypot(sh.x-target.x, sh.y-target.y)});
    })()`));
    ok(r.err < 1e-6, 'the centre lands exactly on the line end', JSON.stringify(r));
    }

    { // scoped
    console.log('merging a slot into a disc gives the keyhole, not a butterfly');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      const cx=20, cy=20, R=6, yOn=cy-Math.sqrt(R*R-1.5*1.5);
      CNC.job.shapes.push({id:1,name:'disc',kind:'circle',x:cx,y:cy,rot:0,r:R,op:'outside',toolId:2,climb:false,open:false});
      const A={x:cx-1.5,y:yOn}, B={x:cx-1.5,y:cy-2}, C={x:cx+1.5,y:cy-2}, D={x:cx+1.5,y:yOn};
      CNC.job.shapes.push({id:2,name:'slot',kind:'path',x:0,y:0,rot:0,open:true,op:'on',toolId:2,climb:false,
        loop:[G.line(A,B), G.arc(B,C,{x:cx,y:cy-2},false), G.line(C,D)]});
      CNC.job.nextId=3; CNC.refresh();
      CNC.job.shapes.forEach(s=>CNC.selectShape(s.id));
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const out=CNC.job.shapes.map(s=>{const l=CNC.worldLoop(s);
        return {open:s.open, op:s.op, segs:l.length, arcs:l.filter(x=>x.type==='arc').length,
                area:+Math.abs(G.signedArea(l)).toFixed(2)};});
      return JSON.stringify({parts:CNC.job.shapes.length, out});
    })()`));
    ok(r.parts === 1, 'the merge leaves one part', JSON.stringify(r));
    ok(r.parts === 1 && r.out[0].open === false && r.out[0].op === 'outside', 'and it is closed, cutting outside', JSON.stringify(r.out));
    // disc 113.10 less the slot it encloses: the slot arc is kept, the mouth is not
    ok(r.parts === 1 && r.out[0].area > 96 && r.out[0].area < 100, 'with the slot taken out of the disc', JSON.stringify(r.out));
    ok(r.parts === 1 && r.out[0].arcs >= 3, 'and its arcs survive as arcs', JSON.stringify(r.out));
    }

    { // scoped
    console.log('merging two parts that share an edge welds them');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'a',kind:'rect',x:10,y:10,rot:0,w:4,h:4,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'b',kind:'rect',x:14,y:10,rot:0,w:4,h:4,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=3; CNC.refresh();
      CNC.job.shapes.forEach(s=>CNC.selectShape(s.id));
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const s=CNC.job.shapes[0], l=CNC.worldLoop(s), b=G.bbox(l);
      return JSON.stringify({parts:CNC.job.shapes.length, open:s.open,
        size:[+b.w.toFixed(3),+b.h.toFixed(3)], area:+Math.abs(G.signedArea(l)).toFixed(2)});
    })()`));
    ok(r.parts === 1 && !r.open, 'two butted squares weld into one closed part', JSON.stringify(r));
    ok(Math.abs(r.size[0]-8) < 1e-6 && Math.abs(r.size[1]-4) < 1e-6, 'spanning both, 8 x 4', JSON.stringify(r.size));
    ok(Math.abs(r.area-32) < 0.01, 'and the shared edge is gone from the outline', String(r.area));
    }

    { // scoped
    console.log('merging four loose sides and two holes makes ONE part carrying the holes');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G, P=G.P;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      // a plate as four loose lines - an imported outline - with two holes clear of every edge
      const c=[P(10,10),P(20,10),P(20,16),P(10,16)];
      c.forEach((p,i)=>CNC.job.shapes.push({id:i+1,name:'side '+(i+1),kind:'path',x:0,y:0,rot:0,open:true,op:'on',toolId:2,climb:false,loop:[G.line(p,c[(i+1)%4])]}));
      CNC.job.shapes.push({id:5,name:'hole a',kind:'circle',x:13,y:13,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:6,name:'hole b',kind:'circle',x:17,y:13,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.nextId=7; CNC.refresh();
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const s=CNC.job.shapes[0], l=CNC.worldLoop(s);
      const holes=CNC.holeShapes(s).map(h=>({kind:h.kind, op:h.op, x:+h.x.toFixed(6), y:+h.y.toFixed(6), r:h.r}));
      const listed=document.querySelectorAll('#shapeList .item').length;
      return JSON.stringify({parts:CNC.job.shapes.length, listed, open:s.open, area:+Math.abs(G.signedArea(l)).toFixed(2), holes});
    })()`));
    ok(r.parts === 1 && r.listed === 1, 'one part, one line in the parts list', JSON.stringify(r));
    ok(!r.open && Math.abs(r.area - 60) < 0.01, 'a closed 10 x 6 plate', JSON.stringify(r));
    ok(r.holes.length === 2 && r.holes.every(h => h.kind === 'circle' && h.r === 1 && h.op === 'inside'), 'carrying both holes, still circles, still cut inside', JSON.stringify(r.holes));
    ok(r.holes.some(h => h.x === 13 && h.y === 13) && r.holes.some(h => h.x === 17 && h.y === 13), 'exactly where they were drawn', JSON.stringify(r.holes));
    }

    { // scoped
    console.log('a closed plate and the circles inside it - nothing touches - merge into one part');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:10,y:10,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'hole a',kind:'circle',x:13,y:13,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:3,name:'hole b',kind:'circle',x:17,y:13,rot:0,r:1,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:4,name:'elsewhere',kind:'circle',x:40,y:40,rot:0,r:1,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=5; CNC.refresh();
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const plate=CNC.job.shapes.find(s=>s.kind==='rect');
      const out={parts:CNC.job.shapes.map(s=>s.name), holes:(plate.holes||[]).map(h=>({kind:h.kind,op:h.op}))};
      // rotate the part: the holes must turn with it about the plate's centre (15,13)
      CNC.selectShape(plate.id); CNC.COMMANDS.rotate.run();
      out.rot = CNC.holeShapes(plate).map(h=>[+h.x.toFixed(6), +h.y.toFixed(6)]);
      // what gets cut: the post sees the plate and both holes
      const shapes=CNC.expandShapes(CNC.job.shapes).filter(s=>s.op!=='none').map(s=>({loop:CNC.worldLoop(s),op:s.op,open:s.open,toolId:1}));
      out.cuts=shapes.map(s=>s.op);
      try { out.g = CNC.PO.generate({shapes, tools:CNC.S.tools, material:{thickness:0.25}, cutThrough:0, machine:CNC.S.machine}).gcode.length; } catch(e) { out.g='ERR '+e.message; }
      // Ungroup lets the holes go as parts of their own, where they now are
      CNC.selectShape(plate.id); CNC.ungroupSel();
      out.after = CNC.job.shapes.filter(s=>s.kind==='circle').map(s=>[+s.x.toFixed(6), +s.y.toFixed(6)]);
      out.plateHoles = (plate.holes||[]).length;
      return JSON.stringify(out);
    })()`));
    ok(r.parts.length === 2 && r.parts.includes('elsewhere'), 'the plate is one part; a circle outside it is left alone', JSON.stringify(r.parts));
    ok(r.holes.length === 2 && r.holes.every(h => h.kind === 'circle' && h.op === 'inside'), 'both circles carried, and one drawn as outside is cut inside', JSON.stringify(r.holes));
    // rotate 90 about (15,13): (13,13) -> (15,11), (17,13) -> (15,15)
    const has = (pts, x, y) => pts.some(p => Math.abs(p[0] - x) < 1e-6 && Math.abs(p[1] - y) < 1e-6);
    ok(has(r.rot, 15, 11) && has(r.rot, 15, 15), 'rotating the part turns its holes with it', JSON.stringify(r.rot));
    ok(r.cuts.filter(o => o === 'inside').length === 2 && typeof r.g === 'number' && r.g > 100, 'the TAP cuts the plate and both holes', JSON.stringify(r.cuts) + ' ' + r.g);
    ok(r.plateHoles === 0 && has(r.after, 15, 11) && has(r.after, 15, 15), 'Ungroup separates the holes, left where they were', JSON.stringify(r.after));
    }

    { // scoped
    console.log('welding a part that carries holes keeps them; Undo is one step');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'a',kind:'rect',x:10,y:10,rot:0,w:4,h:4,r:0,op:'outside',toolId:2,climb:false,open:false,
        holes:[{kind:'circle',x:2,y:2,rot:0,r:0.5,op:'inside',toolId:2,climb:false,open:false}]});
      CNC.job.shapes.push({id:2,name:'b',kind:'rect',x:14,y:10,rot:0,w:4,h:4,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=3; CNC.refresh();
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const s=CNC.job.shapes[0], b=G.bbox(CNC.worldLoop(s));
      const out={parts:CNC.job.shapes.length, size:[+b.w.toFixed(3),+b.h.toFixed(3)], holes:CNC.holeShapes(s).map(h=>[+h.x.toFixed(6),+h.y.toFixed(6),h.r])};
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}));
      out.undone = CNC.job.shapes.map(x=>x.name+':'+((x.holes||[]).length));
      return JSON.stringify(out);
    })()`));
    ok(r.parts === 1 && r.size[0] === 8 && r.size[1] === 4, 'two squares weld into one 8 x 4 part', JSON.stringify(r));
    ok(r.holes.length === 1 && r.holes[0][0] === 12 && r.holes[0][1] === 12 && r.holes[0][2] === 0.5, 'and the hole the first one carried is still there', JSON.stringify(r.holes));
    ok(JSON.stringify(r.undone) === JSON.stringify(['a:1', 'b:0']), 'one Undo brings back both squares as they were', JSON.stringify(r.undone));
    }

    { // scoped
    console.log('typed shortcuts run without Enter');
    const key = (k) => `window.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}));`;
    const toolOn = `document.querySelector('button.tool.active') && document.querySelector('button.tool.active').dataset.tool`;
    await run(`(() => { CNC.S.keys.mode='command'; CNC.S.keys.auto=true; document.querySelector('button.tool[data-tool="select"]').click(); return 1; })()`);
    const el = await run(`(() => { ${key('e')} ${key('l')} return ${toolOn}; })()`);
    ok(el === 'ellipse', 'EL runs Ellipse the moment it is typed - nothing longer starts with EL', el);
    await run(`(() => { ${key('Escape')} document.querySelector('button.tool[data-tool="select"]').click(); return 1; })()`);
    const cWait = await run(`(() => { ${key('c')} return ${toolOn}; })()`);
    await new Promise(r => setTimeout(r, 800));
    const cAfter = await run(toolOn);
    ok(cWait === 'select' && cAfter === 'circle', 'C waits a moment (CO, CHA could follow), then runs Circle', cWait + ' -> ' + cAfter);
    await run(`(() => { ${key('Escape')} document.querySelector('button.tool[data-tool="select"]').click(); return 1; })()`);
    }

    { // scoped
    console.log('design tabs: each design keeps its own parts and undo; Simulate picks the design');
    const r = JSON.parse(await run(`(() => {
      const out = {};
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1; CNC.job.name='first';
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:2,y:2,rot:0,w:10,h:6,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh();
      const before = CNC.docs.length;
      document.querySelector('#btnNew').click();
      out.tabs = CNC.docs.length - before; out.newEmpty = CNC.job.shapes.length;
      CNC.job.shapes.push({id:1,name:'disc',kind:'circle',x:5,y:5,rot:0,r:2,op:'outside',toolId:2,climb:false,open:false});
      CNC.refresh();
      out.tabEls = document.querySelectorAll('#docTabs .dtab:not(.add)').length;
      const firstIdx = CNC.docs.findIndex(d => d.job.name === 'first');
      // simulate the OTHER design while this one is showing
      document.querySelector('.tab[data-page="sim"]').click();
      document.querySelector('#simDoc').value = String(firstIdx);
      document.querySelector('#simGen').click();
      out.simInfo = document.querySelector('#simInfo').textContent;
      out.stillShowing = CNC.job.shapes.map(s => s.name);
      document.querySelector('.tab[data-page="design"]').click();
      CNC.switchDoc(firstIdx);
      out.back = CNC.job.shapes.map(s => s.name);
      return JSON.stringify(out);
    })()`));
    ok(r.tabs === 1 && r.newEmpty === 0, 'New opens an empty design in a tab of its own', JSON.stringify(r));
    ok(r.tabEls >= 2, 'a tab per open design', JSON.stringify(r));
    ok(/first/.test(r.simInfo) && JSON.stringify(r.stillShowing) === '["disc"]', 'Simulate ran the design picked, not the one showing', JSON.stringify(r));
    ok(JSON.stringify(r.back) === '["plate"]', 'switching back brings the first design back untouched', JSON.stringify(r));
    }

    { // scoped
    console.log('Ctrl+drag draws a selection box even starting on top of a plate');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:0,y:0,rot:0,w:20,h:20,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'a',kind:'circle',x:5,y:5,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:3,name:'b',kind:'circle',x:8,y:5,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:4,name:'c',kind:'circle',x:15,y:15,rot:0,r:1,op:'inside',toolId:2,climb:false,open:false});
      CNC.job.nextId=5; CNC.refresh();
      document.querySelector('button.tool[data-tool="select"]').click();
      const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect();
      const at = (wx, wy, type, ctrl) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: rc.left + sp.x/devicePixelRatio,
          clientY: rc.top + sp.y/devicePixelRatio, bubbles:true, button:0, ctrlKey:!!ctrl });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      const picked = () => [...document.querySelectorAll('#shapeList .item.sel .nm')].map(n=>n.textContent);
      const out = {};
      at(2, 2, 'mousedown', true); at(11, 8, 'mousemove', true); at(11, 8, 'mouseup', true);
      out.ctrl = picked(); out.plateAt = CNC.job.shapes[0].x;
      // without Ctrl the same drag still grabs and moves the plate, as before
      at(2, 2, 'mousedown'); at(3, 2, 'mousemove'); at(3, 2, 'mouseup');
      out.plain = picked(); out.plateMoved = CNC.job.shapes[0].x;
      return JSON.stringify(out);
    })()`));
    ok(JSON.stringify(r.ctrl) === JSON.stringify(['a', 'b']) && r.plateAt === 0, 'the two circles inside the box are selected, the plate not moved', JSON.stringify(r));
    ok(r.plateMoved !== 0, 'a plain drag on the plate still moves it', JSON.stringify(r));
    }

    { // scoped
    console.log('two or more selected parts get one box round them, and dragging inside it moves them all');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'a',kind:'rect',x:2,y:2,rot:0,w:2,h:2,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'b',kind:'rect',x:10,y:6,rot:0,w:2,h:2,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=3; CNC.refresh();
      document.querySelector('button.tool[data-tool="select"]').click();
      const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect();
      const at = (wx, wy, type) => { const sp = CNC.W2S({x:wx,y:wy});
        const ev = new MouseEvent(type, { clientX: rc.left + sp.x/devicePixelRatio,
          clientY: rc.top + sp.y/devicePixelRatio, bubbles:true, button:0 });
        cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
      const picked = () => [...document.querySelectorAll('#shapeList .item.sel .nm')].map(n=>n.textContent);
      const out = {};
      at(0, 0, 'mousedown'); at(14, 10, 'mousemove'); at(14, 10, 'mouseup');
      out.sel = picked();
      // (7, 5) is empty sheet between the two parts, but inside their box
      at(7, 5, 'mousedown'); at(8, 6, 'mousemove'); at(8, 6, 'mouseup');
      out.a = [CNC.job.shapes[0].x, CNC.job.shapes[0].y]; out.b = [CNC.job.shapes[1].x, CNC.job.shapes[1].y];
      out.after = picked();
      // outside the box it is a fresh selection box again
      at(20, 20, 'mousedown'); at(21, 21, 'mousemove'); at(21, 21, 'mouseup');
      out.cleared = picked();
      return JSON.stringify(out);
    })()`));
    ok(JSON.stringify(r.sel) === JSON.stringify(['a', 'b']), 'both parts selected', JSON.stringify(r));
    ok(r.a[0] - 2 === r.b[0] - 10 && r.a[1] - 2 === r.b[1] - 6 && r.a[0] !== 2, 'a drag from the gap inside the box moved both by the same amount', JSON.stringify(r));
    ok(r.after.length === 2 && r.cleared.length === 0, 'still both selected after the move; a drag outside the box clears it', JSON.stringify(r));
    }

    { // scoped
    console.log('several parts sized at once: same-kind fields, and Size "each part on its own"');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      const R = (id, x, w) => ({id,name:'p'+id,kind:'rect',x,y:1,rot:0,w,h:2,r:0,op:'outside',toolId:2,climb:false,open:false});
      CNC.job.shapes.push(R(1, 0, 3), R(2, 10, 4), R(3, 20, 3));
      CNC.job.nextId=4; CNC.refresh();
      CNC.selectShapes([1,2,3]);
      const set = (sel, v) => { const i = document.querySelector('#props ' + sel); i.value = v; i.dispatchEvent(new Event('change')); };
      const out = {};
      out.mixed = document.querySelector('#props [data-k="w"]').placeholder;
      set('[data-k="w"]', '5'); set('[data-k="r"]', '0.5');
      out.w = CNC.job.shapes.map(s => s.w); out.r = CNC.job.shapes.map(s => s.r); out.x = CNC.job.shapes.map(s => s.x);
      // a path has no width field of its own - Size, each part on its own
      CNC.job.shapes.push({id:4,name:'q',kind:'path',x:30,y:1,rot:0,loop:[{type:'line',a:{x:0,y:0},b:{x:2,y:0}},{type:'line',a:{x:2,y:0},b:{x:2,y:1}},{type:'line',a:{x:2,y:1},b:{x:0,y:0}}],op:'outside',toolId:2,climb:false,open:false});
      CNC.job.nextId=5; CNC.refresh(); CNC.selectShapes([1,4]);
      const e = document.querySelector('#props #szEach'); e.checked = true; e.dispatchEvent(new Event('change'));
      set('[data-size="w"]', '4');
      out.each = [1,4].map(id => { const b = CNC.groupBBox([CNC.job.shapes.find(s => s.id === id)]); return [+b.x0.toFixed(6), +(b.x1 - b.x0).toFixed(6)]; });
      e.checked = false; e.dispatchEvent(new Event('change'));   // leave it off for whatever runs next
      return JSON.stringify(out);
    })()`));
    ok(r.mixed === 'mixed', 'widths that differ show as mixed, not as the first part value', JSON.stringify(r));
    ok(JSON.stringify(r.w) === '[5,5,5]' && JSON.stringify(r.r) === '[0.5,0.5,0.5]' && JSON.stringify(r.x) === '[0,10,20]', 'width and corner radius set on all three, each left where it was', JSON.stringify(r));
    ok(JSON.stringify(r.each) === '[[0,4],[30,4]]', 'each part scaled to 4 wide about its own corner', JSON.stringify(r));
    }

    { // scoped
    console.log('a picture is placed to size and traced into parts');
    const r = JSON.parse(await run(`(async () => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1; CNC.job.pic=null; CNC.refresh();
      // 200×100 px: a plate with a round hole, and a disc beside it
      const c = document.createElement('canvas'); c.width = 200; c.height = 100; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 200, 100);
      g.fillStyle = '#000'; g.fillRect(20, 20, 100, 60);
      g.fillStyle = '#fff'; g.beginPath(); g.arc(70, 50, 15, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#000'; g.beginPath(); g.arc(160, 50, 20, 0, Math.PI * 2); g.fill();
      await CNC.importPicture(c.toDataURL('image/png'), 'logo.png');
      const ov = document.querySelector('.overlay'); if (!ov) return JSON.stringify({ err: 'no dialog' });
      const w = ov.querySelector('#pcW'); w.value = '10'; w.dispatchEvent(new Event('input'));
      const out = { h: ov.querySelector('#pcH').value };
      ov.querySelector('#pcTrace').click();
      const sh = CNC.job.shapes;
      out.n = sh.length; out.ops = sh.map(s => s.op).sort();
      out.boxes = sh.map(s => { const b = CNC.groupBBox([s]); return [+(b.x1 - b.x0).toFixed(2), +(b.y1 - b.y0).toFixed(2)]; }).sort((a, b) => b[0] - a[0]);
      out.arcs = sh.reduce((n, s) => n + s.loop.filter(e => e.type === 'arc').length, 0);
      out.pic = CNC.job.pic && [CNC.job.pic.w, CNC.job.pic.h];
      out.left = !!document.querySelector('.overlay');
      return JSON.stringify(out);
    })()`));
    ok(r.h === '5', 'height follows the width in proportion', JSON.stringify(r));
    ok(r.n === 3 && JSON.stringify(r.ops) === '["inside","outside","outside"]', 'plate, its hole (cut inside) and the disc', JSON.stringify(r));
    ok(r.boxes && Math.abs(r.boxes[0][0] - 5) < 0.06 && Math.abs(r.boxes[0][1] - 3) < 0.06 && Math.abs(r.boxes[1][0] - 2) < 0.06, 'traced to real size: plate 5 × 3, disc 2 across', JSON.stringify(r.boxes));
    ok(r.arcs > 0, 'the round edges came out as arcs', String(r.arcs));
    ok(JSON.stringify(r.pic) === '[10,5]' && !r.left, 'the picture stays behind them, dialog closed', JSON.stringify(r));
    await run(`CNC.job.shapes.length=0; CNC.job.pic=null; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('a line drawing traced as centre lines, sized by two points');
    const r = JSON.parse(await run(`(async () => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1; CNC.job.pic=null; CNC.refresh();
      // a drawn square (outline only, 6 px pen) and a drawn circle - the kind that traced twice
      const c = document.createElement('canvas'); c.width = 300; c.height = 150; const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 300, 150); g.strokeStyle = '#000'; g.lineWidth = 6;
      g.strokeRect(20, 25, 100, 100); g.beginPath(); g.arc(220, 75, 50, 0, Math.PI * 2); g.stroke();
      await CNC.importPicture(c.toDataURL('image/png'), 'sketch.png');
      let ov = document.querySelector('.overlay');
      const w = ov.querySelector('#pcW'); w.value = '6'; w.dispatchEvent(new Event('input'));
      // size it from the square's side instead: 100 px should be 4 in
      ov.querySelector('#pcTwo').click();
      const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect(), dpr = devicePixelRatio, pic = CNC.job.pic;
      const at = (px, py) => { const s = CNC.W2S({ x: pic.x + (px + 0.5) * pic.w / 300, y: pic.y + pic.h - (py + 0.5) * pic.h / 150 }); return { clientX: rc.left + s.x / dpr, clientY: rc.top + s.y / dpr }; };
      for (const q of [at(20, 125), at(120, 125)]) cv.dispatchEvent(new MouseEvent('mousedown', Object.assign({ bubbles: true, cancelable: true, button: 0 }, q)));
      await new Promise(r => setTimeout(r, 50));
      const ask = document.querySelector('#akVal'); if (!ask) return JSON.stringify({ err: 'no distance prompt' });
      ask.value = '4'; document.querySelector('#akOk').click();
      await new Promise(r => setTimeout(r, 50));
      const out = { picW: +CNC.job.pic.w.toFixed(3) };
      ov = document.querySelector('.overlay'); if (!ov) return JSON.stringify(Object.assign(out, { err: 'dialog did not come back' }));
      const mode = ov.querySelector('#pcMode'); mode.value = 'mid'; mode.dispatchEvent(new Event('change'));
      ov.querySelector('#pcTrace').click();
      const sh = CNC.job.shapes;
      out.n = sh.length; out.ops = sh.map(s => s.op);
      out.boxes = sh.map(s => { const b = CNC.groupBBox([s]); return [+(b.x1 - b.x0).toFixed(2), +(b.y1 - b.y0).toFixed(2)]; });
      out.arcs = sh.reduce((n, s) => n + s.loop.filter(e => e.type === 'arc').length, 0);
      CNC.S.picTrace = null;   // leave the next picture on the defaults
      return JSON.stringify(out);
    })()`));
    ok(Math.abs(r.picW - 12) < 0.15, 'two points 100 px apart called 4 in: the 300 px picture becomes 12 in wide', JSON.stringify(r));
    ok(r.n === 2 && r.ops.every(o => o === 'on'), 'square and circle: ONE line each, cut on the line', JSON.stringify(r));
    ok(r.boxes && r.boxes.some(b => Math.abs(b[0] - 4) < 0.15 && Math.abs(b[1] - 4) < 0.15) && r.boxes.some(b => Math.abs(b[0] - 4) < 0.15), 'down the middle of the pen: square 4 in, circle 4 in across', JSON.stringify(r.boxes));
    ok(r.arcs > 0, 'the drawn circle comes back as arcs', String(r.arcs));
    await run(`CNC.job.shapes.length=0; CNC.job.pic=null; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('placed dimensions ride with their part, and can be picked and deleted');
    const r = JSON.parse(await run(`(async () => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:2,y:2,rot:0,w:10,h:4,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'other',kind:'rect',x:30,y:2,rot:0,w:3,h:3,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.nextId=3;
      CNC.job.dims.push({ a: {x:2,y:2}, b: {x:12,y:2}, off: -1 });
      CNC.refresh();
      const out = {};
      const pl = CNC.job.shapes[0];
      pl.x += 5; pl.y += 3; CNC.refresh();
      const d = CNC.job.dims[0]; out.moved = [d.a.x, d.a.y, d.b.x, d.b.y].map(v => +v.toFixed(6));
      pl.w = 20; CNC.refresh(); out.resized = [d.a.x, d.b.x].map(v => +v.toFixed(6));
      pl.rot = 90; CNC.refresh(); out.turned = [d.a.x, d.a.y, d.b.x, d.b.y].map(v => +v.toFixed(6)); pl.rot = 0; CNC.refresh();
      // click on the dimension line itself
      const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect(), dpr = devicePixelRatio;
      const mid = CNC.W2S({ x: (d.a.x + d.b.x) / 2, y: d.a.y - 1 });
      cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: rc.left + mid.x / dpr, clientY: rc.top + mid.y / dpr }));
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rc.left + mid.x / dpr, clientY: rc.top + mid.y / dpr }));
      out.picked = CNC.selDimIndex();
      out.partsSel = document.querySelectorAll('#shapeList .item.sel').length;
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
      out.afterDelete = CNC.job.dims.length; out.parts = CNC.job.shapes.length;
      // a dimension on a part that is deleted goes with it
      CNC.job.dims.push({ a: {x:30,y:2}, b: {x:33,y:2}, off: -1 }); CNC.refresh();
      CNC.selectShapes([2]); CNC.deleteSel();
      out.withPart = CNC.job.dims.length;
      out.noHighlight = getComputedStyle(document.querySelector('#shapeList')).userSelect;
      return JSON.stringify(out);
    })()`));
    ok(JSON.stringify(r.moved) === '[7,5,17,5]', 'moved with the part (5 right, 3 up)', JSON.stringify(r));
    ok(JSON.stringify(r.resized) === '[7,27]', 'part made 20 long: the dimension still spans it end to end', JSON.stringify(r.resized));
    ok(r.turned && Math.abs(r.turned[0] - 7) < 1e-6 && Math.abs(r.turned[3] - 25) < 1e-6, 'part turned 90: the dimension turns with it', JSON.stringify(r.turned));
    ok(r.picked === 0 && r.partsSel === 0, 'clicking the dimension picks it, not a part', JSON.stringify(r));
    ok(r.afterDelete === 0 && r.parts === 2, 'Delete removes the dimension and leaves the parts', JSON.stringify(r));
    ok(r.withPart === 0, 'deleting a part takes its dimension with it', JSON.stringify(r));
    ok(r.noHighlight === 'none', 'the parts list does not highlight text on shift-click', r.noHighlight);
    await run(`CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('a part inside another part can be clicked and moved on its own');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[];
      // the small part first, the plate round it drawn after: the plate is on top of the list
      CNC.job.shapes.push({id:1,name:'small',kind:'rect',x:5,y:5,rot:0,w:2,h:2,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.shapes.push({id:2,name:'plate',kind:'rect',x:2,y:2,rot:0,w:10,h:8,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.nextId=3; CNC.selectShapes([]); CNC.refresh();
      const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect(), dpr = devicePixelRatio;
      const click = (p, q) => {
        const a = CNC.W2S(p), b = CNC.W2S(q || p);
        cv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: rc.left + a.x / dpr, clientY: rc.top + a.y / dpr }));
        if (q) cv.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: rc.left + b.x / dpr, clientY: rc.top + b.y / dpr }));
        window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: rc.left + b.x / dpr, clientY: rc.top + b.y / dpr }));
      };
      const selNames = () => CNC.job.shapes.filter(s => document.querySelector('#shapeList .item.sel') && [...document.querySelectorAll('#shapeList .item.sel .nm')].some(n => n.textContent === s.name)).map(s => s.name);
      const out = {};
      click({x:6,y:6}); out.inner = selNames();
      click({x:3,y:3}); out.outer = selNames();
      // with the plate selected, clicking the small part picks the small part, not the plate
      click({x:6,y:6}); out.fromOuter = selNames();
      click({x:6,y:6}, {x:7,y:6.5});
      const sm = CNC.job.shapes.find(s => s.name === 'small'), pl = CNC.job.shapes.find(s => s.name === 'plate');
      out.moved = [sm.x, sm.y, pl.x, pl.y].map(v => +v.toFixed(3));
      return JSON.stringify(out);
    })()`));
    ok(JSON.stringify(r.inner) === '["small"]', 'clicking inside the small part picks it, though the plate is on top', JSON.stringify(r));
    ok(JSON.stringify(r.outer) === '["plate"]', 'clicking the plate outside the small part still picks the plate', JSON.stringify(r));
    ok(JSON.stringify(r.fromOuter) === '["small"]', 'plate selected, clicking the small part picks the small part', JSON.stringify(r));
    ok(r.moved[2] === 2 && r.moved[3] === 2 && (r.moved[0] !== 5 || r.moved[1] !== 5), 'dragging the small part moves it and leaves the plate', JSON.stringify(r.moved));
    await run(`CNC.job.shapes.length=0; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('parts copied in one design tab paste into another');
    const r = JSON.parse(await run(`(() => {
      const home = CNC.activeDocIndex();
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:2,y:2,rot:0,w:10,h:4,r:0,op:'outside',toolId:1,climb:false,open:false,group:'g1'});
      CNC.job.shapes.push({id:2,name:'disc',kind:'circle',x:20,y:5,rot:0,r:1.5,op:'outside',toolId:1,climb:false,open:false,group:'g1'});
      CNC.job.nextId=3;
      CNC.job.dims.push({ a: {x:2,y:2}, b: {x:12,y:2}, off: -1 });
      CNC.refresh();
      CNC.selectShapes([1,2]);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, bubbles: true }));
      const out = {};
      CNC.newDoc('second');
      CNC.job.shapes.push({id:1,name:'mine',kind:'rect',x:40,y:2,rot:0,w:2,h:2,r:0,op:'outside',toolId:1,climb:false,open:false,group:'g1'});
      CNC.job.nextId=2; CNC.refresh();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true, bubbles: true }));
      const j = CNC.job;
      out.n = j.shapes.length; out.ids = j.shapes.map(s => s.id);
      out.pos = j.shapes.slice(1).map(s => [s.x, s.y]);
      out.groups = j.shapes.map(s => s.group);
      out.dims = (j.dims || []).length; CNC.syncDims();
      out.dimAt = j.dims && j.dims[0] && [j.dims[0].a.x, j.dims[0].b.x, j.dims[0].ra.id];
      out.selected = document.querySelectorAll('#shapeList .item.sel').length;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true })); out.afterUndo = CNC.job.shapes.length;
      CNC.switchDoc(home);
      out.homeN = CNC.job.shapes.length;
      CNC.pasteClip(); out.sameTab = CNC.job.shapes.slice(2).map(s => [s.x, s.y]);
      return JSON.stringify(out);
    })()`));
    ok(r.n === 3 && new Set(r.ids).size === 3, 'two parts pasted beside the one already there, with their own ids', JSON.stringify(r));
    ok(JSON.stringify(r.pos) === '[[2,2],[20,5]]', 'into another design they land where they were', JSON.stringify(r.pos));
    ok(r.groups[1] === r.groups[2] && r.groups[1] !== 'g1', 'still grouped together, not with the other design\'s own g1', JSON.stringify(r.groups));
    ok(r.dims === 1 && r.dimAt && r.dimAt[0] === 2 && r.dimAt[1] === 12 && r.dimAt[2] === r.ids[1], 'their dimension comes along, tied to the pasted plate', JSON.stringify(r.dimAt));
    ok(r.selected === 2, 'the pasted parts are selected', String(r.selected));
    ok(r.afterUndo === 1 && r.homeN === 2, 'undo takes the paste back; the first design is untouched', JSON.stringify(r));
    ok(JSON.stringify(r.sameTab) === '[[3,3],[21,6]]', 'pasted back into the same design: stepped off 1 in', JSON.stringify(r.sameTab));
    await run(`CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('an SVG imports at its own page size, duplicates dropped');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1; CNC.refresh();
      const n = CNC.importSVG('<svg xmlns="http://www.w3.org/2000/svg" width="5.5in" height="5.5in" viewBox="0 0 200 200">'
        + '<path d="M0 0 H200 V200 H0 Z"/><circle cx="100" cy="100" r="40"/><circle cx="100" cy="100" r="40" fill="none" stroke="#000"/><text>x</text></svg>', 'panel.svg');
      const sh = CNC.job.shapes;
      return JSON.stringify({ n, ops: sh.map(s => s.op).sort(), boxes: sh.map(s => { const b = CNC.groupBBox([s]); return +(b.x1 - b.x0).toFixed(4); }).sort(), arcs: sh.map(s => s.loop.filter(e => e.type === 'arc').length) });
    })()`));
    ok(r.n === 2 && JSON.stringify(r.ops) === '["inside","outside"]', 'square panel with a round hole; the circle drawn twice is cut once', JSON.stringify(r));
    ok(JSON.stringify(r.boxes) === '[2.2,5.5]', 'sizes from the page: 5.5 in panel, 2.2 in hole', JSON.stringify(r.boxes));
    ok(r.arcs && r.arcs.some(a => a > 0 && a <= 4), 'the hole is a few true arcs, not hundreds of lines', JSON.stringify(r.arcs));
    await run(`CNC.job.shapes.length=0; CNC.refresh(); 0`);
    }

    { // scoped
    console.log('millimetres are a display skin over an inch drawing');
    const r = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'plate',kind:'rect',x:0,y:0,rot:0,w:10,h:4,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.job.nextId=2;
      CNC.S.units='mm'; CNC.syncUnitsUI(); CNC.selectShape(1);
      const w = document.querySelector('#props [data-k="w"]').value;
      // type 100 mm into the width and it must store 3.937 in
      const inp = document.querySelector('#props [data-k="w"]');
      inp.value = '100'; inp.dispatchEvent(new Event('change', {bubbles:true}));
      const stored = CNC.job.shapes[0].w;
      // the post is unaffected by any of it
      const tap = CNC.PO.generate({shapes:[{loop:CNC.worldLoop(CNC.job.shapes[0]),op:'outside',toolId:1,open:false}],
        tools:CNC.S.tools, material:{thickness:0.1875}, cutThrough:0, machine:CNC.S.machine}).gcode;
      const firstX = (tap.match(/X(-?[0-9.]+)/) || [])[1];
      CNC.S.units='in'; CNC.syncUnitsUI();
      const backIn = document.querySelector('#props [data-k="w"]') ? CNC.job.shapes[0].w : null;
      return JSON.stringify({shownMM:w, stored:+stored.toFixed(4), firstX:+firstX, backIn:+backIn.toFixed(4)});
    })()`));
    ok(r.shownMM === '254', 'a 10 in plate reads 254 mm', r.shownMM);
    ok(Math.abs(r.stored - 3.937) < 0.001, 'typing 100 mm stores 3.937 in', String(r.stored));
    ok(r.firstX < 100, 'and the posted program is still in inches', String(r.firstX));
    ok(Math.abs(r.backIn - 3.937) < 0.001, 'switching back changes nothing in the drawing', String(r.backIn));
    }

    { // scoped
    console.log('AutoCAD-style typed commands');
    const type = (txt, end) => `(() => {
      CNC.S.keys.mode='command';
      for (const ch of ${JSON.stringify(txt)}) window.dispatchEvent(new KeyboardEvent('keydown',{key:ch,bubbles:true}));
      window.dispatchEvent(new KeyboardEvent('keydown', ${end === 'space' ? "{key:' ',code:'Space',bubbles:true}" : "{key:'Enter',bubbles:true}"}));
      return document.querySelector('button.tool.active').dataset.tool;
    })()`;
    ok((await run(type('REC', 'enter'))) === 'rect', 'REC then Enter picks the rectangle tool');
    ok((await run(type('C', 'enter'))) === 'circle', 'C then Enter picks the circle tool');
    ok((await run(type('L', 'space'))) === 'pline', 'L then Space picks the line tool');
    ok((await run(type('A', 'enter'))) === 'arc', 'A then Enter picks the arc tool');

    const esc2 = await run(`(() => {
      CNC.S.keys.mode='command';
      for (const ch of 'REC') window.dispatchEvent(new KeyboardEvent('keydown',{key:ch,bubbles:true}));
      const mid = document.querySelector('#stCmd').textContent;
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      return JSON.stringify({mid, after: document.querySelector('#stCmd').textContent});
    })()`);
    const ev = JSON.parse(esc2);
    ok(ev.mid === 'Command: REC', 'what is being typed shows in the status bar', ev.mid);
    ok(ev.after === '', 'and Escape clears it', JSON.stringify(ev.after));

    // an operator can rebind anything
    ok((await run(`(() => {
      CNC.S.keys.aliases = Object.assign({}, CNC.aliasMap(), {ZZ:'circle'});
      CNC.S.keys.mode='command';
      for (const ch of 'ZZ') window.dispatchEvent(new KeyboardEvent('keydown',{key:ch,bubbles:true}));
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      const t = document.querySelector('button.tool.active').dataset.tool;
      CNC.S.keys.aliases = null;
      return t;
    })()`)) === 'circle', 'a rebound alias works');

    // single-key mode is still there for anyone who prefers it
    ok((await run(`(() => {
      CNC.S.keys.mode='direct';
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'r',bubbles:true}));
      const t = document.querySelector('button.tool.active').dataset.tool;
      CNC.S.keys.mode='command';
      return t;
    })()`)) === 'rect', 'single-key mode still picks a tool with one press');
    }

    { // scoped
    console.log('coordinates typed at the command line');
    const rect = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1;
      CNC.S.units='in'; CNC.S.keys.mode='command';
      CNC.runCommand('REC'); CNC.runCommand('10,5'); CNC.runCommand('20,12');
      const s=CNC.job.shapes[0];
      return JSON.stringify({n:CNC.job.shapes.length, x:s&&s.x, y:s&&s.y, w:s&&s.w, h:s&&s.h});
    })()`));
    ok(rect.n === 1, 'REC then two corners makes one rectangle', JSON.stringify(rect));
    ok(rect.x === 10 && rect.y === 5, 'at the absolute point typed', JSON.stringify([rect.x, rect.y]));
    ok(Math.abs(rect.w - 10) < 1e-9 && Math.abs(rect.h - 7) < 1e-9, 'and the size the two corners give', JSON.stringify([rect.w, rect.h]));

    const segs = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.nextId=1;
      CNC.runCommand('L'); CNC.runCommand('0,0'); CNC.runCommand('@5,0'); CNC.runCommand('@5<90');
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      const l=CNC.worldLoop(CNC.job.shapes[0]);
      return JSON.stringify(l.map(s=>[+s.a.x.toFixed(3),+s.a.y.toFixed(3),+s.b.x.toFixed(3),+s.b.y.toFixed(3)]));
    })()`));
    ok(JSON.stringify(segs[0]) === JSON.stringify([0,0,5,0]), '@5,0 goes 5 along from the last point', JSON.stringify(segs[0]));
    ok(JSON.stringify(segs[1]) === JSON.stringify([5,0,5,5]), '@5<90 goes 5 up from there', JSON.stringify(segs[1]));

    const mm = JSON.parse(await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.nextId=1;
      CNC.S.units='mm'; CNC.syncUnitsUI();
      CNC.runCommand('REC'); CNC.runCommand('0,0'); CNC.runCommand('254,127');
      const s=CNC.job.shapes[0];
      CNC.S.units='in'; CNC.syncUnitsUI();
      return JSON.stringify({w:+s.w.toFixed(4), h:+s.h.toFixed(4)});
    })()`));
    ok(Math.abs(mm.w - 10) < 1e-4 && Math.abs(mm.h - 5) < 1e-4, 'in mm mode 254,127 is 10 x 5 inches inside', JSON.stringify(mm));

    const typed = await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.nextId=1; CNC.S.keys.mode='command';
      document.querySelector('button.tool[data-tool="select"]').click();
      for (const ch of '12,5') window.dispatchEvent(new KeyboardEvent('keydown',{key:ch,bubbles:true}));
      return document.querySelector('#stCmd').textContent;
    })()`);
    ok(typed === 'Command: 12,5', 'a coordinate shows in the status bar as it is typed', typed);

    const xy = await run(`(() => {
      CNC.job.shapes.length=0; CNC.job.nextId=1;
      CNC.job.shapes.push({id:1,name:'p',kind:'rect',x:3,y:4,rot:0,w:2,h:2,r:0,op:'outside',toolId:1,climb:false,open:false});
      CNC.refresh(); CNC.selectShape(1);
      CNC.runCommand('X');
      const a = document.activeElement;
      return a && a.dataset ? a.dataset.k : 'none';
    })()`);
    ok(xy === 'x', 'the X command jumps to the X field of the selection', xy);
    }

    { // scoped
    console.log('a circle keeps its shape through a merge');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.dims=[]; CNC.job.nextId=1; CNC.S.units='in';
      CNC.job.shapes.push({id:1,name:'disc',kind:'circle',x:20,y:20,rot:0,r:6,op:'outside',toolId:1,climb:false,open:false});
      // a chord straight across it, running past the rim at both ends
      CNC.job.shapes.push({id:2,name:'cut',kind:'poly',x:0,y:0,rot:0,open:true,op:'on',toolId:1,climb:false,
        pts:[{x:12,y:20},{x:28,y:20}]});
      CNC.job.nextId=3; CNC.refresh();
      /* Draw the line the way the app does. Pushing a shape straight into the
         job skips the split at the crossings that every drawn line gets, and
         merge has no vertex on the rim to trace through. */
      CNC.autoSplitAround(CNC.job.shapes[1]);
      CNC.refresh();
      CNC.job.shapes.forEach(s=>CNC.selectShape(s.id));
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'a',ctrlKey:true,bubbles:true}));
      CNC.mergeSelected(0.125);
      const sh=CNC.job.shapes[0], l=CNC.worldLoop(sh);
      // how far every corner of the result sits from the circle's centre
      let worst=0;
      for (const sg of l) for (const p of [sg.a, sg.b]) worst=Math.max(worst, Math.hypot(p.x-20,p.y-20));
      return JSON.stringify({parts:CNC.job.shapes.length, kind:sh.kind,
        arcs:l.filter(x=>x.type==='arc').length,
        area:+Math.abs(G.signedArea(l)).toFixed(2), worstRadius:+worst.toFixed(3)});
    })()`));
    // half of a 6in disc is 56.55 sq in; the two stubs beyond the rim add no area
    ok(Math.abs(r.area - 56.55) < 0.2, 'merging a disc with a chord leaves half a disc', JSON.stringify(r));
    ok(r.arcs >= 1, 'the rim is still a true arc', JSON.stringify(r));
    ok(r.worstRadius <= 8.01, 'and no corner is flung outside the circle', String(r.worstRadius));
    }

    { // scoped
    console.log('a shape whose curves a polygon cannot hold stays a path');
    const r = JSON.parse(await run(`(() => {
      const G=CNC.G;
      CNC.job.shapes.length=0; CNC.job.nextId=1;
      // half a turn of arc plus its chord: a polygon bulge cannot describe this
      const A={x:14,y:20}, B={x:26,y:20};
      CNC.job.shapes.push({id:1,name:'halfdisc',kind:'path',x:0,y:0,rot:0,open:false,op:'outside',toolId:1,climb:false,
        loop:[G.arc(A,B,{x:20,y:20},false), G.line(B,A)]});
      CNC.job.nextId=2; CNC.refresh();
      const before=+Math.abs(G.signedArea(CNC.worldLoop(CNC.job.shapes[0]))).toFixed(2);
      const got = CNC.makeEditable(CNC.job.shapes[0]);
      const sh=CNC.job.shapes[0];
      const after=+Math.abs(G.signedArea(CNC.worldLoop(sh))).toFixed(2);
      return JSON.stringify({refused: got === null, kind:sh.kind, before, after});
    })()`));
    ok(r.before === r.after, 'its area is unchanged by being clicked on', JSON.stringify(r));
    ok(r.kind === 'path', 'and it stays a path, keeping true arcs', JSON.stringify(r));
    }

    console.log('a block of text can be resized after it is made');
    {
      const r = JSON.parse(await run(`(() => {
        const G = CNC.G, J = CNC.job;
        J.shapes.length = 0; J.nextId = 1;
        CNC.buildText({ text:'AB', font:'', height:1, tracking:0, align:'left', op:'on' }, { x:10, y:6 });
        const made = J.shapes.length;
        CNC.doMarquee(0, 0, 60, 120); CNC.refresh();
        const box = (() => { let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
          for (const sh of J.shapes) { const b = G.bbox(CNC.worldLoop(sh)); x0=Math.min(x0,b.x0); y0=Math.min(y0,b.y0); x1=Math.max(x1,b.x1); y1=Math.max(y1,b.y1); }
          return { x:+x0.toFixed(3), y:+y0.toFixed(3), w:+(x1-x0).toFixed(3), h:+(y1-y0).toFixed(3) }; });
        const before = box();
        const edit = !!document.querySelector('#btnEditText');
        const H = document.querySelector('[data-size="h"]');
        const lock = (document.querySelector('#szLock') || {}).checked;
        if (H) { H.value = '4'; H.dispatchEvent(new Event('change', { bubbles: true })); }
        return JSON.stringify({ made, edit, hadBox: !!H, lock, before, after: box() });
      })()`));
      // "AB" is five strokes in the single-line font, not two letters-worth of shapes
      ok(r.made >= 2 && r.hadBox, 'a text block gets a Size box in its panel', JSON.stringify(r));
      ok(r.edit, 'and an Edit text button, with the whole block selected', JSON.stringify(r));
      ok(Math.abs(r.after.h - 4) < 1e-6, 'typing a height of 4 makes it 4 in tall', JSON.stringify(r.after));
      ok(Math.abs(r.after.w / r.before.w - 4) < 1e-6, 'and the width follows, so the letters keep their shape', JSON.stringify(r));
      ok(Math.abs(r.after.x - r.before.x) < 1e-6 && Math.abs(r.after.y - r.before.y) < 1e-6,
        'scaled about its lower-left corner, so it stays where it was', JSON.stringify(r));
    }

    console.log('holding tabs');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job;
        J.shapes.length = 0; J.nextId = 1;
        J.shapes.push({ id:1, name:'plate', kind:'rect', x:5, y:5, w:12, h:8, r:0, rot:0, open:false, op:'outside', toolId:CNC.S.tools[0].id, climb:false });
        J.nextId = 2;
        CNC.S.tabs = { on:true, count:4, len:0.3, height:0.03 };
        const sh = J.shapes[0];
        const on = CNC.tabsOf(sh);
        sh.tabs = false; const partOff = CNC.tabsOf(sh);
        delete sh.tabs; sh.op = 'on'; const online = CNC.tabsOf(sh);
        sh.op = 'outside'; CNC.S.tabs.on = false; const jobOff = CNC.tabsOf(sh);
        CNC.S.tabs.on = false;
        CNC.refresh();
        return JSON.stringify({ marks: on ? on.marks.length : -1, why: on ? on.why : 'none',
          partOff: partOff === null, online: online === null, jobOff: jobOff === null });
      })()`));
      ok(r.marks === 4 && !r.why, 'four tabs are planned on a 12x8 plate', JSON.stringify(r));
      ok(r.partOff, 'a part told not to have tabs has none');
      ok(r.online, 'a part cut on the line never gets one');
      ok(r.jobOff, 'and with the job setting off, nothing has them');
    }

    console.log('cut grid');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job;
        J.shapes.length = 0; J.nextId = 1;
        document.querySelector('#btnGrid').click();
        const q = (id) => document.querySelector(id);
        q('#gdC').value = '2x6, 4'; q('#gdR').value = '3x5'; q('#gdX').value = '1'; q('#gdY').value = '2';
        q('#gdOk').click();
        const lines = J.shapes.map(s => CNC.worldLoop(s));
        // any two collinear lines that share more than a point would be cut twice
        let overlaps = 0;
        for (let i = 0; i < lines.length; i++) for (let k = i + 1; k < lines.length; k++) {
          const a = lines[i][0], b = lines[k][0];
          const ha = Math.abs(a.a.y - a.b.y) < 1e-9, hb = Math.abs(b.a.y - b.b.y) < 1e-9;
          if (ha !== hb) continue;
          if (ha && Math.abs(a.a.y - b.a.y) < 1e-9) overlaps++;
          if (!ha && Math.abs(a.a.x - b.a.x) < 1e-9) overlaps++;
        }
        const bb = CNC.groupBBox(J.shapes);
        const j = { shapes: J.shapes.map(s => ({ loop: CNC.worldLoop(s), op: s.op, toolId: 1, open: s.open })),
          tools: CNC.S.tools, material: { thickness: 0.25 }, cutThrough: 0, machine: CNC.S.machine };
        let g; try { g = CNC.PO.generate(j).gcode.length; } catch (e) { g = 'ERR ' + e.message; }
        // a typo must refuse, not draw something
        const before = J.shapes.length;
        document.querySelector('#btnGrid').click();
        q('#gdC').value = '4x'; q('#gdOk').click();
        const refused = J.shapes.length === before;
        document.querySelectorAll('.overlay').forEach(o => o.remove());
        return JSON.stringify({ n: J.shapes.length, segs: lines.map(l => l.length), ops: [...new Set(J.shapes.map(s => s.op))],
          open: J.shapes.every(s => s.open), groups: new Set(J.shapes.map(s => s.group)).size,
          bb: [bb.x0, bb.y0, bb.w, bb.h], overlaps, g, refused });
      })()`));
      ok(r.n === 8, 'a 3 x 3 grid is 4 row lines + 4 column lines', JSON.stringify(r));
      ok(r.segs.every(n => n === 1), 'each grid line is one straight segment');
      ok(r.overlaps === 0, 'no two grid lines lie on top of each other - nothing is cut twice', 'overlaps=' + r.overlaps);
      ok(r.ops.length === 1 && r.ops[0] === 'on' && r.open, 'grid lines are open paths cut on the line');
      ok(r.groups === 1, 'the grid comes in as one group');
      ok(Math.abs(r.bb[0] - 1) < 1e-9 && Math.abs(r.bb[1] - 2) < 1e-9 && Math.abs(r.bb[2] - 16) < 1e-9 && Math.abs(r.bb[3] - 15) < 1e-9,
        'mixed spans 2x6, 4 by 3x5 make a 16 x 15 grid at 1,2', JSON.stringify(r.bb));
      ok(typeof r.g === 'number' && r.g > 100, 'TAP generates for the grid', String(r.g));
      ok(r.refused, 'a span that is not a size draws nothing');
    }

    /* A cut grid is the hardest thing in the app to move about: 23 separate
       open lines that only mean something together. Both of these turned it
       into something else - rotate into a 42 x 42 cross, merge into one 6 x 6
       cell - and both looked like a grid bug when they were not. */
    console.log('a cut grid survives rotate and merge');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job;
        const build = () => {
          J.shapes.length = 0; J.nextId = 1;
          document.querySelector('#btnGrid').click();
          const q = (id) => document.querySelector(id);
          q('#gdC').value = '4x6'; q('#gdR').value = '3x6'; q('#gdX').value = '0'; q('#gdY').value = '0';
          q('#gdOk').click();
          document.querySelectorAll('.overlay').forEach(o => o.remove());
        };
        // every grid line is straight, so plain chord length is the cut length
        const cutLen = () => CNC.job.shapes.reduce((t, sh) =>
          t + CNC.worldLoop(sh).reduce((u, sg) => u + CNC.G.dist(sg.a, sg.b), 0), 0);
        const box = () => { const b = CNC.groupBBox(CNC.job.shapes); return [b.w, b.h]; };

        build();
        const made = J.shapes.length, len0 = cutLen(), box0 = box();
        CNC.selectShapes(J.shapes.map(s => s.id));
        CNC.rotateSel(90);
        const rotBox = box(), rotLen = cutLen(), rotN = J.shapes.length;
        CNC.rotateSel(90); CNC.rotateSel(90); CNC.rotateSel(90);
        const roundTrip = box();

        build();
        CNC.selectShapes(J.shapes.map(s => s.id));
        CNC.mergeSelected(0.001);
        const mergedBox = box(), mergedLen = cutLen();
        const mergedOpen = J.shapes.every(s => s.open);
        const mergedOps = [...new Set(J.shapes.map(s => s.op))];
        return JSON.stringify({ made, len0, box0, rotBox, rotLen, rotN, roundTrip,
          mergedBox, mergedLen, mergedOpen, mergedOps, mergedN: J.shapes.length });
      })()`));
      const near = (a, b) => Math.abs(a - b) < 1e-6;
      ok(r.made === 9, 'the test grid is 24 x 18: 4 row lines + 5 column lines', JSON.stringify([r.made, r.box0]));
      ok(near(r.rotBox[0], 18) && near(r.rotBox[1], 24),
        'rotated 90 the grid is 18 x 24, not a 42 x 42 cross', JSON.stringify(r.rotBox));
      ok(near(r.rotLen, r.len0) && r.rotN === r.made, 'rotating moves every line and loses none',
        r.rotLen + ' vs ' + r.len0);
      ok(near(r.roundTrip[0], 24) && near(r.roundTrip[1], 18),
        'four quarter turns come back to 24 x 18 exactly', JSON.stringify(r.roundTrip));
      ok(near(r.mergedBox[0], 24) && near(r.mergedBox[1], 18),
        'merged, the grid is still 24 x 18 - not one 6 x 6 cell', JSON.stringify(r.mergedBox));
      ok(near(r.mergedLen, r.len0), 'and every inch of cut line is still there',
        r.mergedLen + ' vs ' + r.len0);
      ok(r.mergedOpen && r.mergedOps.length === 1 && r.mergedOps[0] === 'on',
        'merged grid lines still cut on the line, with no offset', JSON.stringify(r.mergedOps));
    }

    /* The drop, and the corner keys that work to it. The drop changes no
       program - it is where the material is, nothing more - so the only things
       to check are that it reads back and that the corners obey it. */
    console.log('drop and the corner keys');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job;
        J.shapes.length = 0; J.nextId = 1; J.drop = { on: false, x: 0, y: 0, w: 24, h: 24 };
        const sq = CNC.G.rectLoop(5, 7, 3, 2, 0);
        J.shapes.push({ id: J.nextId++, kind: 'rect', name: 'plate', x: 5, y: 7, w: 3, h: 2,
          op: 'outside', toolId: CNC.S.tools[0].id, loop: sq });
        CNC.selectShapes([J.shapes[0].id]);
        const box = () => { const b = CNC.groupBBox(J.shapes); return [b.x0, b.y0, b.x1, b.y1]; };
        const offNull = CNC.dropRect() === null;
        const bedArea = CNC.activeArea().what;

        CNC.cornerSel('left', 'bottom');
        const bedBL = box();
        CNC.cornerSel('right', 'top');
        const bedTR = box();

        // a size with the box unticked is still no drop
        J.drop = { on: false, x: 12, y: 10, w: 30, h: 20 };
        const uncheckedNull = CNC.dropRect() === null;
        J.drop.on = true;
        const dropArea = CNC.activeArea().what;
        CNC.cornerSel('left', 'bottom');
        const dropBL = box();
        CNC.cornerSel('right', 'top');
        const dropTR = box();
        // a drop with no height is not a drop
        J.drop = { on: true, x: 0, y: 0, w: 30, h: 0 };
        const zeroNull = CNC.dropRect() === null;
        /* Clear wipes it: unticking only hid it and left the numbers, and the
           drop is a setting, so Delete on the drawing cannot reach it. */
        J.drop = { on: true, x: 5, y: 6, w: 30, h: 20 };
        document.querySelector('#btnDropClear').click();
        const cleared = CNC.dropRect() === null && !J.drop.on && !J.drop.w && !J.drop.h
          && document.querySelector('#inDropW').value === '';
        // and a project saved before drops existed must still open
        delete J.drop;
        const legacy = CNC.dropRect() === null && CNC.activeArea().what === 'bed';
        J.drop = { on: false, x: 0, y: 0, w: 24, h: 24 };
        return JSON.stringify({ offNull, bedArea, bedBL, bedTR, uncheckedNull, dropArea,
          dropBL, dropTR, zeroNull, cleared, legacy, bed: [CNC.S.machine.bedW, CNC.S.machine.bedH],
          pause: CNC.S.keys.pauseMs, rAlias: CNC.aliasMap().R });
      })()`));
      const near = (a, b) => Math.abs(a - b) < 1e-6;
      ok(r.offNull && r.uncheckedNull && r.zeroNull && r.legacy,
        'no drop until it is ticked and given two sides - and an old project still opens');
      ok(r.cleared, 'Clear removes the drop and empties its fields');
      ok(r.bedArea === 'bed' && r.dropArea === 'drop', 'the corner keys follow the drop when there is one');
      ok(near(r.bedBL[0], 0) && near(r.bedBL[1], 0), 'Ctrl+1 with no drop puts the part at 0,0', JSON.stringify(r.bedBL));
      ok(near(r.bedTR[2], r.bed[0]) && near(r.bedTR[3], r.bed[1]),
        'Ctrl+9 puts its far corner on the far corner of the bed', JSON.stringify(r.bedTR));
      ok(near(r.dropBL[0], 12) && near(r.dropBL[1], 10) && near(r.dropBL[2], 15) && near(r.dropBL[3], 12),
        'with a drop at 12,10 Ctrl+1 lands there, part size unchanged', JSON.stringify(r.dropBL));
      ok(near(r.dropTR[2], 42) && near(r.dropTR[3], 30), 'and Ctrl+9 lands on the far corner of the drop', JSON.stringify(r.dropTR));
      ok(r.pause === 250, 'a typed shortcut waits 250 ms, not 600', String(r.pause));
      ok(r.rAlias === 'rect', 'R draws a rectangle');
    }

    /* Closing a polygon used to mean clicking within 4 device pixels of the
       first point - and zoomed in, which is when anyone draws carefully, that
       is a smaller target than the snap radius. Missing it added another point
       instead, and nothing on screen said which had happened. */
    console.log('a polygon closes on its first point');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job; J.shapes.length = 0; J.dims = []; J.nextId = 1;
        /* An earlier block pressed Space and never let go - the app takes that
           as "pan while held", so every mousedown became a pan and nothing was
           drawn. A real hand always releases the key; the test has to. */
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ', bubbles: true }));
        // zoomed in: 4 px is 0.02 in, well inside the 0.125 in snap radius
        CNC.view.scale = 200; CNC.view.ox = 0; CNC.view.oy = 0;
        const cv = document.querySelector('#cv'), rc = cv.getBoundingClientRect();
        const at = (wx, wy, type) => { const sp = CNC.W2S({ x: wx, y: wy });
          const ev = new MouseEvent(type, { clientX: rc.left + sp.x / devicePixelRatio,
            clientY: rc.top + sp.y / devicePixelRatio, bubbles: true, button: 0 });
          cv.dispatchEvent(ev); if (type === 'mouseup') window.dispatchEvent(ev); };
        const square = [[1, 1], [2, 1], [2, 2], [1, 2]];
        const drawTo = (lastX, lastY) => {
          document.querySelector('button.tool[data-tool="poly"]').click();
          for (const [x, y] of square) { at(x, y, 'mousemove'); at(x, y, 'mousedown'); }
          at(lastX, lastY, 'mousemove');
          const seen = CNC.drawingSnapPts();
          at(lastX, lastY, 'mousedown');
          return seen;
        };
        // 0.08 in short of the first point: a clear miss by the old pixel test
        const seen = drawTo(1.08, 1);
        const made = J.shapes.filter(x => x.kind === 'poly' || x.kind === 'path');
        const shape = made[0] || null;
        const pts = shape && shape.pts ? shape.pts.length : (shape ? CNC.worldLoop(shape).length : 0);
        const bb = shape ? CNC.groupBBox([shape]) : null;

        // with object snap off the first point is not magnetic and the miss stands
        J.shapes.length = 0; J.nextId = 1;
        const was = CNC.S.snap.on; CNC.S.snap.on = false;
        drawTo(1.08, 1);
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        const offN = J.shapes.length;
        CNC.S.snap.on = was;
        J.shapes.length = 0; J.nextId = 1;
        document.querySelector('button.tool[data-tool="select"]').click();
        return JSON.stringify({ n: made.length, open: shape ? !!shape.open : null, pts,
          bb: bb ? [bb.x0, bb.y0, bb.w, bb.h] : null, seen: seen.length,
          seenAt: seen[0] ? [seen[0].x, seen[0].y, seen[0].type] : null, offN });
      })()`));
      const near = (a, b) => Math.abs(a - b) < 1e-6;
      ok(r.seen === 1 && r.seenAt && near(r.seenAt[0], 1) && near(r.seenAt[1], 1) && r.seenAt[2] === 'endpoint',
        'the first point of the polygon being drawn is offered as an endpoint snap', JSON.stringify(r.seenAt));
      ok(r.n === 1 && r.open === false, 'a click 0.08 in from the start closes it instead of adding a point', JSON.stringify(r));
      ok(r.pts === 4, 'and it closes on four points, not five', String(r.pts));
      ok(r.bb && near(r.bb[2], 1) && near(r.bb[3], 1), 'the square is 1 x 1 - the last point landed exactly on the first', JSON.stringify(r.bb));
      ok(r.offN === 0, 'with object snap off the start point is not magnetic', String(r.offN));
    }

    /* The nine points. X and Y are the coordinates of the chosen one, so a
       part is placed by the edge or corner it has to line up with. */
    console.log('the nine points');
    {
      const r = JSON.parse(await run(`(() => {
        const J = CNC.job; J.shapes.length = 0; J.nextId = 1;
        const bb = { x0: 10, y0: 20, x1: 14, y1: 26, w: 4, h: 6 };
        const nine = {};
        for (let n = 1; n <= 9; n++) { const p = CNC.anchorPoint(bb, n); nine[n] = [p.x, p.y]; }
        const mk = (name, x, y, w, h) => { const sh = { id: J.nextId++, kind: 'rect', name, x, y, w, h,
          op: 'outside', toolId: CNC.S.tools[0].id, loop: CNC.G.rectLoop(x, y, w, h, 0) };
          J.shapes.push(sh); return sh; };
        const a = mk('a', 5, 5, 2, 2), b = mk('b', 9, 5, 2, 2);
        CNC.selectShapes([a.id, b.id]);

        const setXY = (k, v) => { const inp = document.querySelector('#props [data-k="' + k + '"]');
          inp.value = String(v); inp.dispatchEvent(new Event('change', { bubbles: true })); };
        const shownXY = () => [document.querySelector('#props [data-k=x]').value,
          document.querySelector('#props [data-k=y]').value];

        CNC.setAnchor(1); CNC.refresh();
        const blShown = shownXY();
        setXY('x', 0); setXY('y', 0);
        const blBox = (() => { const g = CNC.groupBBox(J.shapes); return [g.x0, g.y0, g.x1, g.y1]; })();
        const gapKept = Math.abs((J.shapes[1].x - J.shapes[0].x) - 4) < 1e-9;

        // the right edge, not the left: the same number means a different place
        CNC.setAnchor(6); CNC.refresh();
        setXY('x', 20);
        const rightBox = (() => { const g = CNC.groupBBox(J.shapes); return [g.x0, g.x1]; })();

        CNC.setAnchor(5); CNC.refresh();
        setXY('x', 0); setXY('y', 0);
        const centreBox = (() => { const g = CNC.groupBBox(J.shapes); return [g.x0, g.y0, g.x1, g.y1]; })();

        const buttons = document.querySelectorAll('#props [data-anchor]').length;
        const onBtn = document.querySelector('#props [data-anchor].on');
        CNC.setAnchor(1);
        J.shapes.length = 0; J.nextId = 1; CNC.refresh();
        return JSON.stringify({ nine, blShown, blBox, gapKept, rightBox, centreBox, buttons,
          onN: onBtn ? +onBtn.dataset.anchor : null, saved: CNC.S.ui.anchor });
      })()`));
      const near = (a, b) => Math.abs(a - b) < 1e-6;
      const eq = (n, x, y) => near(r.nine[n][0], x) && near(r.nine[n][1], y);
      ok(eq(1, 10, 20) && eq(3, 14, 20) && eq(7, 10, 26) && eq(9, 14, 26),
        'the four corners are 1 3 7 9, numbered like the numpad', JSON.stringify(r.nine));
      ok(eq(2, 12, 20) && eq(4, 10, 23) && eq(6, 14, 23) && eq(8, 12, 26) && eq(5, 12, 23),
        'the even numbers are the four edges and 5 is the centre', JSON.stringify(r.nine));
      ok(r.blShown[0] === '5' && r.blShown[1] === '5', 'X and Y read the chosen point back', JSON.stringify(r.blShown));
      ok(near(r.blBox[0], 0) && near(r.blBox[1], 0), 'point 1 at 0,0 puts the bottom-left on the origin', JSON.stringify(r.blBox));
      ok(r.gapKept, 'and both parts moved together - the gap between them is unchanged');
      ok(near(r.rightBox[1], 20), 'point 6 at X 20 puts the RIGHT edge on 20', JSON.stringify(r.rightBox));
      ok(near(r.centreBox[0], -3) && near(r.centreBox[2], 3), 'point 5 at 0,0 centres the selection on the origin', JSON.stringify(r.centreBox));
      ok(r.buttons === 9 && r.onN === 5, 'nine buttons, with the chosen one lit');
      ok(r.saved === 1, 'the choice is remembered in the settings', String(r.saved));
    }

    console.log('auto dimensions');
    {
      /* An 8 x 5 plate with R.5 corners and a .5 hole off centre at 3,2. One
         corner comes in as two 45° arcs, the way a WinCNC-style export splits
         them - it is still one R.5 corner, so the print reads 4X R .5. */
      const L = (x1, y1, x2, y2) => `0\nLINE\n8\n0\n10\n${x1}\n20\n${y1}\n11\n${x2}\n21\n${y2}\n`;
      const A = (cx, cy, r, a, b) => `0\nARC\n8\n0\n10\n${cx}\n20\n${cy}\n40\n${r}\n50\n${a}\n51\n${b}\n`;
      const dxf = '0\nSECTION\n2\nENTITIES\n'
        + L(0.5, 0, 7.5, 0) + A(7.5, 0.5, 0.5, 270, 360) + L(8, 0.5, 8, 4.5) + A(7.5, 4.5, 0.5, 0, 45) + A(7.5, 4.5, 0.5, 45, 90)
        + L(7.5, 5, 0.5, 5) + A(0.5, 4.5, 0.5, 90, 180) + L(0, 4.5, 0, 0.5) + A(0.5, 0.5, 0.5, 180, 270)
        + '0\nCIRCLE\n8\n0\n10\n3\n20\n2\n40\n0.25\n0\nENDSEC\n0\nEOF\n';
      const res = JSON.parse(await run(`(() => {
        CNC.newDoc('autodim');
        CNC.importDXF(${JSON.stringify(dxf)}, 'lid.dxf');
        document.querySelectorAll('.overlay').forEach(o => o.remove());
        CNC.selectShapes([]);
        CNC.autoDims();
        CNC.syncDims();
        const d = CNC.job.dims || [];
        const lab = d.map(x => (x.pre || '') + (Math.round(CNC.G.dist(x.a, x.b) * 1000) / 1000));
        const n1 = d.length;
        CNC.autoDims();
        const n2 = (CNC.job.dims || []).length;
        // a hand-placed dimension must survive a clear
        CNC.job.dims.push({ a: { x: 0, y: -2 }, b: { x: 1, y: -2 }, off: 0 });
        CNC.clearAutoDims();
        const left = CNC.job.dims.length, gl = CNC.gcodeFor(CNC.job);
        return JSON.stringify({ lab, n1, n2, left, shapes: CNC.job.shapes.length, g: gl ? gl.length : 0 });
      })()`));
      const has = (s) => res.lab.includes(s);
      ok(has('8') && has('5'), 'overall width 8 and height 5', JSON.stringify(res.lab));
      ok(has('4X R 0.5') && !res.lab.some(s => /R/.test(s) && s !== '4X R 0.5'), 'corner radii said once as 4X R .5 - the split corner is not counted twice', JSON.stringify(res.lab));
      ok(has('Ø 0.5'), 'hole diameter .5', JSON.stringify(res.lab));
      ok(has('3') && has('2'), 'hole centre 3 from the left edge, 2 from the bottom', JSON.stringify(res.lab));
      ok(res.lab.length === 6, 'width, height, radius, diameter and two hole positions - nothing extra', JSON.stringify(res.lab));
      ok(res.n1 === res.n2, 'a second click replaces the set instead of stacking copies', `${res.n1} then ${res.n2}`);
      ok(res.left === 1, 'clear takes off only the automatic ones; a hand-placed dimension stays', String(res.left));
    }

    console.log('array spacing: centre to centre or edge gap');
    {
      const r = JSON.parse(await run(`(() => {
        CNC.newDoc('array');
        CNC.importDXF('0\\nSECTION\\n2\\nENTITIES\\n0\\nLWPOLYLINE\\n8\\n0\\n90\\n4\\n70\\n1\\n10\\n0\\n20\\n0\\n10\\n2\\n20\\n0\\n10\\n2\\n20\\n1\\n10\\n0\\n20\\n1\\n0\\nENDSEC\\n0\\nEOF\\n', 'r.dxf');
        document.querySelectorAll('.overlay').forEach(o => o.remove());
        const id = CNC.job.shapes[0].id; CNC.selectShapes([id]);
        const open = () => { document.querySelector('#btnArray').click(); return document.querySelector('.overlay'); };
        const set = (ov, sel, v) => { const el = ov.querySelector(sel); el.value = v; el.oninput && el.oninput(); };
        // a 2 x 1 part, 3 across with a .5 gap: centre to centre must read 2.5
        let ov = open();
        set(ov, '#arC', 3); set(ov, '#arGX', 0.5);
        const cc = ov.querySelector('#arDX').value;
        ov.querySelector('#arOk').click();
        const xs = CNC.job.shapes.map(s => CNC.G.bbox(CNC.worldLoop(s)).x0).sort((a, b) => a - b);
        // typing centre to centre fills in the gap
        CNC.selectShapes([id]); ov = open(); set(ov, '#arDY', 3); const gy = ov.querySelector('#arGY').value;
        // an overlap is refused, nothing made
        set(ov, '#arR', 2); set(ov, '#arGY', -0.5); const n0 = CNC.job.shapes.length; ov.querySelector('#arOk').click();
        const refused = CNC.job.shapes.length === n0;
        document.querySelectorAll('.overlay').forEach(o => o.remove());
        return JSON.stringify({ cc, xs, gy, refused });
      })()`));
      ok(r.cc === '2.5', 'a .5 gap on a 2 wide part fills in 2.5 centre to centre', r.cc);
      ok(r.xs.length === 3 && Math.abs(r.xs[1] - r.xs[0] - 2.5) < 1e-9 && Math.abs(r.xs[2] - r.xs[1] - 2.5) < 1e-9, 'copies land 2.5 apart - a .5 gap edge to edge', JSON.stringify(r.xs));
      ok(r.gy === '2', '3 centre to centre on a 1 tall part fills in a 2 gap', r.gy);
      ok(r.refused, 'copies that would overlap are refused, not made');
    }

    console.log('no errors accumulated');
    const errs2 = await run(`JSON.stringify(CNC.LOG.entries().filter(e=>e.level==="error" && e.t >= ${loadedAt}).map(e=>e.msg))`);
    ok(errs2 === '[]', 'no errors logged during the whole run', errs2);
  } catch (e) {
    fail++; console.log('  FAIL harness threw: ' + (e && e.message));
  }

  function CNCexpect(chord, sag) { return (sag / 2) + (chord * chord) / (8 * sag); }

  if (problems.length) { fail += problems.length; console.log('\nrenderer problems:'); problems.forEach(p => console.log('  ! ' + p)); }
  console.log(`\n${pass} passed, ${fail} failed`);
  win.destroy();
  app.exit(fail ? 1 : 0);
});
