// Evaluates the everyday part of SysML v2 expressions. Whatever it does not know is undefined, never guessed.
// Values: true/false, numbers as {n,u}, strings, enumeration literals as {e}.
(function (root) {
  'use strict';
  const UNIT = { ms: ['s', .001], s: ['s', 1], min: ['s', 60], h: ['s', 3600], d: ['s', 86400], mm: ['m', .001], cm: ['m', .01], m: ['m', 1], km: ['m', 1000],
    g: ['kg', .001], kg: ['kg', 1], t: ['kg', 1000], mV: ['V', .001], V: ['V', 1], mA: ['A', .001], A: ['A', 1], W: ['W', 1], kW: ['W', 1000], J: ['J', 1], kJ: ['J', 1000], Wh: ['J', 3600], kWh: ['J', 3.6e6] };
  const num = n => ({ n, u: '' }), isN = v => v != null && typeof v === 'object' && 'n' in v;
  const lex = s => s.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[A-Za-z_]\w*|\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|\.\d+|===|!==|==|!=|<=|>=|\*\*|::|->|\S/g) || [];
  const cache = new Map();

  // Grammar, loosest first: if/implies, or/xor, and, ==, <, +, *, **, unary, unit.
  function parse(src) {
    if (cache.has(src)) return cache.get(src);
    const t = lex(src); let i = 0;
    const eat = x => t[i] === x && ++i, need = x => { if (!eat(x)) throw 0; };
    const left = (next, ops) => () => { let a = next(); while (ops.includes(t[i])) { const op = t[i++]; a = { op, a, b: next() }; } return a; };
    const prim = () => {
      const x = t[i++];
      if (x === undefined) throw 0;
      if (x === '(') { const e = cond(); need(')'); return e; }
      if (/^[\d.]/.test(x) && x !== '.') return { lit: num(+x) };
      if (x[0] === '"') return { lit: x.slice(1, -1) };
      if (x === 'true' || x === 'false') return { lit: x === 'true' };
      if (/^[A-Za-z_']/.test(x)) {
        const path = [x];
        while (t[i] === '.' || t[i] === '::') { i++; if (!/^[A-Za-z_']/.test(t[i] || '')) throw 0; path.push(t[i++]); }
        if (t[i] === '(') { i++; const args = []; if (t[i] !== ')') do args.push(cond()); while (eat(',')); need(')'); return { call: path[path.length - 1], args }; }
        if (t[i] === '->' || t[i] === '#') throw 0;
        return { name: path.map(p => p[0] === "'" ? p.slice(1, -1) : p) };
      }
      throw 0;
    };
    const unit = () => { let a = prim(); if (eat('[')) { let u = ''; while (t[i] && t[i] !== ']') u += t[i++]; need(']'); a = { unit: u.replace(/\w+::/g, '').replace(/'/g, ''), a }; } return a; };
    const pow = () => { const a = unit(); return t[i] === '**' || t[i] === '^' ? (i++, { op: '**', a, b: un() }) : a; };
    const un = () => t[i] === '-' ? (i++, { neg: un() }) : t[i] === '+' ? (i++, un()) : t[i] === 'not' ? (i++, { not: un() }) : pow();
    const mul = left(un, ['*', '/', '%']), sum = left(mul, ['+', '-']), rel = left(sum, ['<', '>', '<=', '>=']), eq = left(rel, ['==', '!=', '===', '!==']);
    const and = left(eq, ['and', '&']), or = left(and, ['or', '|', 'xor']), imp = left(or, ['implies']);
    const cond = () => { if (!eat('if')) return imp(); const c = imp(); need('?'); const a = cond(); need('else'); return { if: c, a, b: cond() }; };
    let r; try { r = cond(); if (i < t.length) r = null; } catch { r = null; }
    cache.set(src, r);
    return r;
  }
  const same = (a, b) => { // both numbers on one scale, or null
    if (!isN(a) || !isN(b)) return null;
    if (a.u === b.u) return [a.n, b.n, 1, a.u];
    const x = UNIT[a.u], y = UNIT[b.u];
    return x && y && x[0] === y[0] ? [a.n * x[1], b.n * y[1], x[1], a.u] : null;
  };
  const tidy = n => Number.isFinite(n) ? +n.toPrecision(12) : NaN;
  const result = (n, u) => Number.isFinite(n) ? { n: tidy(n), u } : undefined;

  function run(e, get) {
    if (!e) return undefined;
    if ('lit' in e) return e.lit;
    if (e.name) return get(e.name);
    if ('unit' in e) { const a = run(e.a, get); return isN(a) && !a.u ? { n: a.n, u: e.unit } : undefined; }
    if (e.neg) { const a = run(e.neg, get); return isN(a) ? { n: -a.n, u: a.u } : undefined; }
    if (e.not) { const a = run(e.not, get); return typeof a === 'boolean' ? !a : undefined; }
    if (e.if) { const c = run(e.if, get); return c === undefined ? undefined : run(c ? e.a : e.b, get); }
    if (e.call) {
      const a = e.args.map(x => run(x, get));
      if (a.some(x => !isN(x))) return undefined;
      if (e.call === 'abs' && a.length === 1) return { n: Math.abs(a[0].n), u: a[0].u };
      if ((e.call === 'min' || e.call === 'max') && a.length === 2) { const s = same(a[0], a[1]); return s ? (e.call === 'min') === (s[0] <= s[1]) ? a[0] : a[1] : undefined; }
      return undefined;
    }
    const a = run(e.a, get), b = run(e.b, get), B = x => typeof x === 'boolean';
    switch (e.op) {
      case 'and': case '&': return a === false || b === false ? false : B(a) && B(b) ? true : undefined;
      case 'or': case '|': return a === true || b === true ? true : B(a) && B(b) ? false : undefined;
      case 'xor': return B(a) && B(b) ? a !== b : undefined;
      case 'implies': return a === false || b === true ? true : B(a) && B(b) ? false : undefined;
    }
    if (a === undefined || b === undefined) return undefined;
    if (['==', '===', '!=', '!=='].includes(e.op)) {
      let r; if (isN(a) && isN(b)) { const s = same(a, b); if (!s) return undefined; r = tidy(s[0]) === tidy(s[1]); }
      else if (a?.e && b?.e) r = a.e === b.e; else if (typeof a === typeof b && typeof a !== 'object') r = a === b; else return undefined;
      return e.op[0] === '=' ? r : !r;
    }
    if (e.op === '+' && typeof a === 'string' && typeof b === 'string') return a + b;
    if (!isN(a) || !isN(b)) return undefined;
    if (e.op === '*') return !a.u || !b.u ? result(a.n * b.n, a.u || b.u) : undefined;
    if (e.op === '/') { if (!b.u) return result(a.n / b.n, a.u); const s = same(a, b); return s ? result(s[0] / s[1], '') : undefined; }
    if (e.op === '**') return !a.u && !b.u ? result(a.n ** b.n, '') : undefined;
    const s = same(a, b);
    if (!s) return undefined;
    const [x, y, f, u] = s;
    switch (e.op) {
      case '+': return result((x + y) / f, u); case '-': return result((x - y) / f, u); case '%': return result((x % y) / f, u);
      case '<': return tidy(x) < tidy(y); case '>': return tidy(x) > tidy(y); case '<=': return tidy(x) <= tidy(y); case '>=': return tidy(x) >= tidy(y);
    }
    return undefined;
  }
  function names(src) { const out = []; (function w(e) { if (!e || typeof e !== 'object') return; if (Array.isArray(e.name)) { out.push(e.name); return; } Object.values(e).forEach(v => Array.isArray(v) ? v.forEach(w) : w(v)); })(parse(src)); return out; }
  const show = v => v === undefined ? '?' : isN(v) ? `${+v.n.toPrecision(6)}${v.u ? ' ' + v.u : ''}` : v?.e ? v.e.split('::').pop() : String(v);
  const seconds = v => isN(v) && UNIT[v.u]?.[0] === 's' ? v.n * UNIT[v.u][1] : undefined;
  root.Values = { evaluate: (src, get) => run(parse(src), get), names, show, seconds, isNumber: isN };
})(globalThis);
