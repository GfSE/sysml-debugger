// Small tests, one behavior each. node --test test/unit.test.js
const test = require('node:test'), eq = require('node:assert').deepStrictEqual, { read, folder, Debugger, ModelTests, Reader, Values } = require('../tools/node.js');
const calc = (s, vars = {}) => Values.show(Values.evaluate(s, p => vars[p.join('.')])), n = (x, u = '') => ({ n: x, u });
const model = body => read('t', { 't.sysml': `package P { private import ScalarValues::*; ${body} }` });
const val = (d, name) => Values.show(d.features().find(f => f.name === name)?.value);
const finish = (d, max = 100) => { while (!d.S.over && max--) { const a = d.active(d.S.root)[0]; if (a === undefined) break; d.step(d.S.root, a); } return d; };
const log = d => d.S.log.filter(x => x.kind === 'step').map(x => x.text);

test('arithmetic follows precedence', () => { eq(calc('2 + 3 * 4'), '14'); eq(calc('(2 + 3) * 4'), '20'); eq(calc('2 ** 3 - 1'), '7'); eq(calc('-2 + 5'), '3'); });
test('decimals do not drift', () => { eq(calc('0.1 + 0.2 == 0.3'), 'true'); });
test('units are converted before comparing', () => { eq(calc('1 [SI::h] == 60 [SI::min]'), 'true'); eq(calc('500 [mV] < 1 [V]'), 'true'); eq(calc('1 [km] + 500 [m]'), '1.5 km'); });
test('units that do not match stay unknown', () => { eq(calc('1 [V] + 1 [A]'), '?'); eq(calc('1 [V] > 1'), '?'); });
test('unknown is not guessed', () => { eq(calc('x > 3'), '?'); eq(calc('x > 3 and false'), 'false'); eq(calc('x > 3 or true'), 'true'); eq(calc('not x'), '?'); eq(calc('foo(3)'), '?'); eq(calc('1 / 0'), '?'); });
test('if, min, max, abs, implies', () => { eq(calc('if x > 3 ? 1 else 2', { x: n(5) }), '1'); eq(calc('min(4, 2)'), '2'); eq(calc('max(4, 2)'), '4'); eq(calc('abs(-3)'), '3'); eq(calc('false implies x'), 'true'); });

test('names resolve through definitions, redefinitions and imports', () => {
  const T = Reader.scan({ 'a.sysml': `package A { part def Base { attribute m = 1; } part def Car :> Base { part w : Wheel; } part def Wheel { attribute r = 2; } }
    package B { private import A::*; part car : Car { attribute :>> m = 5; } }` });
  const b = T.all.get('B'), at = p => Reader.find(T, b, p)?.decl;
  eq(at('car.m').value, '5'); eq(at('car.w.r').value, '2'); eq(at('Car.m').value, '1'); eq(Reader.find(T, b, 'car.nothing'), null);
});
test('comments and strings do not disturb the reader', () => {
  const T = Reader.scan({ 'a.sysml': `package A { // part def No { }\n /* part def Nope; */ part def Yes { doc /* Says "}" */ attribute t = "a { b"; } part 'my part' : Yes; }` });
  eq([...T.all.get('A').kids.keys()], ['Yes', 'my part']); eq(T.all.get('A::Yes').doc, 'Says "}"');
});
test('reading as actions keeps every line in place', () => {
  const s = 'use case def U {\n  subject s : X;\n  objective {\n  }\n}'; eq(Reader.asActions(s).split('\n').length, s.split('\n').length);
});

test('a use case runs, with source lines and docs', async () => {
  const m = await model('\n use case def U {\n first start;\n then action a { doc /* First. */ }\n then done; }'), b = m.behaviors['P::U'], a = b.nodes.find(x => x.name === 'a');
  eq([b.kind2, a.line, a.doc], ['use case', 4, 'First.']); eq(log(finish(new Debugger(m).start('P::U'))), ['a']);
});
test('a guard without a value is a question, and the answer is remembered', async () => {
  const m = await model('action def A { action c { out attribute ok : Boolean; } first start then c; first c then d; decide d; if c.ok then x; else y; action x; action y; }');
  for (const [answer, end, seen] of [[0, 'x', 'true'], [1, 'y', 'false']]) {
    const d = new Debugger(m).start('P::A'), r = d.S.root; d.step(r, d.active(r)[0]);
    const q = d.question(r, d.active(r)[0]); eq(q.pick, null);
    d.step(r, d.active(r)[0], q.options[answer].i); eq(d.node(r, d.active(r)[0]).name, end); eq(val(d, 'ok'), seen);
  }
});
test('a join waits for both branches', async () => {
  const d = new Debugger(await model('action def A { action a; action b; action c; first start then f; fork f; first f then a; first f then b; first a then j; first b then j; join j; first j then c; }')).start('P::A'), r = d.S.root;
  eq(d.active(r).length, 2); d.step(r, d.active(r)[0]); eq(d.active(r).length, 1); d.step(r, d.active(r)[0]); eq(d.node(r, d.active(r)[0]).name, 'c');
});
test('blocks without an order are all active', async () => { const d = new Debugger(await model('action def A { action a; action b; action c; }')).start('P::A'); eq(d.active(d.S.root).length, 3); });
test('going inside and coming back', async () => {
  const d = new Debugger(await model('action def Inner { action p; action q; first p then q; } action def A { action a : Inner; action b; first a then b; }')).start('P::A'), r = d.S.root, a = d.active(r)[0];
  const k = d.goInside(r, a, d.node(r, a).into[0]); eq(d.node(k, d.active(k)[0]).name, 'p');
  d.step(k, d.active(k)[0]); d.step(k, d.active(k)[0]); eq(d.S.frames[k], undefined); eq(d.node(r, d.active(r)[0]).name, 'b');
});
test('an endless loop inside a block is stopped', async () => {
  const d = new Debugger(await model('action def L { first start; then merge m; then action x; first x then m; } action def A { action a : L; }')).start('P::A'), k = d.step(d.S.root, d.active(d.S.root)[0]);
  eq(/endless/.test(d.S.frames[k].stuck), true);
});
test('a while loop is not faked: its result becomes unknown', async () => {
  const d = finish(new Debugger(await model('action def A { attribute x : Integer := 1; action a { while x < 5 { assign x := x + 1; } } action b { assign x := x + 1; } first start then a; first a then b; }')).start('P::A')); eq(val(d, 'x'), '?');
});
test('a state machine: exit, effect, entry, guards and time', async () => {
  const m = await model(`attribute def Go; state def M { attribute x : Integer := 5; entry; then i; state i { exit action { assign x := x + 100; } } state r { entry action { assign x := x - 2; } }
    transition a first i accept Go if x > 3 do action { assign x := x * 2; } then r; transition b first r accept after 2 [SI::min] then i; }`), d = new Debugger(m).start('P::M'), r = d.S.root;
  const go = () => d.step(r, d.active(r)[0], d.question(r, d.active(r)[0]).options[0].i);
  go(); eq(val(d, 'x'), '208'); go(); eq(d.S.clock, 120); d.setById('P::M::x', n(1)); eq(d.question(r, d.active(r)[0]).options[0].val, false);
});
test('the battery example breaks its requirement at 15 and holds it at 25', async () => {
  const m = await read('b', folder(__dirname + '/../examples/battery')), run = at => { const d = new Debugger(m).start('VacuumBattery::Robot::cleanRoom'); d.setById('VacuumBattery::Robot::returnAt', n(at)); return finish(d); };
  const a = run(15), b = run(25); eq([val(a, 'charge'), a.verdicts()[0].ok], ['7', false]); eq([val(b, 'charge'), b.verdicts()[0].ok], ['19', true]);
});
test('a requirement without a value is undecided', async () => {
  const m = await model('part def R { attribute c : Real; action a { action s; action t; first s then t; } } requirement def Q { subject r : R; require constraint { r.c > 1 } } part x : R; requirement q : Q; satisfy q by x;');
  eq(new Debugger(m).start('P::R::a').verdicts().map(v => v.ok), [undefined]);
});
test('two robots do not share one battery', async () => {
  const m = await model('part def R { attribute c : Real := 9; action a { action s { assign c := 1; } } } requirement def Q { subject r : R; require constraint { r.c > 5 } } part x : R; part y : R; requirement q : Q; satisfy q by x;');
  const d = finish(new Debugger(m).start('P::R::a')); eq(d.verdicts().map(v => v.ok), [undefined]);
});
test('a part with its own start value still follows the run', async () => {
  const m = await model('part def R { attribute c : Real := 9; action a { action s { assign c := 1; } } } requirement def Q { subject r : R; require constraint { r.c > 5 } } part x : R { attribute :>> c := 7; } requirement q : Q; satisfy q by x;');
  const d = new Debugger(m).start('P::R::a'); eq(d.verdicts()[0].ok, true); eq(finish(d).verdicts()[0].ok, false);
});
const lamp = extra => model(`part def Led { attribute on : Boolean := false; } part def Lamp { part led : Led; action a { action s { assign led.on := true; } } } requirement def Q { subject l : Lamp; require constraint { not l.led.on } } part x : Lamp; ${extra || ''} requirement q : Q; satisfy q by x;`);
test('a requirement follows a part inside a part', async () => {
  const d = new Debugger(await lamp()).start('P::Lamp::a'); eq(d.verdicts()[0].ok, true); eq(finish(d).verdicts()[0].ok, false); eq(d.features().length, 1);
});
test('two lamps with one led each are still two leds', async () => {
  eq(finish(new Debugger(await lamp('part y : Lamp;')).start('P::Lamp::a')).verdicts()[0].ok, undefined);
  const m = await model('part def Led { attribute on : Boolean := false; action a { action s { assign on := true; } } } part def Lamp { part led : Led; } requirement def Q { subject l : Lamp; require constraint { not l.led.on } } part x : Lamp; part y : Lamp; requirement q : Q; satisfy q by x;');
  eq(finish(new Debugger(m).start('P::Led::a')).verdicts()[0].ok, undefined);
});
test('multiplicity and specialization count as several parts', async () => {
  const body = 'part def R { attribute c : Real := 9; action a { action s { assign c := 1; } } } part def S :> R; requirement def Q { subject r : R; require constraint { r.c > 5 } } requirement q : Q; satisfy q by x; ';
  for (const parts of ['part x : R[2];', 'part x : S; part y : S;']) eq(finish(new Debugger(await model(body + parts)).start('P::R::a')).verdicts()[0].ok, undefined);
});
test('the lamp example: a low battery while the led is on breaks the requirement', async () => {
  const d = new Debugger(await read('l', folder(__dirname + '/../examples/lamp'))).start('Lamp::LampSystem::lampStates'), r = d.S.root, press = () => d.question(r, d.active(r)[0]).options.find(o => o.label.startsWith('ButtonPressed'));
  d.step(r, d.active(r)[0], press().i); eq(d.verdicts()[0].ok, true);
  d.setById('Lamp::LampSystem::battery::voltage', n(1.8)); eq(d.verdicts()[0].ok, false);
  d.step(r, d.active(r)[0], press().i); eq([d.verdicts()[0].ok, press().val], [true, false]);
});
// ---- tests written in the model
const R = `part def R { attribute c : Real default := 20; attribute cost : Real default := 5; part tank : Tank; action go { first start; then action a { assign c := c - cost; } then action b { assign c := c + 1; } then done; } action ask { action look { out attribute ok : Boolean; } first start then look; first look then d; decide d; if look.ok then good; else worse; action good; action worse { assign c := 0; } } }
  part def Tank { attribute level : Real default := 1; } requirement def Q { subject r : R; require constraint { r.c >= 10 } } requirement q : Q; requirement def Text { doc /* Shall be nice. */ subject r : R; } requirement text : Text; requirement def L { subject r : R; require constraint { r.tank.level > 2 } } requirement l : L;`;
const verdict = async (body, name) => { const m = await model(R + body); eq(m.problems, []); const all = ModelTests.of(m).all(), r = name ? all.find(x => x.name === name) : all[0]; return [r.verdict, r]; };
test('a verification passes with one start value and fails with another', async () => {
  const v = c => `verification t { subject r : R { attribute :>> cost := ${c}; } objective { verify q; } perform r.go; }`;
  eq((await verdict(v(5)))[0], 'passed'); const [x, r] = await verdict(v(11)); eq([x, r.requirement, /after a/.test(r.why)], ['failed', 'q', true]);
});
test('a violation in the middle counts, even if the end is fine again', async () => { eq((await verdict('verification t { subject r : R { attribute :>> cost := 10.5; } objective { verify q; } perform r.go; }'))[0], 'failed'); });
test('a violation inside a nested behavior counts', async () => {
  eq((await verdict('action def Outer { action i : Inner; } action def Inner { action x; action y; first x then y; } verification t { subject r : R { attribute :>> cost := 10.5; } objective { verify q; } perform r.go; perform r.go; }'))[0], 'failed');
});
test('never passed: an open question, a text requirement, no condition value, a state machine, an endless loop', async () => {
  const [a, ra] = await verdict('verification t { subject r : R; objective { verify q; } perform r.ask; }'); eq([a, /look.ok/.test(ra.why)], ['undecided', true]);
  const [b, rb] = await verdict('verification t { subject r : R; objective { verify text; } perform r.go; }'); eq([b, /only text/.test(rb.why)], ['undecided', true]);
  eq((await verdict('part def N { attribute z : Real; action n { action a; action b; first a then b; } } requirement def Z { subject n : N; require constraint { n.z > 1 } } requirement z : Z; verification t { subject n : N; objective { verify z; } perform n.n; }'))[0], 'undecided');
  eq((await verdict('part def S { attribute s : Real := 5; state m { entry; then i; state i; state j; transition i then j; } } requirement def W { subject w : S; require constraint { w.s > 1 } } requirement w : W; verification t { subject x : S; objective { verify w; } perform x.m; }'))[0], 'undecided');
  const [e, re] = await verdict('part def E { attribute e : Real := 5; action f { first start; then merge m; then action x; first x then m; } } requirement def W { subject w : E; require constraint { w.e > 1 } } requirement w : W; verification t { subject x : E; objective { verify w; } perform x.f; }'); eq([e, /endless/.test(re.why)], ['undecided', true]);
});
test('a test answers an open question', async () => {
  const v = ok => `verification t { subject r : R; objective { verify q; } perform r.ask { action :>> look { out attribute :>> ok := ${ok}; } } }`;
  eq((await verdict(v(true)))[0], 'passed'); eq((await verdict(v(false)))[0], 'failed');
});
test('a start value inside a part of the subject', async () => {
  const v = n => `verification t { subject r : R { part :>> tank { attribute :>> level := ${n}; } } objective { verify l; } perform r.go; }`; eq((await verdict(v(3)))[0], 'passed'); eq((await verdict(v(2)))[0], 'failed');
});
test('the second behavior of a test starts where the first one stopped', async () => {
  const v = k => `verification t { subject r : R { attribute :>> cost := 6; } objective { verify q; } ${'perform r.go; '.repeat(k)} }`, one = await verdict(v(1)); eq(one[0], 'passed');
  eq((await verdict('verification t { subject r : R { attribute :>> cost := 6; } objective { verify q; } perform r.go; perform action again ::> r.go; }'))[0], 'failed');
});
test('the subject can be a part of the model', async () => { eq((await verdict('part low : R { attribute :>> c := 12; } verification t { subject r = low; objective { verify q; } perform r.go; }'))[0], 'failed'); });
test('a test that changes the steps of the model is undecided, not passed', async () => {
  const run = b => verdict(`verification t { subject r : R; objective { verify q; } perform r.go { ${b} } }`);
  for (const b of ['action :>> a { assign r.c := r.c - 30; }', 'assign r.c := 0;', 'action extra { assign r.c := 0; }', 'action :>> a { if true { assign r.c := 0; } }']) {
    const [v, r] = await run(b); eq([b, v, /changes the steps/.test(r.why)], [b, 'undecided', true]);
  }
  eq((await verdict('verification t { subject r : R { action :>> go { action :>> a { assign c := 0; } } } objective { verify q; } perform r.ask { action :>> look { out attribute :>> ok := true; } } }'))[0], 'undecided');
});
test('a part that overrides a step is tested with its own step', async () => {
  const low = 'part low : R { action :>> go { action :>> b { assign c := c - 30; } } }', t = 'verification t { subject r = low; objective { verify q; } perform r.go; }';
  eq((await verdict(low + t))[0], 'failed'); eq((await verdict('part other : R;' + low + t))[0] === 'passed', false);
});
test('a specialized definition that overrides one step: inherited steps count too', async () => {
  const t = 'verification t { subject r : D; objective { verify q; } perform r.go; }';
  // b is overridden and says D::c, a is inherited and says R::c and R::cost: it means the robot under test
  const D = (a, b) => `part def D :> R { attribute :>> cost := ${a}; action :>> go { action :>> b { assign c := c - ${b}; } } }`;
  const [v, r] = await verdict(D(5, 1) + t); eq([v, r.values.c], ['passed', '15']);
  eq((await verdict(D(5, 7) + t))[0], 'failed'); eq((await verdict(D(11, 0) + t))[0], 'failed');
});
test('an inherited step uses the values of the special definition', async () => {
  const m = await model('action def A { attribute c : Real := 20; attribute k : Real := 5; first start; then action a { assign c := c - k; } then action b { assign c := c + 1; } then done; } action def S :> A { attribute :>> k := 7; action :>> a { assign c := c * 2; } }');
  eq(val(finish(new Debugger(m).start('P::S')), 'c'), '34'); eq(val(finish(new Debugger(m).start('P::A')), 'c'), '16'); // OpenSysML: the same
});
test('a statement next to inner steps is a step of its own', async () => {
  const m = await model('action def A { attribute x : Integer := 1; attribute y : Integer := 2; first start; then action a { assign x := 9; action p { assign y := 5; } } then done; }');
  const d = finish(new Debugger(m).start('P::A')); eq([val(d, 'x'), val(d, 'y')], ['9', '5']);
});
test('a special thing that contains a plain one: not guessed', async () => {
  const [v] = await verdict('part def D :> R { part buddy : R; action :>> go { action :>> b { assign c := c - 30; } } } verification t { subject r : D; objective { verify q; } perform r.go; }'); eq(v === 'passed', false);
});
test('a start value also reaches an inherited behavior of a special subject', async () => {
  const t = x => `part def D :> R { attribute :>> cost := 1; } part other : R; verification t { subject r : D { ${x} } objective { verify q; } perform r.go; }`;
  eq((await verdict(t('')))[1].values.c, '20'); 
});
test('a test that runs something else than its subject is undecided', async () => {
  eq((await verdict('part low : R { action :>> go { action :>> b { assign c := 0; } } } verification t { subject r : R; objective { verify q; } perform low.go; }'))[0], 'undecided');
});
test('one test does not leak into the next, and more parts in the model do not disturb', async () => {
  const s = 'part one : R; part two : R; verification t1 { subject r : R { attribute :>> cost := 11; } objective { verify q; } perform r.go; } verification t2 { subject r : R; objective { verify q; } perform r.go; }'; eq((await verdict(s, 't1'))[0], 'failed'); eq((await verdict(s, 't2'))[0], 'passed');
});
test('a use case test: verifications keep their subject when use cases are read as actions', async () => {
  const s = `use case def U {\n subject robot : R;\n first start;\n then action x { assign robot.c := robot.c - robot.cost; }\n then done; }\n verification t {\n subject r : R { attribute :>> cost := 11; }\n objective { verify q; }\n include use case run : U; }`;
  eq((await verdict(s))[0], 'failed'); eq((await verdict(s.replace('11', '5')))[0], 'passed');
});
test('the tests in the battery example', async () => { eq(ModelTests.of(await read('b', folder(__dirname + '/../examples/battery'))).all().map(r => [r.name, r.verdict]), [['earlyReturn', 'passed'], ['lateReturn', 'failed']]); });
test('what a test performs is not listed as a behavior', async () => { const m = await model(R + 'verification t { subject r : R; objective { verify q; } perform r.go; }'); eq(Object.values(m.behaviors).filter(b => b.top).map(b => b.name), ['P::R::go', 'P::R::ask']); });
test('Back restores everything', async () => {
  const m = await read('b', folder(__dirname + '/../examples/battery')), d = new Debugger(m).start('VacuumBattery::Robot::cleanRoom'), before = JSON.stringify(d.S);
  d.step(d.S.root, d.active(d.S.root)[0]); eq(val(d, 'charge'), '48'); d.S = JSON.parse(before); eq(val(d, 'charge'), '60');
});
test('a broken file gives parser messages, not a crash', async () => { const m = await read('t', { 't.sysml': 'package P { part def { ' }); eq(m.problems.length > 0, true); });
test.after(() => setTimeout(() => process.exit(process.exitCode || 0), 200));
