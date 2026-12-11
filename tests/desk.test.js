// Run: node --test tests/   (Node 18+, no dependencies)
// Loads the Desk engine (the no-DOM block inside desk.html) so tests always see the shipped code.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'desk.html'), 'utf8');
const a = html.indexOf('(function (root) {'), b = html.indexOf('})(typeof window', a);
assert.ok(a > 0 && b > a, 'engine block not found in desk.html');
const sandbox = { module: { exports: {} } }; sandbox.globalThis = sandbox;
vm.runInNewContext(html.slice(a, html.indexOf('globalThis);', b) + 12), sandbox);
const C = sandbox.AMSAL;

test('suggestQty: closing covers sold -> order sold qty', () => assert.strictEqual(JSON.stringify(C.suggestQty(30, 40, 0)), JSON.stringify({ reg: 30, bonus: 0, qty: 30 })));
test('suggestQty: closing short -> sold +10% to next 10 (66.67 -> 70)', () => assert.strictEqual(C.suggestQty(60, 5, 0).reg, 70));
test('suggestQty: bonus is added on top of regular qty', () => assert.strictEqual(C.suggestQty(20, 50, 5).qty, 25));
test('suggestQty: nothing sold -> only bonus; negatives ignored', () => { assert.strictEqual(C.suggestQty(0, 10, 0).qty, 0); assert.strictEqual(C.suggestQty(-5, -5, 3).qty, 3); });

test('roundTo: SPO credit note rounds to nearest 100 (10,018.40 -> 10,000)', () => { assert.strictEqual(C.roundTo(10018.4, 100), 10000); assert.strictEqual(C.roundTo(2810, 100), 2800); });
test('r2 keeps 2 decimals', () => assert.strictEqual(C.r2(660.685), 660.69));
test('afterBonus: TP spread over bonus pack', () => assert.strictEqual(C.afterBonus(100, 10, 1), 91));
test('words: rupees in words', () => { assert.strictEqual(C.words(0), 'Rupees Zero Only'); assert.match(C.words(125840), /^Rupees One Lakh Twenty Five Thousand Eight Hundred Forty Only$/); });
test('monthName / pickMonth', () => { assert.strictEqual(C.monthName('2026-12'), 'DECEMBER-2026'); assert.strictEqual(C.pickMonth({ '2026-11': 1, '2026-12': 2 }, '2026-12'), '2026-12'); assert.strictEqual(C.pickMonth({ '2026-11': 1, '2026-12': 2 }, '2026-11'), '2026-11'); });

test('voucherCalc: PV-2026-007 Azeem Medicine (7 Dec figures)', () => {
  const c = C.voucherCalc({ sale: 50092, discPct: 0.12, bonus: 660, payees: [{ note: 10000 }] });
  assert.strictEqual(c.credit, 10000);
});
// RULE (Azeem, 2026-12-07): sale, discount, remaining, net are NOT rounded (2 decimals). Only SPO credit note and bonus claim are.
// Final PV-2026-007: sale 50,092.00, discount 5,915.76, remaining 44,176.24, bonus 660, Haris 10,000, net 33,516.24.
test('voucherCalc: discount is not rounded (7 Dec rule: only SPO note and bonus are rounded)', () => {
  const sale = 50092, d = 12 / 100 * 45328 + 0.10 * 4764; // 12% on Elegant+Excellent, 10% on Sellvis
  const c = C.voucherCalc({ sale, discPct: d / sale, bonus: 660, payees: [{ note: 10000 }] });
  assert.strictEqual(C.r2(c.discount), 5915.76);
  assert.strictEqual(C.r2(c.net), 33516.24);
  assert.strictEqual(c.remA, 44176.24);
});

test('parseOrder: splits name and quantity', () => {
  const price = [{ name: 'INSTAFOL TAB', dp: 100, g: 'Excellent' }, { name: 'PRALAX SYP 120ML', dp: 90, g: 'Elegant' }];
  const o = C.parseOrder('Instafol tab 24\nPralax syp 120ml 31', price);
  assert.strictEqual(o.map(x => x.qty).join(), '24,31');
  assert.strictEqual(o.map(x => x.p && x.p.name).join(), 'INSTAFOL TAB,PRALAX SYP 120ML');
});

// Prices must agree between the shared data.js and the seed inside desk.html
test('data.js loads and lists months with price rows', () => {
  const w = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'data.js'), 'utf8'), { window: w });
  const months = Object.keys(w.AMSAL_DATA.months); assert.ok(months.includes('2026-12'));
  const m = w.AMSAL_DATA.months['2026-12'];
  for (const g of ['EL']) m[g].forEach(r => { assert.strictEqual(typeof r[0], 'string'); assert.ok(r[2] == null || typeof r[2] === 'number', r[0] + ' MRP'); assert.ok(r[3] == null || r[3] <= r[2] || r[2] == null, r[0] + ' DP above MRP'); });
});
