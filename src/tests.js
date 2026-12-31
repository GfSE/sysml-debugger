// Behavior tests written in the model as verifications:
//   verification earlyReturn {
//       subject robot : Robot { attribute :>> returnAt := 25; }   start values for this test
//       objective { verify reserve; }                              what has to hold, at every step
//       perform robot.cleanRoom;                                   what to run
//   }
// Constraints the model asserts count too, but only when they are violated.
// passed: every verified requirement held at every step. failed: one was violated.
// undecided: a value was missing, or the model asked a question the test does not answer. Never counted as passed.
(function (root) {
  'use strict';
  const { find, segs, isBehavior } = root.Reader, LIMIT = 5000;

  class ModelTests {
    constructor(model) { this.D = new root.Debugger(model); this.T = this.D.T; this.B = model.behaviors; this.D.start(Object.keys(this.B)[0] || ''); }
    static of(model) { return Object.keys(model.behaviors).length ? new ModelTests(model) : null; }

    list() {
      const out = [];
      for (const d of this.T.list) {
        if (d.kind !== 'verification') continue;
        const runs = this.own(d, k => (k.lead.includes('perform') || k.lead.includes('include')) && !k.lead.includes('entry'));
        const verify = this.own(d, k => k.kind === 'objective').flatMap(o => o.all.filter(k => k.lead.includes('verify')));
        if (runs.length && verify.length) out.push({ name: d.name || d.q, q: d.q, decl: d, runs, verify, doc: d.doc || '', file: d.file, line: d.line });
      }
      return out.filter(t => !(t.decl.def && out.some(o => o.decl !== t.decl && o.decl.types.some(x => find(this.T, o.decl.parent, x)?.decl === t.decl))));
    }
    // Members of a verification, those of its definition when it has none itself.
    own(d, want, depth = 0) {
      const mine = d.all.filter(want);
      if (mine.length || depth > 4) return mine;
      for (const t of [...d.types, ...d.supers]) { const x = find(this.T, d.parent, t); if (x && x.decl !== d) { const r = this.own(x.decl, want, depth + 1); if (r.length) return r; } }
      return [];
    }
    behaviorOf(d, depth = 0) {
      if (depth > 6) return null;
      if (this.B[d.q]) return d.q;
      for (const p of [d.ref, ...d.types].filter(Boolean)) {
        const x = find(this.T, d.parent, p);
        if (!x || x.decl === d || !isBehavior(x.decl)) continue;
        const r = this.behaviorOf(x.decl, depth + 1);
        if (r) return r;
      }
      return null;
    }
    // Values written inside `d`, stored under the name the run uses for the same feature.
    given(d, base, out, problems) {
      for (const k of d.all) {
        const name = k.name;
        if (!name || ['constraint', 'requirement'].includes(k.kind)) continue;
        if (k.value) {
          const v = root.Values.evaluate(k.value, p => this.D.value(this.D.ref(k.parent.parent || k.parent, p)));
          if (v === undefined) problems.push(`${name} = ${k.value}: not a value the test runner can compute`); else out[`${base}::${name}`] = v;
        }
        this.given(k, `${base}::${name}`, out, problems);
      }
    }
    // A test gives values. Steps written inside it would be ignored, and the result would be wrong.
    changes(d) { return d.does || d.all.some(k => (['action', 'state', 'transition', 'use case'].includes(k.kind) && !k.redef) || k.lead.some(l => ['perform', 'exhibit', 'include'].includes(l)) || this.changes(k)); }
    plan(t) {
      const given = {}, problems = [], subject = this.own(t.decl, k => k.kind === 'subject')[0];
      let by = null, thing = null, same = null;
      if (subject) {
        const type = subject.types[0] && find(this.T, subject.parent, subject.types[0]);
        same = !type && subject.value && find(this.T, subject.parent, segs(subject.value));
        thing = same ? same.decl.types[0] && find(this.T, same.decl.parent, same.decl.types[0]) : type;
        by = thing?.decl || null;
        if (this.changes(subject)) problems.push(`${subject.name} changes the steps of the model inside the test. Put them into the model.`);
        if (by) this.given(subject, by.q, given, problems);
        if (!by) problems.push(`The subject ${subject.name} has no definition the test runner can find.`);
      }
      const runs = t.runs.map(r => { const b = this.behaviorOf(r); if (b) this.given(r, b, given, problems); if (b && this.changes(r)) problems.push(`${r.ref || r.name} changes the steps of the model inside the test. Put them into the model.`); if (!b) problems.push(`${r.ref || r.name}: no behavior with steps found.`); return b; }).filter(Boolean);
      if (by) {
        if (same && same.decl.kind === 'part') by = same.decl;
        const kinds = this.D.supers(thing.decl);
        t.runs.forEach((r, i) => {
          let o = this.T.all.get(runs[i])?.parent; while (o && !o.def && !['package', 'root', 'part'].includes(o.kind)) o = o.parent;
          if (segs(r.ref || '')[0] !== subject.name && ['part', 'item'].includes(o?.kind) && o !== by && !kinds.has(o)) problems.push(`${r.ref || r.name} runs on ${o.name}, not on the subject ${subject.name}.`);
        });
      }
      const verify = t.verify.map(v => {
        const x = v.kind === 'requirement' && v.types.length ? { decl: v } : find(this.T, v.parent, v.ref || v.name);
        const r = x && x.decl === v && v.ref ? find(this.T, t.decl.parent, v.ref) : x;
        if (!r) { problems.push(`${v.ref || v.name}: requirement not found.`); return null; }
        if (!this.D.parts(r.decl).length) problems.push(`${r.decl.name}: the requirement has no condition to compute, only text.`);
        return { req: r.decl.q, line: r.decl.line, by: by?.q || null };
      }).filter(Boolean);
      return { given, runs, verify, problems, on: by?.q || null };
    }
    begin(t, plan, k = 0, before = null) { return this.D.start(plan.runs[k], { given: plan.given, before, on: plan.on, test: { name: t.q, verify: plan.verify } }); }

    run(t) {
      const p = this.plan(t), out = { name: t.name, q: t.q, doc: t.doc, file: t.file, line: t.line, verdict: 'undecided', why: '', steps: 0, values: {} };
      if (!p.runs.length || !p.verify.length || p.problems.length) return { ...out, why: p.problems.join(' ') || 'Nothing to run.' };
      let before = null, open = null, D;
      const look = at => {
        for (const v of D.verdicts()) {
          if (v.ok === false) return { ...out, verdict: 'failed', requirement: v.name, reqFile: v.file, reqLine: v.line, why: `${v.name} is violated ${at}: ${v.text}` };
          if (v.ok === undefined && !v.expr) open ||= `${v.name} cannot be decided ${at}: ${v.text}`;
        }
        return null;
      };
      const values = () => Object.fromEntries(D.features().filter(f => f.value !== undefined).map(f => [f.name, root.Values.show(f.value)]));
      for (let k = 0; k < p.runs.length; k++) {
        D = this.begin(t, p, k, before);
        const name = f => { const l = [...D.S.log].reverse().find(x => x.kind === 'step'); return l ? `after ${l.text}` : 'at the start'; };
        const root_ = D.S.root;
        if (D.behavior(root_).kind === 'state') return { ...out, why: 'State machines need signals. The test runner does not send any yet.' };
        let bad = look('at the start'), view = root_;
        while (!bad && !D.S.over) {
          if (++out.steps > LIMIT) return { ...out, why: `Stopped after ${LIMIT} steps. This looks like an endless loop.`, values: values() };
          if (!D.S.frames[view]) view = root_;
          const fr = D.S.frames[view];
          if (fr.stuck) return { ...out, why: fr.stuck, values: values() };
          if (D.behavior(view).kind === 'state') return { ...out, why: 'State machines need signals. The test runner does not send any yet.', values: values() };
          const act = D.active(view);
          // go inside, so that the requirement is checked after every inner step too
          const deep = act.find(n => D.node(view, n).into.length && !D.child(view, n) && !fr.inner?.[n]);
          const kid = act.map(n => D.child(view, n)).find(Boolean);
          if (kid) { view = kid.id; continue; }
          if (deep !== undefined) { view = D.goInside(view, deep, D.node(view, deep).into[0]); bad = look(name()); continue; }
          const n = act.find(n => { const q = D.question(view, n); return !q || q.pick != null || (D.node(view, n).kind === 'action' && !fr.inner?.[n]); });
          if (n === undefined) {
            const q = act.length && D.question(view, act[0]);
            return { ...out, why: q ? `The model leaves open: ${q.options.filter(o => o.val === undefined).map(o => o.label).join(', ')}. Give it a value in the test.` : 'The run got stuck.', values: values() };
          }
          const parent = fr.parent;
          D.step(view, n);
          if (!D.S.frames[view]) view = parent ?? root_;
          bad = look(name());
        }
        if (bad) return { ...bad, steps: out.steps, values: values() };
        before = D.S;
      }
      return open ? { ...out, why: open, values: values() } : { ...out, verdict: 'passed', values: values() };
    }
    all() { return this.list().map(t => this.run(t)); }
  }
  root.ModelTests = ModelTests;
})(globalThis);
