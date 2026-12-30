// The page's own scripts under Node: for tests and for building examples/examples.json.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), vm = require('vm');
const at = (...p) => path.join(__dirname, '..', ...p), load = f => vm.runInThisContext(fs.readFileSync(at(f), 'utf8'), { filename: f });
['lib/wasm_exec.js', 'lib/sysml-repl.js', 'src/reader.js', 'src/values.js', 'src/engine.js', 'src/tests.js', 'src/opensysml.js'].forEach(load);
let module_;
const wasm = () => module_ ||= WebAssembly.compile(zlib.gunzipSync(fs.readFileSync(at('lib/sysml.wasm.gz'))));
function folder(dir, skip = []) {
  const files = {};
  (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const p = path.join(d, e.name), r = path.relative(dir, p); if (e.isDirectory()) walk(p); else if (r.endsWith('.sysml') && !skip.some(s => r.toLowerCase().endsWith(s))) files[r] = fs.readFileSync(p, 'utf8'); } })(dir);
  return files;
}
const read = async (name, files) => OpenSysML.read(osmlRepl, await wasm(), name, files);
module.exports = { read, folder, Debugger, ModelTests, Reader, Values, OpenSysML };
