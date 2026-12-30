// Random state machines with signals, guards, entry, exit and effects against OpenSysML's own state debugger.
// node test/compare-states.js [how many] [seed]
const fs = require('fs'), zlib = require('zlib'), { read, Debugger } = require('../tools/node.js');
let seed = +(process.argv[3] || 5); const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647, int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), one = a => a[int(0, a.length - 1)];
const set = () => `assign ${one(['x', 'y'])} := ${one(['x', 'y'])} ${one(['+', '-'])} ${int(1, 9)};`;
const SIG = ['Go', 'Stop', 'Turn'];
function machine(i) {
  const n = int(2, 4), out = [`attribute x : Integer := ${int(0, 9)};`, `attribute y : Integer := ${int(0, 9)};`, 'entry; then s0;'], used = new Set();
  for (let k = 0; k < n; k++) out.push(`state s${k} { ${rnd() < .5 ? `entry action { ${set()} }` : ''} ${rnd() < .5 ? `exit action { ${set()} }` : ''} }`);
  for (let k = 0, t = 0; k < n; k++) for (const s of SIG) if (rnd() < .6) out.push(`transition t${t++} first s${k} accept ${s} ${rnd() < .5 ? `if x ${one(['<', '>'])} ${int(-5, 15)}` : ''} ${rnd() < .5 ? `do action { ${set()} }` : ''} then s${int(0, n - 1)};`);
  return `package M${i} { private import ScalarValues::*; ${SIG.map(s => `attribute def ${s};`).join(' ')} state def M { ${out.join('\n ')} } }`;
}
(async () => {
  const n = +(process.argv[2] || 60), files = {}; for (let i = 0; i < n; i++) files[`m${i}.sysml`] = machine(i);
  let out = '', wake; const quiet = () => new Promise(r => wake = r), module = await WebAssembly.compile(zlib.gunzipSync(fs.readFileSync(__dirname + '/../lib/sysml.wasm.gz')));
  const disk = {}; for (const f in files) disk['/model/' + f] = files[f];
  let p = quiet(); const s = await osmlRepl.start({ module, files: disk, cwd: '/model', args: ['.'], onOutput: t => out += t, onWaiting: () => { const w = wake; wake = null; w && w(); } }); await p;
  const errs = out.split('\n').filter(l => /: error/.test(l)); if (errs.length) console.log(errs.slice(0, 3));
  const ask = async l => { out = ''; const p = quiet(); s.send(l + '\n'); await p; return out; };
  const m = await read('t', files); let ok = 0, bad = 0, events = 0;
  for (let i = 0; i < n; i++) {
    await ask(`%state M${i}::M`);
    const d = new Debugger(m).start(`M${i}::M`), r = d.S.root; let same = true;
    for (let k = 0; k < 8 && same; k++) {
      const sig = one(SIG); await ask(`%send M${i}::${sig}`); await ask('%step'); const c = await ask('%current');
      const q = d.question(r, d.active(r)[0]), t = q?.options.find(o => o.label.split(' ')[0] === sig && o.val === true); if (t) d.step(r, d.active(r)[0], t.i);
      const get = v => d.value(d.ref(d.scopeOf(`M${i}::M`), [v]))?.n, mine = `${d.node(r, d.active(r)[0]).name} ${get('x')} ${get('y')}`;
      const theirs = `${/Current state: (\w+)/.exec(c)?.[1]} ${/\bx = (-?\d+)/.exec(c)?.[1]} ${/\by = (-?\d+)/.exec(c)?.[1]}`; events++;
      if (mine !== theirs) { same = false; if (bad < 3) console.log('DIFF', i, k, sig, 'debugger', mine, 'OpenSysML', theirs, '\n' + files[`m${i}.sysml`]); }
    }
    same ? ok++ : bad++;
  }
  console.log(`${ok} of ${ok + bad} state machines agree after every signal (${events} signals)`); process.exit(bad ? 1 : 0);
})();
