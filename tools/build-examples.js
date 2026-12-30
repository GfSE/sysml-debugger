// node tools/build-examples.js out.json "Name=folder" ...   Reads models once, so the page can open them at once.
const fs = require('fs'), { read, folder } = require('./node.js');
(async () => {
  const [out, ...list] = process.argv.slice(2), models = [];
  for (const a of list) {
    const [name, dir] = a.split('='), m = await read(name, folder(dir, ['integration.sysml']));
    console.log(`${name}: ${Object.keys(m.files).length} files, ${Object.values(m.behaviors).filter(b => b.top).length} behaviors, ${m.problems.length} errors`);
    m.problems.slice(0, 3).forEach(p => console.log('  ' + p.slice(0, 200)));
    models.push(m);
  }
  fs.writeFileSync(out, JSON.stringify(models)); process.exit(0);
})();
