// Reads a model away from the page so that the page stays usable.
self.window = self;
importScripts('../lib/wasm_exec.js', '../lib/sysml-repl.js', 'reader.js', 'opensysml.js');
onmessage = async ({ data }) => {
  try {
    const module = await osmlRepl.compile('../lib/sysml.wasm.gz', (got, total) => postMessage({ load: got, total }));
    postMessage({ stage: 'Reading the model' });
    postMessage({ model: await OpenSysML.read(osmlRepl, module, data.name, data.files, (i, n) => postMessage({ stage: `Reading behavior ${i + 1} of ${n}` })) });
  } catch (e) { postMessage({ error: String(e?.message || e) }); }
};
