// Reads SysML v2 text. Two jobs:
//  scan(files)            a light declaration tree: names, types, default values, constraints, docs
//  collect(files, graphs) the behaviors to step through, from the graphs OpenSysML exports
// OpenSysML does the real parsing. The tree only resolves names and default values.
(function (root) {
  'use strict';
  const KIND = new Set(('package namespace part attribute action state requirement constraint item port enum calc case occurrence connection ' +
    'interface allocation concern analysis verification view viewpoint metadata subject actor objective transition stakeholder individual').split(' '));
  const LEAD = new Set(('public private protected abstract readonly derived end in out inout ref variation variant constant ordered nonunique library standard ' +
    'then assert assume require satisfy perform exhibit include verify event entry do exit use not').split(' '));
  const STOP = new Set('first if else accept send assign merge decide join fork while loop for until return import alias comment doc connect bind flow message succession dependency expose render about terminate rep language'.split(' '));

  // Statements that say what a behavior does. The tree keeps only that there is one.
  const STEP = new Set('first if else accept send assign merge decide join fork while loop for until bind flow message succession terminate'.split(' '));

  function tokens(text) {
    const out = [], re = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_][\w]*|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|:>>|::>|:>|::|:=|===|!==|==|!=|<=|>=|\*\*|->|\S/g;
    let m, line = 1, at = 0;
    while ((m = re.exec(text))) {
      for (; at < m.index; at++) if (text.charCodeAt(at) === 10) line++;
      const s = m[0];
      if (s.startsWith('//')) continue;
      out.push({ s, line, pos: m.index, end: m.index + s.length, name: /^[A-Za-z_']/.test(s) });
    }
    return out;
  }
  const plain = s => s[0] === "'" ? s.slice(1, -1) : s;
  const docText = s => s.slice(2, -2).replace(/\s*\n\s*\*?\s*/g, ' ').replace(/^[\s*]+|\s+$/g, '');

  function scan(files) {
    const top = { q: '', name: '', kind: 'root', kids: new Map(), all: [], imports: [], types: [], supers: [], lead: [] };
    const all = new Map(), byName = new Map(), list = [];
    let anon = 0;

    function declare(parent, d) {
      const key = d.name || `@${++anon}`;
      const old = parent.kids.get(key);
      if (old && old.kind === 'package' && d.kind === 'package') return old;
      d.q = parent.q ? `${parent.q}::${key}` : key; d.parent = parent; d.kids = new Map(); d.all = []; d.imports = [];
      if (!old) { parent.kids.set(key, d); all.set(d.q, d); }
      if (d.short && !parent.kids.has(d.short)) parent.kids.set(d.short, d);
      parent.all.push(d); list.push(d);
      if (d.name) { if (!byName.has(d.name)) byName.set(d.name, []); byName.get(d.name).push(d); }
      return d;
    }
    // One declaration head: the tokens before ';' or '{'.
    function head(t, text, file) {
      const d = { file, line: t[0].line, lead: [], kind: '', def: false, name: '', types: [], supers: [], redef: '', ref: '', by: '', value: '' };
      let i = 0;
      while (i < t.length && (LEAD.has(t[i].s) || KIND.has(t[i].s) || t[i].s === 'def' || t[i].s === '#')) {
        const s = t[i].s;
        if (s === '#') { i += 2; continue; }
        if (s === 'def') d.def = true; else if (KIND.has(s)) d.kind = s === 'case' && d.lead.includes('use') ? 'use case' : s; else d.lead.push(s);
        i++;
      }
      if (t[i] && STOP.has(t[i].s)) return t[i].s === 'import' ? { import: t.slice(i + 1).map(x => plain(x.s)).join('') } : null;
      if (t[i]?.s === '<') { d.short = plain(t[i + 1]?.s || ''); i += 3; }
      const path = () => { let s = ''; while (t[i] && (t[i].name || t[i].s === '::' || t[i].s === '.' || (t[i].s === '~' && !s)) && !(t[i].name && /[\w']$/.test(s) && !/[.:]$/.test(s))) { if (t[i].s !== '~') s += t[i].s; i++; } return s; };
      const refers = !d.kind && d.lead.some(x => ['perform', 'exhibit', 'include', 'satisfy', 'assert', 'require', 'assume', 'verify'].includes(x));
      if (!d.kind && !refers && !t[i]?.name && ![':>>', ':>'].includes(t[i]?.s)) return null;
      if (t[i]?.name && !['redefines', 'subsets', 'specializes', 'by', 'default', 'defined', 'references'].includes(t[i].s)) {
        const p = path();
        if (refers) { d.ref = p; d.name = plain(segs(p).pop() || ''); } else d.name = plain(segs(p).pop() || '');
      }
      for (; i < t.length;) {
        const s = t[i].s;
        if (s === '[') { const m = []; for (let k = i + 1; t[k] && t[k].s !== ']'; k++) m.push(t[k].s); if (!['1', '0..1', '1..1'].includes(m.join(''))) d.many = true; let n = 0; do { if (t[i].s === '[') n++; if (t[i].s === ']') n--; i++; } while (i < t.length && n); continue; }
        if (s === ':' || s === 'defined') { i++; if (t[i]?.s === 'by') i++; do { if (t[i]?.s === ',') i++; const p = path(); if (p) d.types.push(p); else break; } while (t[i]?.s === ','); continue; }
        if (s === ':>' || s === 'subsets' || s === 'specializes') { i++; do { if (t[i]?.s === ',') i++; const p = path(); if (p) d.supers.push(p); else break; } while (t[i]?.s === ','); continue; }
        if (s === ':>>' || s === 'redefines') { i++; const p = path(); d.redef = p; if (!d.name) d.name = plain(segs(p).pop() || ''); continue; }
        if (s === '::>' || s === 'references') { i++; d.ref = path(); continue; }
        if (s === 'by') { i++; d.by = path(); continue; }
        if (s === '=' || s === ':=' || s === 'default') { i++; if (s === 'default' && ['=', ':='].includes(t[i]?.s)) i++; if (t[i]) d.value = text.slice(t[i].pos, t[t.length - 1].end); break; }
        i++;
      }
      return d.name || d.kind || d.ref ? d : null;
    }
    function body(t, i, parent, text, file) {
      let buf = [];
      for (; i < t.length; i++) {
        const s = t[i].s;
        if (s.startsWith('/*')) { if (buf.some(x => x.s === 'doc')) { parent.doc ||= docText(s); buf = []; } continue; }
        if (s === ';') { if (buf.length) add(buf, parent, text, file); buf = []; continue; }
        if (s === '{') {
          const d = buf.length ? add(buf, parent, text, file) : null, from = i + 1;
          buf = [];
          const scope = d || { q: parent.q, kids: new Map(), all: [], imports: [], parent, lead: [], types: [], supers: [] };
          i = body(t, i + 1, scope, text, file);
          if (d && d.kind === 'constraint' && t[i]) {
            const inner = t.slice(from, i); let k = inner.length, n = 0;
            while (k > 0) { const c = inner[k - 1].s; if (c === '}') n++; if (c === '{') n--; if (!n && (c === ';' || c.startsWith('/*') || (c === '}' && n === 0))) break; k--; }
            if (inner[k]) { d.expr = text.slice(inner[k].pos, inner[inner.length - 1].end); d.exprLine = inner[k].line; }
          }
          continue;
        }
        if (s === '}') return i;
        buf.push(t[i]);
      }
      return i;
    }
    function add(buf, parent, text, file) {
      const d = head(buf, text, file);
      if (!d) { const x = buf.find(x => !LEAD.has(x.s)); if (x && STEP.has(x.s)) parent.does = true; return null; }
      if (d.import != null) { parent.imports.push(d.import); return null; }
      if (parent.kind === 'enum' && !d.kind) d.kind = 'enum';
      return declare(parent, d);
    }
    for (const [file, text] of Object.entries(files)) body(tokens(text), 0, top, text, file);
    return { top, all, byName, list };
  }
  function segs(p) { return (p.match(/'(?:\\.|[^'\\])*'|[A-Za-z_]\w*/g) || []).map(plain); }

  // ---- names
  function member(T, d, name, seen = new Set()) {
    if (!d || seen.has(d)) return null;
    seen.add(d);
    const own = d.kids.get(name);
    if (own) return own;
    const bound = d.kind === 'subject' && /^[\w'.:\s]+$/.test(d.value) ? d.value : ''; // subject robot = myRobot;
    for (const p of [d.ref, ...d.types, ...d.supers, d.redef, bound].filter(Boolean)) {
      const t = find(T, d.parent, p, seen);
      const m = t && t.decl !== d && member(T, t.decl, name, seen);
      if (m) return m;
    }
    return null;
  }
  // Finds a path such as `robot.battery.soc` from inside `scope`. id names the feature on its way there.
  function find(T, scope, path, seen) {
    const parts = Array.isArray(path) ? path : segs(path);
    if (!parts.length) return null;
    let hit = null;
    for (let d = scope; d && !hit; d = d.parent) {
      const m = member(T, d, parts[0], seen ? new Set(seen) : undefined);
      if (m) { hit = { decl: m, id: m.parent === d || !d.q ? m.q : `${d.q}::${parts[0]}` }; break; }
      for (const im of d.imports) {
        const s = im.replace(/::\*\*?$/, '').replace(/::\*$/, ''), wild = im !== s, names = s.split('::');
        if (!wild && names[names.length - 1] !== parts[0]) continue;
        const p = byPath(T, names), g = p && (wild ? p.kids.get(parts[0]) : p);
        if (g) { hit = { decl: g, id: g.q }; break; }
      }
    }
    if (!hit) { const c = (T.byName.get(parts[0]) || []).filter(x => x.def || x.kind === 'package'); if (c.length === 1) hit = { decl: c[0], id: c[0].q }; }
    for (const p of parts.slice(1)) {
      if (!hit) return null;
      const m = member(T, hit.decl, p);
      hit = m && { decl: m, id: m.parent === hit.decl && hit.decl.q === hit.id ? m.q : `${hit.id}::${p}` };
    }
    return hit;
  }
  function byPath(T, names) { let d = T.top; for (const n of names) d = d && d.kids.get(n); return d || null; }

  // ---- behaviors
  // OpenSysML 0.13 exports no graph for use cases. They are read as actions; every line stays where it is.
  // Only use case bodies are touched: verifications and requirements keep their subject and objective.
  function asActions(text) {
    if (!/\buse\s+case\b/.test(text)) return text;
    const t = tokens(text), cut = [], put = (a, b, s) => cut.push([t[a].pos, t[b].end, s]);
    for (let i = 0; i + 1 < t.length; i++) {
      if (t[i].s !== 'use' || t[i + 1].s !== 'case') continue;
      if (t[i - 1]?.s === 'include') put(i - 1, i + 1, 'perform action'); else put(i, i + 1, 'action');
      let k = i + 2; while (t[k] && t[k].s !== '{' && t[k].s !== ';') k++;
      if (t[k]?.s !== '{') continue;
      for (let n = 0; t[k]; k++) {
        if (t[k].s === '{') n++; else if (t[k].s === '}' && !--n) break;
        else if (n === 1 && t[k].s === 'objective') put(k, k, 'requirement');
        else if (n === 1 && (t[k].s === 'subject' || t[k].s === 'actor') && ['{', ';', '}'].includes(t[k - 1].s.startsWith('/*') ? ';' : t[k - 1].s) && (t[k + 1]?.name || t[k + 1]?.s === ':>>')) put(k, k, 'in ref');
      }
    }
    let out = '', at = 0;
    for (const [a, b, s] of cut.sort((x, y) => x[0] - y[0])) { if (a < at) continue; out += text.slice(at, a) + s + '\n'.repeat((text.slice(a, b).match(/\n/g) || []).length); at = b; }
    return out + text.slice(at);
  }
  const quote = q => q.split('::').map(s => /^[A-Za-z_]\w*$/.test(s) ? s : `'${s}'`).join('::');
  const isBehavior = d => ['action', 'state', 'use case'].includes(d.kind) || d.lead?.includes('perform') || d.lead?.includes('exhibit');

  async function collect(name, files, query, onProgress = () => {}) {
    const T = scan(files), B = {}, lines = {}, enc = new TextEncoder();
    for (const f in files) {
      const bytes = enc.encode(asActions(files[f])), at = [0];
      bytes.forEach((b, i) => { if (b === 10) at.push(i + 1); });
      lines[f] = { at, text: files[f].split('\n') };
    }
    const where = span => {
      const L = lines[span?.document];
      if (!L || !span.len) return {};
      let lo = 0, hi = L.at.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (L.at[m] <= span.offset) lo = m; else hi = m - 1; }
      return { file: span.document, line: lo + 1, src: (L.text[lo] || '').trim() };
    };
    const docOf = q => { const d = T.all.get(q); if (!d) return ''; if (d.doc) return d.doc; for (const p of [d.ref, ...d.types]) { const t = p && find(T, d.parent, p); if (t && t.decl !== d) { const x = t.decl.doc || (t.decl.q !== q && docOf(t.decl.q)); if (x) return x; } } return ''; };

    async function add(q, top) {
      if (q in B) { if (B[q] && top) B[q].top = true; return B[q]; }
      B[q] = null;
      const g = await query(quote(q));
      if (!g) return null;
      for (const a of g.actions || []) await action(a.name, a);
      for (const s of g.states || []) await state(s.name, s);
      if (B[q] && top) B[q].top = true;
      return B[q];
    }
    async function target(q, depth = 0) {
      const d = T.all.get(q);
      if (!d || depth > 5) return null;
      for (const p of [d.ref, ...d.types].filter(Boolean)) {
        const t = find(T, d.parent, p);
        if (!t || t.decl === d || !isBehavior(t.decl)) continue;
        if (await add(t.decl.q)) return t.decl.q;
        const more = await target(t.decl.q, depth + 1);
        if (more) return more;
      }
      return null;
    }
    // Blocks without a name have a position (`file#12+30`) for a scope; the enclosing block's scope stands in.
    const named = s => s && !s.includes('#') ? s : '';
    // Statements the debugger can carry out; anything else only marks what it writes as unknown.
    function statements(list) {
      return (list || []).flatMap(s => {
        if (s.kind === 'assign') return [{ op: 'set', to: s.chain?.text || s.name, expr: s.value?.text || '', scope: named(s.scope) }];
        if (s.kind === 'send') return [{ op: 'send', what: s.message?.text || '', to: s.target || '' }];
        if (s.kind === 'block') return statements(s.body?.statements);
        if (s.kind === 'if' && s.condition) return [{ op: 'if', cond: s.condition.text, scope: named(s.scope), then: statements(s.then?.statements), else: statements(s.else?.statements) }];
        const lost = []; JSON.stringify(s, (k, v) => { if (v?.kind === 'assign') lost.push({ op: 'lose', to: v.chain?.text || v.name, scope: named(v.scope) }); return v; });
        return [{ op: 'skip', what: s.kind }, ...lost];
      });
    }
    async function action(q, g) {
      if (B[q]) return;
      if (!g.nodes?.length) return;
      const b = B[q] = { name: q, kind: 'action', doc: docOf(q), nodes: [], edges: [] };
      if (T.all.get(q)?.kind === 'use case') b.kind2 = 'use case';
      for (const n of g.nodes) {
        const node = { id: n.id, kind: n.kind === 'action usage' || n.body?.length ? 'action' : n.kind, name: n.name || (n.body?.length ? [n.body[0].kind, n.body[0].chain?.text || n.body[0].name].filter(Boolean).join(' ') : ''), scope: n.scope || '', into: [], run: statements(n.body), ...where(n.span) };
        const sub = n.subflow?.graph;
        if (sub?.nodes?.length) { await action(n.scope, sub); node.into.push(n.scope); }
        else if (node.kind === 'action') {
          let hit = null;
          for (const p of n.performs || []) if (!hit && await add(p)) hit = p;
          hit ||= await target(n.scope);
          if (hit) node.into.push(hit);
          node.doc = docOf(n.scope) || docOf((n.performs || [])[0]);
        }
        b.nodes.push(node);
      }
      for (const e of g.edges || []) b.edges.push({ s: e.source, t: e.target, guard: e.guard?.text || (e.else ? 'else' : ''), ...where(e.decl) });
    }
    async function state(q, g) {
      const verts = g.vertices.filter(v => v.id !== g.machine);
      if (!verts.length || B[q]) return;
      const b = B[q] = { name: q, kind: 'state', doc: docOf(q), initial: g.initial, nodes: [], edges: [] };
      const part = async (items, node) => {
        const run = [];
        for (const it of items || []) {
          const st = statements(it.body);
          run.push(...(st.length ? st : it.name ? [{ op: 'run', what: it.name }] : []));
          const hit = it.name && !st.length && await target(`${it.scope}::${it.name}`);
          if (hit && node && !node.into.includes(hit)) node.into.push(hit);
        }
        return run;
      };
      for (const v of verts) {
        const node = { id: v.id, kind: 'state', name: v.name || '', scope: v.scope || '', into: [], doc: docOf(v.scope), ...where(v.span) };
        node.entry = await part(v.entry, node); node.do = await part(v.do, node); node.exit = await part(v.exit, node);
        if (v.scope && v.scope !== q && await add(v.scope)) node.into.unshift(v.scope);
        b.nodes.push(node);
      }
      for (const t of g.transitions || []) {
        const tr = t.trigger || null;
        b.edges.push({ s: t.source, t: t.target, trigger: tr ? tr.text || (tr.signalType || '').split('::').pop() || 'signal' : '', after: tr?.duration?.text || '',
          guard: t.guard?.text || '', scope: t.bodyScope || q, effect: await part(t.effect), ...where(t.decl) });
      }
    }
    const list = [];
    (function walk(d, inside) {
      for (const k of d.all) {
        const b = isBehavior(k) && !!k.name;
        if (b && (!inside || k.def)) list.push(k.q);
        if (k.kind !== 'verification') walk(k, inside || b); // what a test performs is not a behavior of its own
      }
    })(T.top, false);
    for (let i = 0; i < list.length; i++) { onProgress(i, list.length); await add(list[i], true); }
    const found = Object.fromEntries(Object.entries(B).filter(([, b]) => b));
    return { model: name, files, behaviors: found };
  }
  root.Reader = { scan, find, member, segs, collect, asActions, quote, isBehavior };
})(globalThis);
