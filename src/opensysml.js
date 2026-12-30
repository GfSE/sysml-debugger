// Runs OpenSysML's own command line, compiled to WebAssembly, and asks it for graphs one by one.
// host is lib/sysml-repl.js. Works in a worker and in Node.
(function (root) {
  'use strict';
  async function read(host, module, name, files, onProgress) {
    let out = '', wake = null;
    const idle = () => { const w = wake; wake = null; w && w(); }, quiet = () => new Promise(r => { wake = r; });
    const disk = {};
    for (const f in files) disk['/model/' + f] = root.Reader.asActions(files[f]);
    const ready = quiet();
    const s = await host.start({ module, files: disk, cwd: '/model', args: ['.'], onOutput: t => { out += t; }, onWaiting: idle });
    s.done.then(idle);
    await ready;
    if (s.exited) throw new Error(out.trim().slice(0, 600) || 'OpenSysML stopped.');
    const problems = out.split('\n').filter(l => /:\d+: (error|warning)\b/.test(l)).map(l => l.trim());
    const ask = async line => { out = ''; const p = quiet(); s.send(line + '\n'); await p; return out; };
    const model = await root.Reader.collect(name, files, async q => {
      const text = await ask('%graphs ' + q), at = text.indexOf('{"version"');
      if (at < 0) return null;
      try { return JSON.parse(text.slice(at, text.lastIndexOf('}') + 1)); } catch { return null; }
    }, onProgress);
    model.problems = problems.filter(l => /:\d+: error\b/.test(l)); model.warnings = problems.length - model.problems.length;
    return model;
  }
  root.OpenSysML = { read };
})(globalThis);
