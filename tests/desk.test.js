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

// RULE (Azeem, 2026-12-07): sale, discount, remaining, net are NOT rounded (2 decimals). Only SPO credit note and bonus claim are.
// Final PV-2026-007: sale 50,092.00, discount 5,915.76, remaining 44,176.24, bonus 660, Haris 10,000, net 33,516.24.
test('voucherCalc: PV-2026-007 with Sellvis at 10% (7 Dec rule: only SPO note and bonus are rounded)', () => {
  const c = C.voucherCalc({ sale: 50092, discPct: 0.12, sellvisSale: 4764, sellvisPct: 0.10, bonus: 660, payees: [{ note: 10000 }] });
  assert.strictEqual(c.dMain, 5439.36); assert.strictEqual(c.dSv, 476.4);
  assert.strictEqual(c.discount, 5915.76); assert.strictEqual(c.remA, 44176.24); assert.strictEqual(c.net, 33516.24);
});
test('voucherCalc: no Sellvis -> one rate on the whole sale', () => { const c = C.voucherCalc({ sale: 1000, discPct: 0.12 }); assert.strictEqual(c.discount, 120); assert.strictEqual(c.sv, 0); });

test('parseOrder: splits name and quantity', () => {
  const price = [{ name: 'INSTAFOL TAB', dp: 100, g: 'Excellent' }, { name: 'PRALAX SYP 120ML', dp: 90, g: 'Elegant' }];
  const o = C.parseOrder('Instafol tab 24\nPralax syp 120ml 31', price);
  assert.strictEqual(o.map(x => x.qty).join(), '24,31');
  assert.strictEqual(o.map(x => x.p && x.p.name).join(), 'INSTAFOL TAB,PRALAX SYP 120ML');
});

// Prices must agree between the shared data.js and the seed inside desk.html
test('data.js loads and lists months with price rows', () => {
  const w = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'database', 'data.js'), 'utf8'), { window: w });
  const months = Object.keys(w.AMSAL_DATA.months); assert.ok(months.includes('2026-12'));
  const m = w.AMSAL_DATA.months['2026-12'];
  for (const g of ['EL']) m[g].forEach(r => { assert.strictEqual(typeof r[0], 'string'); assert.ok(r[2] == null || typeof r[2] === 'number', r[0] + ' MRP'); assert.ok(r[3] == null || r[3] <= r[2] || r[2] == null, r[0] + ' DP above MRP'); });
});

// ---- database folder checks ----
const seed = (() => { const t = '<script id="seed" type="application/json">', i = html.indexOf(t) + t.length; return JSON.parse(html.slice(i, html.indexOf('</script>', i))); })();
const AD = (() => { const w = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'database', 'data.js'), 'utf8'), { window: w }); return w.AMSAL_DATA; })();
test('database/data.js carries an updated date', () => assert.match(AD.updated, /^\d{4}-\d{2}-\d{2}$/));
test('dbDiff: Desk built-in December lists match database/data.js (keep them in step before pushing)', () => assert.strictEqual(C.dbDiff(seed.price, seed.bonus, AD, '2026-12').length, 0));
test('dbDiff: a changed DP in Desk is reported', () => {
  const price = JSON.parse(JSON.stringify(seed.price)); price['2026-12'][0].dp += 5;
  const d = C.dbDiff(price, seed.bonus, AD, '2026-12'); assert.strictEqual(d.length, 1); assert.match(d[0].t, /DP/);
});
test('dbDiff: a missing product in Desk is reported', () => {
  const price = JSON.parse(JSON.stringify(seed.price)); price['2026-12'].shift();
  assert.ok(C.dbDiff(price, seed.bonus, AD, '2026-12').some(x => /products, database has/.test(x.t)));
});
test('dbDiff: a month the database lacks cannot be checked', () => assert.match(C.dbDiff(seed.price, seed.bonus, AD, '2027-01')[0].t, /no list for 2027-01/));
test('distCheck: known distributor passes, unknown is reported', () => {
  assert.strictEqual(C.distCheck(AD, 'Azeem Medicine Company').length, 0);
  assert.strictEqual(C.distCheck(AD, 'Nobody Traders').length, 1);
});

test('bankFor: net payable 50,000 or less -> company account; above -> Hafiz Ghulam Ahsan', () => {
  assert.strictEqual(C.bankFor(33516.24).title, 'BEON LIFE HEALTH CARE');
  assert.strictEqual(C.bankFor(50000).title, 'BEON LIFE HEALTH CARE');
  assert.strictEqual(C.bankFor(50000.01).title, 'Hafiz Ghulam Ahsan');
  assert.strictEqual(C.bankFor(125840).acc, '11670108534439');
});
test('company IBAN ends with the account number digits', () => assert.ok(C.BANKS.company.iban.endsWith(C.BANKS.company.acc.slice(4))));

// #4 Team tab: CV reading fills what it can; the user checks every field.
test('parseCv: name, phone, email, CNIC, address, education, experience', () => {
  const cv = ['CURRICULUM VITAE', 'MUHAMMAD ALI KHAN', 'Mobile: +92 300 1234567', 'Email: ali.khan@example.com', 'CNIC: 31201-1234567-1', 'Address: House 5, Street 2, Bahawalpur',
    'Education', 'B.Com, Islamia University Bahawalpur, 2018', 'Experience', 'SPO at ABC Pharma, 2019-2024', 'Skills', 'Excel'].join('\n');
  const r = C.parseCv(cv);
  assert.strictEqual(r.name, 'Muhammad Ali Khan'); assert.strictEqual(r.phone, '03001234567'); assert.strictEqual(r.email, 'ali.khan@example.com');
  assert.strictEqual(r.cnic, '31201-1234567-1'); assert.match(r.address, /Bahawalpur/); assert.match(r.education, /B\.Com/); assert.match(r.experience, /ABC Pharma/); assert.doesNotMatch(r.experience, /Excel/);
});
test('parseCv: empty or unreadable text gives an empty result, never throws', () => { assert.strictEqual(JSON.stringify(C.parseCv('')), '{}'); assert.strictEqual(JSON.stringify(C.parseCv(null)), '{}'); });
test('parseCv: 03xx phone without country code is kept as is', () => assert.strictEqual(C.parseCv('Ali Raza\n0345-7654321').phone, '03457654321'));
