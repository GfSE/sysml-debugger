// Random flows with values, guards, loops and nested actions: does the debugger end like OpenSysML's own runtime?
// node test/compare.js [how many] [seed]
const { read, Debugger, Values } = require('../tools/node.js');
let seed = +(process.argv[3] || 7); const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), one = a => a[int(0, a.length - 1)];
const V = ['x', 'y', 'z'];
const expr = d => d && rnd() < .6 ? `(${expr(d - 1)} ${one(['+', '-', '*'])} ${expr(d - 1)})` : rnd() < .6 ? one(V) : String(int(0, 9));
const cond = () => { const c = () => `${expr(1)} ${one(['<', '<=', '>', '>=', '=='])} ${int(-5, 20)}`; return rnd() < .3 ? `(${c()}) ${one(['and', 'or'])} (${c()})` : rnd() < .2 ? `not (${c()})` : c(); };
const set = v => `assign ${v} := ${expr(1)};`;
function flow(i) {
  const out = V.map(v => `attribute ${v} : Integer ${i % 4 ? '' : 'default '}:= ${int(0, 9)};`).concat('attribute count : Integer := 0;'), n = int(2, 5);
  const act = (name, body) => { const r = rnd(); return r < .2 ? `action ${name} { action ${name}p { ${body} } action ${name}q { ${set(one(V))} } first ${name}p then ${name}q; }`
    : r < .35 ? `action ${name} { if ${cond()} { ${body} } else { ${set(one(V))} } }` : `action ${name} { ${body} }`; };
  for (let k = 0; k < n; k++) out.push(act('a' + k, set(one(V)) + (rnd() < .4 ? ' ' + set(one(V)) : '')));
  out.push('first start then a0;'); for (let k = 1; k < n; k++) out.push(`first a${k - 1} then a${k};`);
  const last = 'a' + (n - 1);
  if (i % 3 === 0) out.push(`decide d; if ${cond()} then e; else f; action e { ${set('x')} } action f { ${set('y')} } first ${last} then d; first e then m; first f then m; merge m; action g { ${set('z')} } first m then g; first g then done;`);
  else if (i % 3 === 1) out.push(`merge m; action body { assign count := count + 1; ${set(one(V))} } decide d; if count < ${int(1, 6)} ${rnd() < .5 ? 'and ' + '(' + cond() + ')' : ''} then m; else z1; action z1 { ${set('x')} } first ${last} then m; first m then body; first body then d; first z1 then done;`);
  else out.push(`fork k; action p { assign x := x + 1; } action q { assign y := y + 2; } join j; first ${last} then k; first k then p; first k then q; first p then j; first q then j; action r { assign z := x - y; } first j then r; first r then done;`);
  if (i % 4) return `package F${i} { private import ScalarValues::*; action def A { ${out.join('\n  ')} } }`;
  // every fourth: A only overrides a step and a start value, the rest is inherited
  return `package F${i} { private import ScalarValues::*; action def Base { ${out.join('\n  ')} } action def A :> Base { attribute :>> ${one(V)} : Integer default := ${int(0, 9)}; action :>> a${int(0, n - 1)} { ${set(one(V))} } } }`;
}
(async () => {
  const n = +(process.argv[2] || 150), files = {}; for (let i = 0; i < n; i++) files[`f${i}.sysml`] = flow(i);
  const truth = {}, start = osmlRepl.start; let s, out = '';
  // ask OpenSysML for the graphs, then have it run each action
  const { Reader } = globalThis;
  let wake; const quiet = () => new Promise(r => wake = r), zlib = require('zlib'), fs = require('fs');
  const module = await WebAssembly.compile(zlib.gunzipSync(fs.readFileSync(__dirname + '/../lib/sysml.wasm.gz')));
  const disk = {}; for (const f in files) disk['/model/' + f] = files[f];
  let p = quiet(); s = await start({ module, files: disk, cwd: '/model', args: ['.'], onOutput: t => out += t, onWaiting: () => { const w = wake; wake = null; w && w(); } }); await p;
  if (/: error/.test(out)) console.log(out.split('\n').filter(l => /: error/.test(l)).slice(0, 5));
  const ask = async l => { out = ''; const p = quiet(); s.send(l + '\n'); await p; return out; };
  for (let i = 0; i < n; i++) { await ask(`%action F${i}::A`); truth[i] = await ask('%continue');  }
  const m = await read('t', files); let ok = 0, bad = 0, skipped = 0, open = 0;
  for (let i = 0; i < n; i++) {
    const d = new Debugger(m).start(`F${i}::A`); let f = d.S.root, c = 0;
    while (!d.S.over && c++ < 2000) { const a = d.active(d.S.root); if (!a.length) break; const x = a.find(x => { const q = d.question(d.S.root, x); return !q || q.pick != null || !(d.S.frames[d.S.root].inner || {})[x]; }); if (x == null) break; d.step(d.S.root, x); }
    const want = {}; let seen = 0;
    for (const mm of truth[i].matchAll(/^\s*(x|y|z|count)\s*(?:=|:=|:)\s*(-?[\d.eE+]+)(.*)/gm)) { seen++; if (/order-dependent/.test(mm[3])) open++; else want[mm[1]] = +mm[2]; } // the model leaves the order open: no single right value
    if (seen < 4) { skipped++; if (skipped < 4) console.log('no result from OpenSysML:', truth[i].slice(0, 300)); continue; }
    const got = {}; for (const v of Object.keys(want)) got[v] = d.value(d.ref(d.scopeOf(`F${i}::A`), [v]))?.n;
    if (d.S.over && Object.keys(want).every(k => Math.abs(want[k] - got[k]) <= 1e-9 * Math.max(1, Math.abs(want[k])))) ok++; else if (bad++ < 4) console.log('DIFF', i, want, got, d.S.over, '\n', files[`f${i}.sysml`]);
  }
  console.log(`${ok} of ${ok + bad} flows end with the same values${skipped ? `, ${skipped} skipped` : ''}${open ? `; ${open} values depend on an order the model leaves open` : ''}`); process.exit(bad ? 1 : 0);
})();
