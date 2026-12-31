// Walks the graphs of one model. S is plain JSON, so undo is a copy.
// S.v holds what was set while running, by feature id; default values come from the model.
(function (root) {
  'use strict';
  const { find, member, scan } = root.Reader, V = root.Values, MAX = 3000;

  class Debugger {
    constructor(model) {
      this.B = model.behaviors; this.T = scan(model.files); this.checksCache = null;
      this.counts = new Map();
    }
    supers(d, seen = new Set()) { // a definition and everything it specializes
      if (!d || seen.has(d)) return seen;
      seen.add(d);
      for (const s of d.supers) { const x = find(this.T, d.parent, s); if (x) this.supers(x.decl, seen); }
      return seen;
    }
    // How many things of this kind the model has: 0, 1 or 2 for "several".
    count(def) {
      if (this.counts.has(def)) return this.counts.get(def);
      this.counts.set(def, 2); // a definition that contains itself
      let n = 0;
      for (const d of this.T.list) {
        if (d.def || !['part', 'item', 'port', 'occurrence'].includes(d.kind) || d.redef) continue;
        if (!d.types.some(t => { const x = find(this.T, d.parent, t); return x && this.supers(x.decl).has(def); })) continue;
        let owner = d.parent; while (owner && !owner.def && owner.kind !== 'package') owner = owner.parent;
        n += (d.many ? 2 : 1) * (owner?.def ? Math.max(1, this.count(owner)) : 1);
      }
      n = Math.min(n, 2); this.counts.set(def, n);
      return n;
    }
    // Other names of a feature: `lamp.led.isOn` is `LampSystem::led::isOn` for a run on the definition, and `Led::isOn`.
    others(id) {
      const out = [], seen = new Set([id]), todo = [{ id, sure: true }];
      while (todo.length) {
        const at = todo.shift(), p = at.id.split('::');
        let d = this.T.top;
        for (let k = 0; k < p.length && d; k++) {
          d = member(this.T, d, p[k]);
          if (!d) break;
          const rest = p.slice(k + 1).join('::');
          if (!rest) { if (d.redef) { const a = this.above(d); if (a && !seen.has(a.q)) { seen.add(a.q); const x = { id: a.q, sure: at.sure && this.count(a.parent) <= 1 }; out.push(x); todo.push(x); } } break; }
          for (const t of [...d.types, ...d.supers]) {
            const x = find(this.T, d.parent, t);
            if (!x) continue;
            const q = `${x.decl.q}::${rest}`;
            if (!seen.has(q)) { seen.add(q); const o = { id: q, sure: at.sure && this.count(x.decl) <= 1 }; out.push(o); todo.push(o); }
          }
        }
      }
      return out;
    }
    alias(id) { return (this.names ||= new Map()).get(id) || this.names.set(id, this.others(id)).get(id); }
    // given: start values that replace the model's defaults, by feature id. test: { name, verify } while a verification runs.
    // before: the state another behavior of the same test left behind.
    start(name, { given = {}, test = null, before = null, on = null } = {}) {
      this.S = { frames: {}, next: 1, root: null, log: [], v: before ? { ...before.v } : {}, clock: before?.clock || 0, over: false, bad: [], given: {}, test, on: '' };
      let home = this.T.all.get(name)?.parent; while (home && !home.def && !['part', 'item', 'package', 'root'].includes(home.kind)) home = home.parent;
      this.S.on = on || (home && ['part', 'item'].includes(home.kind) ? home.q : '') || name;
      this.names = null;
      for (const k in given) this.S.given[this.ownName(k)] = given[k];
      this.S.root = this.open(name, null, null);
      this.settle(); this.watch();
      return this;
    }
    // ---- values
    scopeOf(q) { for (let s = q; s; s = s.includes('::') ? s.slice(0, s.lastIndexOf('::')) : '') if (this.T.all.has(s)) return this.T.all.get(s); return this.T.top; }
    ref(scope, path, env) { return this.own(this.lookup(scope, path, env)); }
    // A special robot that overrides one step inherits the others. Those say `Robot::charge` and mean its own charge: one name for both.
    own(hit) {
      if (!hit || !this.S.on) return hit;
      for (const { decl, kinds, twice } of this.heirs()) for (const k of kinds) if (hit.id.startsWith(`${k.q}::`)) {
        if (twice(k)) return { ...hit, mixed: true }; // it also contains a plain robot: whose charge is meant?
        return this.along({ decl, id: decl.q }, hit.id.slice(k.q.length + 2).split('::')) || hit;
      }
      return hit;
    }
    ownName(q) { const h = this.own({ id: q }); return h.mixed ? q : h.id; }
    // The thing the run is about and the open behaviors, each with what it inherits from.
    heirs() {
      const out = [], add = q => {
        const decl = this.T.all.get(q); if (!decl) return;
        const x = (this.kin ||= new Map()).get(q) || this.kin.set(q, (() => {
          const kinds = new Set(), todo = [decl];
          while (todo.length) { const d = todo.pop(); for (const s of [...d.types, ...d.supers]) { const x = find(this.T, d.parent, s)?.decl; if (x && x !== decl && !kinds.has(x)) { kinds.add(x); todo.push(x); } } }
          const homes = new Set([decl, ...kinds]), memo = new Map();
          const inside = k => this.T.list.some(d => d !== decl && !d.def && ['part', 'item'].includes(d.kind) && (() => { let o = d.parent; while (o && !homes.has(o)) o = o.parent; return o; })() && d.types.some(t => { const x = find(this.T, d.parent, t); return x && this.supers(x.decl).has(k); }));
          return { decl, kinds: [...kinds], twice: k => { if (!memo.has(k)) memo.set(k, inside(k)); return memo.get(k); } };
        })()).get(q);
        if (x.kinds.length) out.push(x);
      };
      Object.values(this.S.frames).forEach(f => { if (this.T.all.get(f.name)?.def) add(f.name); });
      add(this.S.on);
      return out;
    }
    lookup(scope, path, env) {
      if (env) {
        if (env.alias?.[path[0]]) { const a = env.alias[path[0]]; if (path.length === 1) return a; const r = this.along(a, path.slice(1)); return r; }
        if (env.self) { const m = member(this.T, env.self, path[0]); if (m) return this.along({ decl: m, id: `${env.self.q}::${path[0]}` }, path.slice(1)); }
      }
      const hit = find(this.T, scope, path.slice(0, 1));
      if (!hit || path.length === 1) return hit;
      // the subject of a use case or requirement stands for the thing itself
      const type = hit.decl.kind === 'subject' && hit.decl.types[0] && find(this.T, hit.decl.parent, hit.decl.types[0]);
      return this.along(type ? { decl: type.decl, id: type.decl.q } : hit, path.slice(1));
    }
    along(hit, rest) { for (const p of rest) { const m = member(this.T, hit.decl, p); if (!m) return null; hit = { decl: m, id: `${hit.id}::${p}` }; } return hit; }
    value(hit, depth = 0) {
      if (!hit || depth > 20 || (hit = this.own(hit)).mixed) return undefined;
      const { id, decl } = hit, v = this.S.v;
      if (id in v) return v[id] === null ? undefined : v[id];
      // A run on a definition changed this feature. With one part of that kind it is this part; with several nobody knows.
      if (Object.keys(v).length) for (const o of this.alias(id))
        if (o.id in v) return o.sure && v[o.id] !== null ? v[o.id] : undefined;
      const g = this.S.given;
      if (id in g) return g[id];
      for (const k in g) { const o = this.others(id).find(o => o.id === k); if (o) return o.sure ? g[k] : undefined; }
      if (decl.kind === 'enum' && decl.parent?.kind === 'enum') return { e: decl.q };
      let d = decl;
      for (let i = 0; i < 6 && d && !d.value; i++) d = d.redef ? this.above(d) : null;
      if (!d?.value) return undefined;
      const owner = id.slice(0, id.lastIndexOf('::'));
      return V.evaluate(d.value, p => {
        // a default such as `limit = capacity / 5` reads its neighbors on the same object
        const m = d.parent && member(this.T, this.T.all.get(owner) || d.parent, p[0]);
        const r = m && m !== d ? this.along({ decl: m, id: `${owner}::${p[0]}` }, p.slice(1)) : find(this.T, d.parent, p);
        return this.value(r, depth + 1);
      });
    }
    above(d) { const p = d.parent; for (const t of [...(p?.types || []), ...(p?.supers || [])]) { const x = find(this.T, p.parent, t), m = x && member(this.T, x.decl, d.name); if (m && m !== d) return m; } return null; }
    eval(src, scope, env) { return V.evaluate(src, p => this.value(this.ref(this.scopeOf(scope), p, env))); }
    set(scope, path, val) {
      const hit = this.ref(this.scopeOf(scope), root.Reader.segs(path));
      if (!hit) return false;
      this.S.v[hit.id] = val === undefined || hit.mixed ? null : val;
      return true;
    }
    clear(prefix) { prefix = this.ownName(prefix); for (const k in this.S.v) if (k.startsWith(prefix + '::')) delete this.S.v[k]; }
    carry(list, f, scope) {
      for (const s of list || []) {
        const at = s.scope || scope;
        if (s.op === 'set') { const v = this.eval(s.expr, at); this.set(at, s.to, v); this.note(f, `${s.to} := ${V.show(v)}`, 'set'); }
        else if (s.op === 'lose') { this.set(at, s.to, undefined); this.note(f, `${s.to} := ? (not computed)`, 'set'); }
        else if (s.op === 'send') this.note(f, `send ${s.what}${s.to ? ' to ' + s.to : ''}`, 'send');
        else if (s.op === 'run') this.note(f, `run ${s.what}`, 'send');
        else if (s.op === 'skip') this.note(f, `${s.what}: not carried out`, 'send');
        else if (s.op === 'if') {
          const c = this.eval(s.cond, at);
          if (c === undefined) { this.note(f, `if ${s.cond}: unknown, not carried out`, 'send'); const lose = l => l.forEach(x => { if (x.to && x.op !== 'send') this.set(x.scope || at, x.to, undefined); if (x.op === 'if') { lose(x.then); lose(x.else); } }); lose(s.then); lose(s.else); }
          else this.carry(c ? s.then : s.else, f, at);
        }
      }
    }
    // ---- frames
    open(name, parent, node) {
      const id = this.S.next++, b = this.B[name];
      this.clear(name);
      this.S.frames[id] = { id, name, parent, node, st: {}, tok: {}, cnt: {} };
      if (b.kind === 'state') this.enter(id, b.initial ?? b.nodes[0].id);
      else {
        const into = new Set(b.edges.map(e => e.t));
        let first = b.nodes.filter(n => !into.has(n.id) && n.kind !== 'end');
        if (!first.length) first = [b.nodes[0]];
        first.forEach(n => this.activate(id, n.id));
      }
      return id;
    }
    behavior(f) { return this.B[this.S.frames[f].name]; }
    node(f, n) { return this.behavior(f).nodes.find(x => x.id === n); }
    out(f, n) { return this.behavior(f).edges.map((e, i) => ({ ...e, i })).filter(e => e.s === n); }
    active(f) { const st = this.S.frames[f].st; return Object.keys(st).filter(k => st[k] === 'active').map(Number); }
    child(f, n) { return Object.values(this.S.frames).find(x => x.parent === f && x.node === n); }
    drop(f) { Object.values(this.S.frames).filter(x => x.parent === f).forEach(x => this.drop(x.id)); delete this.S.frames[f]; }
    note(f, text, kind = 'step') { this.S.log.push({ text, kind, clock: this.S.clock }); }

    enter(f, n) {
      const fr = this.S.frames[f], v = this.node(f, n);
      for (const k in fr.st) if (fr.st[k] === 'active') fr.st[k] = 'done';
      fr.st[n] = 'active'; fr.cnt[n] = (fr.cnt[n] || 0) + 1;
      this.note(f, v.name);
      this.carry(v.entry, f, v.scope); this.carry(v.do, f, v.scope);
    }
    activate(f, n, hops = 0) {
      const fr = this.S.frames[f], v = this.node(f, n);
      fr.st[n] = 'active'; fr.cnt[n] = (fr.cnt[n] || 0) + 1;
      if (v.scope) this.clear(v.scope);
      if (v.kind === 'action') return;
      if (hops > 200) { fr.st[n] = 'wait'; fr.stuck = 'Endless loop without any action in it.'; return; }
      if (v.kind === 'end') { fr.st[n] = 'done'; return; }
      if (!this.question(f, n)) this.fire(f, n, null, hops + 1);
    }
    // What has to be decided before this block is left. pick = what the values already decide.
    question(f, n) {
      const b = this.behavior(f), v = this.node(f, n), out = this.out(f, n);
      if (b.kind === 'state') {
        if (!out.length) return null;
        return { kind: 'transition', options: out.map(e => ({ i: e.i, label: [e.trigger, e.guard && `[${e.guard}]`].filter(Boolean).join(' ') || 'no trigger', val: e.guard ? this.eval(e.guard, e.scope) : true })) };
      }
      const guarded = out.filter(e => e.guard);
      if (!guarded.length) return null;
      const options = (v.kind === 'decision' ? out : guarded).map(e => ({ i: e.i, label: e.guard || 'otherwise', val: e.guard && e.guard !== 'else' ? this.eval(e.guard, b.name) : null }));
      if (v.kind !== 'decision') options.push({ i: -1, label: 'none of these', val: null });
      let pick;
      for (const o of options.filter(o => o.val !== null)) { if (o.val === true) { pick = o.i; break; } if (o.val === undefined) { pick = null; break; } }
      if (pick === undefined) pick = options.find(o => o.val === null)?.i ?? null;
      return { kind: 'guard', options, pick };
    }
    fire(f, n, choice, hops = 0) {
      const fr = this.S.frames[f], v = this.node(f, n), out = this.out(f, n);
      fr.st[n] = 'done';
      const go = v.kind === 'decision' && choice != null ? out.filter(e => e.i === choice) : out.filter(e => !e.guard || e.i === choice);
      for (const e of go) this.deliver(f, e, hops);
    }
    deliver(f, e, hops) {
      const fr = this.S.frames[f], inc = this.into(f, e.t), v = this.node(f, e.t);
      if (inc.length < 2 || v.kind === 'merge' || v.kind === 'end') return this.activate(f, e.t, hops);
      fr.tok[e.i] = (fr.tok[e.i] || 0) + 1;
      if (inc.every(x => fr.tok[x.i])) { inc.forEach(x => fr.tok[x.i]--); this.activate(f, e.t, hops); }
      else if (fr.st[e.t] !== 'active') fr.st[e.t] = 'wait';
    }
    into(f, n) { return this.behavior(f).edges.map((x, i) => ({ ...x, i })).filter(x => x.t === n); }
    // Can a token still come over edge e from a block that runs or waits?
    mayArrive(f, e) {
      const fr = this.S.frames[f], seen = new Set(), todo = [e.s];
      while (todo.length) {
        const x = todo.pop();
        if (seen.has(x) || x === e.t) continue;
        seen.add(x);
        if (fr.st[x] === 'active' || fr.st[x] === 'wait') return true;
        this.into(f, x).forEach(y => todo.push(y.s));
      }
      return false;
    }
    settle() {
      const S = this.S;
      for (let round = 0; round < 500; round++) {
        let changed = false;
        for (const fr of Object.values(S.frames)) {
          if (!S.frames[fr.id] || this.B[fr.name].kind === 'state') continue;
          for (const k of Object.keys(fr.st).filter(k => fr.st[k] === 'wait' && !fr.stuck)) {
            const inc = this.into(fr.id, +k);
            if (inc.some(x => !fr.tok[x.i] && this.mayArrive(fr.id, x))) continue;
            inc.forEach(x => { if (fr.tok[x.i]) fr.tok[x.i]--; });
            if (this.node(fr.id, +k).kind === 'join') { fr.stuck = 'This join waits for a branch that never comes.'; continue; }
            this.activate(fr.id, +k); changed = true;
          }
          if (Object.values(fr.st).some(x => x === 'active' || x === 'wait')) continue;
          if (fr.parent == null) { S.over = true; continue; }
          const { parent, node, name } = fr, v = this.node(parent, node);
          // results of a performed definition become features of the block that performed it
          if (v.scope && v.scope !== name) { const a = this.ownName(name), b = this.ownName(v.scope); for (const k in S.v) if (k.startsWith(a + '::')) S.v[b + k.slice(a.length)] = S.v[k]; }
          this.drop(fr.id); changed = true;
          if (this.behavior(parent).kind === 'state') continue;
          S.frames[parent].inner = { ...S.frames[parent].inner, [node]: true };
          this.carry(v.run, parent, v.scope);
          this.note(parent, v.name);
          if (!this.question(parent, node)) { delete S.frames[parent].inner[node]; this.fire(parent, node, null); }
        }
        if (!changed) return;
      }
    }
    // ---- buttons. Returns the frame to look at.
    step(f, n, choice = null) { const r = this.move(f, n, choice, { n: 0 }); this.watch(); return r; }
    move(f, n, choice, count) {
      const S = this.S, fr = S.frames[f], b = this.behavior(f), v = this.node(f, n);
      if (b.kind === 'state') {
        const kid = this.child(f, n); if (kid) this.drop(kid.id);
        const e = b.edges[choice];
        this.carry(v.exit, f, v.scope);
        if (e.after) S.clock += V.seconds(this.eval(e.after, e.scope)) || 0;
        this.note(f, '→ ' + ([e.trigger, e.guard && `[${e.guard}]`].filter(Boolean).join(' ') || 'no trigger'), 'way');
        this.carry(e.effect, f, e.scope);
        this.enter(f, e.t);
        if (!this.out(f, e.t).length && fr.parent == null) S.over = true;
        return f;
      }
      const inner = fr.inner?.[n];
      if (v.kind === 'action' && !inner && (v.into.length || this.child(f, n))) return this.runInside(f, n, count);
      const q = this.question(f, n);
      if (v.kind === 'action' && !inner) { this.carry(v.run, f, v.scope); this.note(f, v.name); }
      const late = this.question(f, n); // the block itself may just have decided its guard
      if (choice == null && late) { if (late.pick == null) { fr.inner = { ...fr.inner, [n]: true }; return f; } choice = late.pick; }
      if (choice != null) {
        const o = (late || q)?.options.find(o => o.i === choice);
        this.note(f, '→ ' + (o?.label || ''), 'way');
        this.learn(b.name, late || q, o);
      }
      if (fr.inner) delete fr.inner[n];
      this.fire(f, n, choice);
      this.settle();
      return S.frames[f] ? f : null;
    }
    // Answering `ready` or its else says something about ready.
    learn(scope, q, o) {
      if (!o) return;
      const asked = q.options.filter(x => x.val !== null);
      const one = o.val === undefined ? [o.label, true] : o.val === null && asked.length === 1 && asked[0].val === undefined ? [asked[0].label, false] : null;
      const m = one && /^(not\s+)?([\w'.:]+)$/.exec(one[0].trim());
      if (m) this.set(scope, m[2], m[1] ? !one[1] : one[1]);
    }
    runInside(f, n, count) {
      const k = this.child(f, n)?.id ?? this.enterInto(f, n, this.node(f, n).into[0]);
      while (this.S.frames[k]) {
        if (++count.n > MAX) { this.S.frames[k].stuck = `Stopped after ${MAX} steps. This looks like an endless loop.`; return k; }
        if (this.S.frames[k].stuck) return k;
        const a = this.active(k);
        if (this.behavior(k).kind === 'state') return k;
        const x = a.find(x => { const q = this.question(k, x), v = this.node(k, x); return !q || q.pick != null || (v.kind === 'action' && !this.S.frames[k].inner?.[x]); });
        if (x == null) return k;
        const at = this.move(k, x, null, count);
        if (at != null && at !== k && this.S.frames[at]) return at;
      }
      this.settle();
      return f;
    }
    enterInto(f, n, name) {
      const kid = this.child(f, n);
      if (kid && kid.name === name) return kid.id;
      if (kid) this.drop(kid.id);
      return this.open(name, f, n);
    }
    goInside(f, n, name) { const id = this.enterInto(f, n, name); this.settle(); this.watch(); return this.S.frames[id] ? id : f; }

    // ---- checks: asserted constraints and satisfied requirements
    checks() {
      if (this.checksCache) return this.checksCache;
      const list = [], T = this.T;
      for (const d of T.list) {
        const q = `${d.q}@${d.file}:${d.line}`;
        if (d.lead.includes('satisfy')) {
          const own = d.kind === 'requirement' && d.kids.size, r = own ? { decl: d } : find(T, d.parent, d.ref || d.name) || (d.types[0] && find(T, d.parent, d.types[0]));
          const target = r && r.decl === d && d.ref ? find(T, d.parent.parent, d.ref) : r;
          const by = d.by ? find(T, d.parent, d.by) : d.parent?.q ? { decl: d.parent, id: d.parent.q } : null;
          if (target && by) list.push({ q, name: target.decl.name || d.name, file: d.file, line: d.line, req: target.decl, by, not: d.lead.includes('not') });
        } else if (d.lead.includes('assert') && (d.kind === 'constraint' || d.ref)) {
          const c = d.expr ? d : (find(T, d.parent, d.ref || d.types[0] || '') || {}).decl;
          if (c?.expr) list.push({ q, name: d.name || c.name || c.expr, file: d.file, line: d.line, expr: c.expr, scope: d.expr ? d.q : c.q, home: d.parent.q, not: d.lead.includes('not') });
        }
      }
      return (this.checksCache = list);
    }
    testChecks() {
      return this.S.test.verify.map(v => { const req = this.T.list.find(d => d.q === v.req && d.line === v.line) || this.T.all.get(v.req), by = v.by && this.T.all.get(v.by); return { q: v.req, name: req.name, file: req.file, line: req.line, req, by: by && { decl: by, id: by.q } }; });
    }
    parts(req, seen = new Set()) { // constraints of a requirement, inherited ones included
      if (!req || seen.has(req)) return [];
      seen.add(req);
      const out = req.all.filter(d => d.kind === 'constraint' && d.expr && (d.lead.includes('require') || d.lead.includes('assume'))).map(d => ({ d, assume: d.lead.includes('assume') }));
      for (const t of [...req.types, ...req.supers, req.redef, req.ref].filter(Boolean)) { const x = find(this.T, req.parent, t); if (x && x.decl !== req) out.push(...this.parts(x.decl, seen)); }
      return out;
    }
    subject(req, seen = new Set()) {
      if (!req || seen.has(req)) return null;
      seen.add(req);
      const s = req.all.find(d => d.kind === 'subject');
      if (s) return s.name || 'subject';
      for (const t of [...req.types, ...req.supers]) { const x = find(this.T, req.parent, t), r = x && this.subject(x.decl, seen); if (r) return r; }
      return null;
    }
    verdicts() {
      const open = new Set(Object.values(this.S.frames).map(f => f.name)), known = q => { for (let s = q; s; s = s.includes('::') ? s.slice(0, s.lastIndexOf('::')) : '') if (this.B[s]) return s; return null; };
      const out = [], test = this.S.test;
      for (const c of test ? [...this.checks().filter(c => c.expr), ...this.testChecks()] : this.checks()) {
        let r, text;
        if (c.expr) {
          const b = known(c.home);
          if (b && !open.has(b)) continue; // an assertion inside a behavior counts while it runs
          r = this.eval(c.expr, c.scope); text = c.expr;
        } else {
          const ps = this.parts(c.req), alias = {}, s = this.subject(c.req);
          if (!ps.length) { continue; }
          if (s && c.by) alias[s] = c.by;
          const go = p => this.eval(p.d.expr, p.d.q, { self: c.req, alias });
          const pre = ps.filter(p => p.assume).map(go), post = ps.filter(p => !p.assume).map(go);
          r = pre.includes(false) ? true : pre.includes(undefined) ? undefined : post.includes(false) ? false : post.includes(undefined) || !post.length ? undefined : true;
          text = ps.filter(p => !p.assume).map(p => p.d.expr).join('  and  ');
        }
        if (c.not && r !== undefined) r = !r;
        out.push({ ...c, text: text.replace(/\s+/g, ' '), ok: r });
      }
      return out;
    }
    watch() { // records newly violated checks in S.bad and S.news
      const bad = this.verdicts().filter(v => v.ok === false).map(v => v.q), news = bad.filter(q => !this.S.bad.includes(q));
      this.S.bad = bad; this.S.news = news;
      news.forEach(q => this.note(null, `violated: ${(this.S.test ? this.testChecks() : []).concat(this.checks()).find(c => c.q === q).name}`, 'bad'));
    }
    // ---- features worth showing: whatever the open behaviors and the checks read or write
    features() {
      const out = new Map(), take = (scope, p, env) => { const h = this.ref(this.scopeOf(scope), p, env); if (h && ['attribute', '', 'ref'].includes(h.decl.kind) && !h.decl.def && !out.has(h.id)) out.set(h.id, h); };
      const st = (l, sc) => (l || []).forEach(s => { if (s.to && s.op !== 'send') take(s.scope || sc, root.Reader.segs(s.to)); if (s.expr) V.names(s.expr).forEach(p => take(s.scope || sc, p)); if (s.op === 'if') { V.names(s.cond).forEach(p => take(s.scope || sc, p)); st(s.then, sc); st(s.else, sc); } });
      const seen = new Set(), visit = (name, depth) => {
        const b = this.B[name]; if (!b || seen.has(name) || depth > 2) return; seen.add(name);
        b.nodes.forEach(n => { ['run', 'entry', 'do', 'exit'].forEach(k => st(n[k], n.scope)); if (depth < 2) n.into.forEach(i => visit(i, depth + 1)); });
        b.edges.forEach(e => { if (e.guard && e.guard !== 'else') V.names(e.guard).forEach(p => take(e.scope || name, p)); st(e.effect, e.scope); });
      };
      Object.values(this.S.frames).forEach(f => visit(f.name, 0));
      for (const c of this.verdicts()) {
        if (c.expr) V.names(c.expr).forEach(p => take(c.scope, p));
        else if (c.ok !== undefined) { const s = this.subject(c.req); this.parts(c.req).forEach(p => V.names(p.d.expr).forEach(x => take(p.d.q, x, { self: c.req, alias: s && c.by ? { [s]: c.by } : {} }))); }
      }
      // one robot in the model: its charge and the definition's charge are the same thing
      for (const h of [...out.values()]) if (this.others(h.id).some(o => o.sure && out.has(o.id))) out.delete(h.id);
      const list = [...out.values()].map(h => ({ id: h.id, value: this.value(h), type: h.decl.types[0] || '' })), short = id => id.split('::').pop();
      list.forEach(x => { x.name = list.filter(y => short(y.id) === short(x.id)).length > 1 ? x.id.split('::').slice(-2).join('.') : short(x.id); });
      return list;
    }
    setById(id, v) { this.S.v[id] = v === undefined ? null : v; this.note(null, `you set ${id.split('::').pop()} := ${V.show(v)}`, 'set'); this.watch(); }
  }
  root.Debugger = Debugger;
})(globalThis);
