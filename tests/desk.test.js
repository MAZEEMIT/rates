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

test('mergeSpo: picks the better number and keeps the SPO qty visible', () => {
  const mk = (name, sold, closing, sug) => ({ name, g: 'Elegant', sold, closing, bonus: 0, reg: sug, sug, qty: sug, flags: [] });
  const S = { lines: [mk('A', 60, 5, 70), mk('B', 20, 50, 20), mk('C', 40, 0, 40)], sellvis: [], info: { A: { sold: 60, closing: 5, bonus: 0 }, B: { sold: 20, closing: 50, bonus: 0 }, C: { sold: 40, closing: 0, bonus: 0 }, D: { sold: 0, closing: 30, bonus: 0 }, E: { sold: 0, closing: 0, bonus: 0 } } };
  const P = n => ({ name: n, dp: 10, g: 'Elegant' });
  const items = [{ p: P('A'), qty: '30', status: 'ok' }, { p: P('B'), qty: '24', status: 'ok' }, { p: P('C'), qty: '100', status: 'ok' }, { p: P('D'), qty: '12', status: 'ok' }, { p: P('E'), qty: '12', status: 'ok' }, { p: P('F'), qty: '5', status: 'ok' }, { raw: 'zzz', qty: '3', status: 'review' }];
  const M = C.mergeSpo(S, items), g = n => M.lines.find(l => l.name === n);
  assert.strictEqual(g('A').qty, 70); assert.strictEqual(g('A').spo, 30); // SPO too low -> SSR number
  assert.strictEqual(g('B').qty, 24); assert.strictEqual(g('B').src, 'spo'); // within range -> SPO number
  assert.strictEqual(g('C').qty, 40); // SPO too high -> SSR number
  assert.strictEqual(g('D').qty, 0); assert.strictEqual(g('D').spo, 12); // no sale, stock held -> hold
  assert.strictEqual(g('E').qty, 12); // no sale no stock -> keep SPO, flagged
  assert.strictEqual(g('F').qty, 5); assert.match(g('F').why, /not on this SSR/);
  assert.strictEqual(M.unmatched.length, 1);
});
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
});
test('no account number or IBAN in the public file', () => { ['company', 'personal'].forEach(k => { assert.strictEqual(C.BANKS[k].acc, ''); assert.strictEqual(C.BANKS[k].iban, ''); }); assert.ok(!/PK\d\d[A-Z]{4}\d{8,}/.test(html)); });
test('wrong group: counted in the price list group and called out in the message', () => {
  const price = [{ name: 'JAM E PODINA SYP', pack: '120 ml', dp: 76, g: 'Elegant' }], scheme = [{ name: 'JAM E PODINA SYP', pack: '120 ml', tp: 76, n: 12, m: 1, g: 'Elegant' }];
  const run = section => C.analyze({ layout: 'clicknet', check: [], info: [], rows: [{ code: '1', name: 'JAM E PODINA SYP', pack: '120 ml', tp: 76, section, opening: 0, purchase: 40, sales: 24, ret: 0, bonus: 2, bonusVal: 152, closing: 14, netVal: 1824 }] },
    { price, scheme, aliases: {}, overrides: {}, profile: {}, disc: { Elegant: 0.12, Excellent: 0.12, Sellvis: 0.10 } });
  const A = run('EXCELLENT GROUP');
  assert.strictEqual(A.byGroup.Elegant.units, 2); assert.strictEqual(A.byGroup.Excellent.units, 0);
  assert.match(C.draftMessage({ name: 'T' }, A, 'Dec'), /JAM E PODINA SYP: Listed under Excellent in the SSR, belongs to Elegant/);
});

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

// ---- #16 DC vs INV: real December documents (lines read by Desk's PDF reader). Each pair has exactly one real difference.
const dcinvRun = f => { const L = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8')); const dc = C.parseDC(L.dc), inv = C.parseInvoice(L.inv); return { dc, inv, r: C.dcInvCompare(dc, inv, { price: seed.price['2026-12'] }) }; };
test('dc vs inv: Eman DC/12-26/29 reads 15 rows, 1,944 units, one expiry difference (Devaas D YC)', () => {
  const { dc, inv, r } = dcinvRun('dcinv_eman_1226_29.json');
  assert.strictEqual(dc.rows.length, 15); assert.strictEqual(inv.rows.length, 15); assert.strictEqual(r.dcQty, 1944); assert.strictEqual(inv.meta.invNo, '2,209');
  assert.strictEqual(r.bad, 1); assert.strictEqual(r.warn, 0); assert.strictEqual(r.diffs.find(d => d.sev === 'bad').type, 'expiry'); assert.match(r.diffs.find(d => d.sev === 'bad').product, /Devaas/);
});
test('dc vs inv: Mrwa DC/12-26/32 reads 17 rows, 924 units, one expiry difference (Ligowel jar invoice Feb-26)', () => {
  const { dc, inv, r } = dcinvRun('dcinv_mrwa_1226_32.json');
  assert.strictEqual(dc.rows.length, 17); assert.strictEqual(inv.rows.length, 17); assert.strictEqual(r.dcQty, 924);
  assert.strictEqual(r.bad, 1); const d = r.diffs.find(x => x.sev === 'bad'); assert.strictEqual(d.type, 'expiry'); assert.deepStrictEqual([d.dc, d.inv], ['Feb-28', 'Feb-26']);
});
test('dc vs inv: a changed rate, a missing row and a quantity change are all caught', () => {
  const { dc, inv } = dcinvRun('dcinv_eman_1226_29.json'); inv.rows[0].rate += 5; inv.rows[1].qty += 1; inv.rows.splice(2, 1);
  const t = C.dcInvCompare(dc, inv, { price: seed.price['2026-12'] }).diffs.map(d => d.type);
  ['rate', 'qty', 'missing_on_inv'].forEach(k => assert.ok(t.includes(k), k));
});

test('splitOrderLines: a whole SPO order sent in one line becomes one item per line', () => {
  assert.strictEqual(C.splitOrderLines('Instacid syp mint 100, Finago syp 120ml 150 Macstin syp 60ml 30'), 'Instacid syp mint 100\nFinago syp 120ml 150\nMacstin syp 60ml 30');
  assert.strictEqual(C.splitOrderLines('Instacid 2 ctn Finago 1 ctn'), 'Instacid 2 ctn\nFinago 1 ctn');
  assert.strictEqual(C.splitOrderLines('Finago syp 120 ml 50'), 'Finago syp 120 ml 50');
});

test('suggestOrder and mergeSpo leave discontinued products out of the order', () => {
  const p = { name: 'Old Syp 120 ml', g: 'Elegant', dp: 75, disc: true };
  const S = C.suggestOrder({ rows: [{ prod: p, name: 'Old Syp', sold: 10, closing: 2, bonus: 0 }] });
  assert.equal(S.lines.length, 0);
  assert.equal(S.skipped[0].why, 'discontinued');
  const M = C.mergeSpo(S, [{ p, qty: '20' }]);
  assert.equal(M.lines.length, 0);
  assert.equal(M.unmatched.length, 1);
});
