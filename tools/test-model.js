#!/usr/bin/env node
// Runs the behavior tests a model contains. Exit code 1 unless all pass.
//   node tools/test-model.js path/to/model [--exclude integration.sysml] [--fail-on failed] [--debugger https://...]
const fs = require('fs'), path = require('path'), { read, folder, ModelTests } = require('./node.js');
const args = process.argv.slice(2), opt = { exclude: [], 'fail-on': 'undecided', debugger: 'https://gfse.github.io/sysml-debugger/' };
let dir = null;
for (let i = 0; i < args.length; i++) {
  if (args[i].startsWith('--')) { const k = args[i].slice(2), v = args[++i]; if (!(k in opt) || v === undefined) usage(`Unknown option ${args[i - 1]}`); if (k === 'exclude') opt.exclude.push(...v.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)); else opt[k] = v; }
  else dir = args[i];
}
function usage(m) { console.error(`${m}\nUsage: node tools/test-model.js <model folder> [--exclude file.sysml] [--fail-on failed|undecided] [--debugger url]`); process.exit(2); }
if (!dir || !fs.existsSync(dir)) usage(dir ? `No such folder: ${dir}` : 'Which model?');
if (!['failed', 'undecided'].includes(opt['fail-on'])) usage('--fail-on is failed or undecided');

(async () => {
  const files = folder(dir, opt.exclude), env = process.env, ci = env.GITHUB_ACTIONS === 'true';
  if (!Object.keys(files).length) usage(`No .sysml files in ${dir}`);
  const model = await read(path.basename(path.resolve(dir)), files), T = ModelTests.of(model), out = T ? T.all() : [];
  const rel = f => path.relative(env.GITHUB_WORKSPACE || process.cwd(), path.join(path.resolve(dir), f)).split(path.sep).join('/');
  const link = r => {
    if (!env.GITHUB_REPOSITORY) return '';
    const at = path.relative(env.GITHUB_WORKSPACE || '.', path.resolve(dir)).split(path.sep).map(encodeURIComponent).join('/');
    const q = new URLSearchParams({ repo: `https://github.com/${env.GITHUB_REPOSITORY}/tree/${env.GITHUB_SHA}/${at}`, test: r.q });
    if (opt.exclude.length) q.set('exclude', opt.exclude.join(','));
    return `${opt.debugger}?${q}`;
  };
  const esc = s => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A'), prop = s => esc(s).replace(/:/g, '%3A').replace(/,/g, '%2C'), cell = s => String(s).replace(/\|/g, '\\|').replace(/[<>\n]/g, c => ({ '<': '&lt;', '>': '&gt;', '\n': ' ' })[c]);
  const mark = { passed: '✓', failed: '✗', undecided: '?' }, vals = r => Object.entries(r.values).map(([k, v]) => `${k}=${v}`).join(' ');
  for (const r of out) {
    console.log(`${mark[r.verdict]} ${r.verdict.padEnd(9)} ${r.name}${r.why ? `\n    ${r.why}` : ''}${vals(r) ? `\n    ${vals(r)}` : ''}`);
    if (ci && r.verdict !== 'passed') console.log(`::${r.verdict === 'failed' || opt['fail-on'] === 'undecided' ? 'error' : 'warning'} file=${prop(rel(r.file))},line=${r.line},title=${prop(`Test ${r.name} ${r.verdict}`)}::${esc(r.why)}`);
  }
  const n = v => out.filter(r => r.verdict === v).length, sum = `${out.length} tests: ${n('passed')} passed, ${n('failed')} failed, ${n('undecided')} undecided`;
  console.log(out.length ? `\n${sum}` : 'No tests found. A test is a verification with an objective that verifies a requirement and a perform. See the README.');
  if (model.problems.length) console.log(`The parser reported ${model.problems.length} errors in the model, the first: ${model.problems[0]}`);
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `## Behavior tests\n\n${out.length ? sum : 'No tests found.'}\n\n${out.length ? `| | Test | What happened | End values | |\n|---|---|---|---|---|\n${out.map(r => `| ${mark[r.verdict]} | ${cell(r.name)} | ${cell(r.why || r.doc)} | ${cell(vals(r))} | ${link(r) ? `[Step through it](${link(r).replace(/\)/g, '%29')})` : ''} |`).join('\n')}\n` : ''}`);
  process.exit(!out.length || n('failed') || (opt['fail-on'] === 'undecided' && n('undecided')) ? 1 : 0);
})().catch(e => { console.error(e.message || e); process.exit(2); });
