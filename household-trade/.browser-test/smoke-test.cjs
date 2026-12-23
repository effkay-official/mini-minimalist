// Headless smoke test: stubs just enough DOM to boot the app and exercise logic.
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const code = html.match(/<script>\r?\n([\s\S]*?)\r?\n<\/script>/)[1];

const listeners = {};
const seen = new WeakMap();
const RESERVED = new Set(['push','pop','shift','unshift','slice','splice','map','forEach','filter','join','concat',
  'then','call','apply','bind','hasOwnProperty','indexOf','reduce','find','findIndex','some','every','sort',
  'keys','entries','values','get','set','has','delete','toString','valueOf','length','includes','flat','from','of','reverse']);
function makeEl(tag = 'div') {
  const base = {
    tagName: (tag || 'div').toUpperCase(),
    _html: '', textContent: '', value: '', type: '', id: '', dataset: {},
    style: {}, children: [], attrs: {}, checked: false, disabled: false,
    classList: { add(){}, remove(){}, toggle(){}, contains(){ return false; } },
    addEventListener(t, f) { (this._l = this._l || {}), (this._l[t] = this._l[t] || []).push(f); },
    appendChild(c) { this.children.push(c); return c; },
    remove(){}, focus(){}, click(){ dispatchClick(this); },
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    getContext() { return new Proxy({}, { get: () => () => {} }); },
    closest() { return null; },
    set innerHTML(v) { this._html = v; }, get innerHTML() { return this._html; },
    setSelectionRange(){}, get selectionStart() { return 0; },
    clientWidth: 500,
    options: [],
    querySelector(sel) { return childFor(this, sel); },
    querySelectorAll() { return []; },
  };
  // Any named form field (f.name, f.discount, ...) resolves to a memoised stub.
  return new Proxy(base, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === 'string' && !k.startsWith('_') && !RESERVED.has(k) && /^[a-zA-Z]/.test(k)) {
        t[k] = childFor(t, k); return t[k];
      }
      return undefined;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}
function childFor(parent, sel) {
  if (!parent._kids) parent._kids = {};
  if (!(sel in parent._kids)) parent._kids[sel] = makeEl(sel);
  return parent._kids[sel];
}
function dispatchClick(el) {
  const e = { target: el, preventDefault() {}, stopPropagation() {} };
  (listeners.click || []).forEach(f => f(e));
}
const store = {};
global.localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; },
};
const doc = makeEl('body');
doc.documentElement = makeEl('html');
doc.addEventListener = (t, f) => { (listeners[t] = listeners[t] || []).push(f); };
doc.createElement = makeEl;
doc.body = makeEl('body');
doc.getElementById = id => {
  if (id === 'modal-root') return makeEl('div');
  if (id === 'toasts') return makeEl('div');
  if (id === 'nav' || id === 'view' || id === 'pgTitle' || id === 'pgSub' || id === 'brandName') return makeEl('div');
  return makeEl('div');
};
global.document = doc;
global.window = { devicePixelRatio: 1, scrollTo(){}, addEventListener(){}, open(){ return null; } };
global.getComputedStyle = () => ({ getPropertyValue: () => '#123456' });
global.Blob = function () {};
global.URL = { createObjectURL: () => 'blob:x', revokeObjectURL(){} };
global.navigator = { userAgent: 'node' };
global.promise_ = 0;

const ctx = {};
const vm = require('vm');
vm.createContext(ctx);
Object.assign(ctx, global);
ctx.document = doc; ctx.window = global.window; ctx.localStorage = global.localStorage;
ctx.console = console; ctx.setTimeout = setTimeout; ctx.clearTimeout = clearTimeout;
ctx.Promise = Promise; ctx.Math = Math; ctx.JSON = JSON; ctx.Intl = Intl;
ctx.navigator = global.navigator; ctx.Blob = global.Blob; ctx.URL = global.URL;
ctx.location = { hash: '' };
global.location = ctx.location;

let fails = 0;
function check(name, cond, extra) {
  if (cond) { console.log('  ok   ' + name); }
  else { console.log('  FAIL ' + name + (extra !== undefined ? ' -> ' + JSON.stringify(extra) : '')); fails++; }
}

vm.runInContext(code, ctx, { filename: 'hometrade.js' });

const D = ctx.D();
const money = ctx.money;
const qty = ctx.qty;

console.log('\n-- seed integrity --');
check('settings present', !!D.settings.businessName, D.settings.businessName);
check('40 products', D.products.length === 40, D.products.length);
check('10 parties', D.contacts.length === 10, D.contacts.length);
check('8 sales', D.sales.length === 8, D.sales.length);
check('3 purchases', D.purchases.length === 3, D.purchases.length);
check('3 payments', D.payments.length === 3, D.payments.length);
check('sale numbers unique', new Set(D.sales.map(s => s.no)).size === D.sales.length);

console.log('\n-- stock reconciliation --');
const badStock = D.products.filter(p => p.qty < 0);
check('no negative stock', badStock.length === 0, badStock.map(p => [p.sku, p.qty]));
check('stock value > 0', ctx.totalStockValue() > 0, ctx.totalStockValue());
check('retail > cost', ctx.totalRetailValue() > ctx.totalStockValue());
check('most products in stock', D.products.filter(p => p.qty > 0).length >= 30, D.products.filter(p => p.qty > 0).length);
const orphanLines = [];
D.purchases.forEach(p => p.items.forEach(i => { if (!ctx.productById(i.productId)) orphanLines.push(['purchase', p.no, i.sku]); }));
D.sales.forEach(s => s.items.forEach(i => { if (!ctx.productById(i.productId)) orphanLines.push(['sale', s.no, i.sku]); }));
check('every document line points at a real product', orphanLines.length === 0, orphanLines);
const unknownParties = [];
D.purchases.forEach(p => { if (!ctx.contactById(p.supplierId)) unknownParties.push(['purchase', p.no]); });
D.sales.forEach(s => { if (!ctx.contactById(s.customerId)) unknownParties.push(['sale', s.no]); });
check('every document points at a real party', unknownParties.length === 0, unknownParties);
const wrongRole = D.sales.filter(s => (ctx.contactById(s.customerId) || {}).type === 'supplier');
check('no invoice is raised against a supplier', wrongRole.length === 0, wrongRole.map(s => s.no));
const boughtFromCustomer = D.purchases.filter(p => (ctx.contactById(p.supplierId) || {}).type === 'customer');
check('no purchase is raised against a customer', boughtFromCustomer.length === 0, boughtFromCustomer.map(p => p.no));

console.log('\n-- money maths --');
const s0 = D.sales[0];
const t0 = ctx.docTotals(s0, 'sale');
const manual = s0.items.reduce((a, i) => a + i.qty * i.price, 0);
check('sale subtotal matches line items', Math.abs(t0.sub - Math.round(manual * 100) / 100) < 0.01, [t0.sub, manual]);
check('sale cost snapshot < price', ctx.docCogs(s0) < t0.sub, [ctx.docCogs(s0), t0.sub]);
check('gross profit positive', ctx.docProfit(s0) > 0, ctx.docProfit(s0));
const paid = D.sales.filter(s => ctx.deriveStatus(s) === 'paid');
const partial = D.sales.filter(s => ctx.deriveStatus(s) === 'partial');
check('paid sales detected', paid.length === 6, paid.length);
check('part-paid sales detected', partial.length === 2, partial.length);

console.log('\n-- ledgers --');
const cust3 = D.contacts.find(c => c.name === 'Mercy Apartments');
const bal = ctx.partyBalance(cust3.id);
const sale = D.sales.filter(s => s.customerId === cust3.id);
const expect = Math.round((sale.reduce((a, s) => a + s.total - s.paid, 0)) * 100) / 100;
check('customer balance = unpaid sales', Math.abs(bal - expect) < 0.01, [bal, expect]);
check('total receivable > 0', ctx.totalReceivable() > 0, ctx.totalReceivable());
check('total payable > 0', ctx.totalPayable() > 0, ctx.totalPayable());
const allCust = D.contacts.filter(c => c.type !== 'supplier');
check('no customer is over-credited', allCust.every(c => ctx.partyBalance(c.id) >= -0.005),
  allCust.map(c => [c.name, ctx.partyBalance(c.id)]));

// A payment that settles an invoice is already inside that invoice's own `paid`
// figure. Counting both would make a customer who paid in full look over-credited.
console.log('\n-- payments are not double counted --');
const docPay = D.payments.filter(p => p.docId);
check('seeded payments are linked to their document', docPay.length === 3, docPay.length);
check('every linked payment points at a real document',
  docPay.every(p => ctx.byId(D.sales, p.docId) || ctx.byId(D.purchases, p.docId)), docPay.map(p => p.docId));
check('standalonePayments skips linked payments',
  docPay.every(p => ctx.standalonePayments(p.partyId).indexOf(p) === -1));
const recomputed = c => D.sales.filter(s => s.customerId === c.id)
  .reduce((a, s) => a + s.total - s.paid, c.openingBalance)
  + D.purchases.filter(p => p.supplierId === c.id).reduce((a, p) => a + p.total - p.paid, 0)
  - ctx.standalonePayments(c.id).reduce((a, p) => a + p.amount, 0);
check('every party balance matches an independent recomputation',
  D.contacts.every(c => Math.abs(ctx.partyBalance(c.id) - Math.round(recomputed(c) * 100) / 100) < 0.01),
  D.contacts.map(c => [c.name, ctx.partyBalance(c.id), Math.round(recomputed(c) * 100) / 100]));
const settled = D.sales.filter(s => ctx.deriveStatus(s) === 'paid');
check('fully paid invoices carry no residual balance', settled.every(s => s.total - s.paid < 0.005),
  settled.map(s => s.total - s.paid));
check('a paid-in-full customer is not owed anything',
  D.contacts.filter(c => c.type !== 'supplier')
    .every(c => D.sales.filter(s => s.customerId === c.id).every(s => s.total - s.paid < 0.005) ||
      ctx.partyBalance(c.id) > 0));

console.log('\n-- payables use the same sign as balances --');
const sup = D.contacts.find(c => c.type === 'supplier' && ctx.partyBalance(c.id) > 0);
check('demo data has a supplier we owe', !!sup, sup && sup.name);
check('total payable = sum of positive supplier balances',
  Math.abs(ctx.totalPayable() - Math.round(D.contacts
    .filter(c => c.type !== 'customer')
    .reduce((a, c) => a + Math.max(0, ctx.partyBalance(c.id)), 0) * 100) / 100) < 0.01,
  [ctx.totalPayable()]);
check('total receivable ignores credit balances',
  Math.abs(ctx.totalReceivable() - Math.round(D.contacts
    .filter(c => c.type !== 'supplier')
    .reduce((a, c) => a + Math.max(0, ctx.partyBalance(c.id)), 0) * 100) / 100) < 0.01,
  [ctx.totalReceivable()]);
check('receivable and payable are never both invented from nothing',
  ctx.totalReceivable() > 0 && ctx.totalPayable() > 0);

console.log('\n-- stock adjustments are recorded --');
const target = D.products.find(p => p.name === 'Plastic Bucket 20L');
const adjBefore = (D.adjustments || []).length;
const qtyBeforeAdj = target.qty;
target.qty = ctx.r2(target.qty - 2);
ctx.recordAdjustment(target, -2, 'Damaged or broken', 'smoke test note');
check('adjustment appended to the ledger', (D.adjustments || []).length === adjBefore + 1);
const lastAdj = D.adjustments[D.adjustments.length - 1];
check('adjustment keeps reason, note and level', lastAdj.reason === 'Damaged or broken' &&
  lastAdj.note === 'smoke test note' && lastAdj.delta === -2 &&
  lastAdj.qtyAfter === qtyBeforeAdj - 2, lastAdj);
check('adjustment names the product', lastAdj.productName === target.name && lastAdj.productId === target.id);
const withAdj = ctx.viewInventory();
check('inventory page shows the adjustment history',
  withAdj.indexOf('smoke test note') >= 0 && withAdj.indexOf('Damaged or broken') >= 0);

console.log('\n-- reports --');
const r = ctx.reportStats(null, null);
check('all-time revenue > 0', r.revenue > 0, r.revenue);
check('profit = revenue - cogs', Math.abs(r.profit - Math.round((r.revenue - r.cogs) * 100) / 100) < 0.01, r);
check('report txns = sales count', r.txns === D.sales.length);
const narrow = ctx.reportStats('1900-01-01', '1900-01-02');
check('empty range yields zero', narrow.revenue === 0 && narrow.txns === 0, narrow);
// an empty start date means "no lower bound"; the All time preset relies on this
const openStart = ctx.reportStats('', null);
check('empty start date means all time', openStart.txns === D.sales.length, [openStart.txns, D.sales.length]);
const oldSale = { id:'probe_old', no:'SAL-0001', date:ctx.daysAgo(400), customerId:D.contacts[5].id,
  items:[{ productId:D.products[0].id, qty:1, price:100, cost:80 }], discount:0, tax:0, total:100, paid:100, method:'Cash' };
D.sales.push(oldSale);
const allTime = ctx.reportStats('', null);
const sixMonths = ctx.reportStats(ctx.firstOfMonthsBack(5), null);
check('All time reaches back past the 6 month default', allTime.revenue > sixMonths.revenue,
  [allTime.revenue, sixMonths.revenue]);
check('the 6 month default excludes it', sixMonths.sales.indexOf(oldSale) === -1 &&
  allTime.sales.indexOf(oldSale) >= 0);
D.sales.pop();
check('probe sale removed again', D.sales.indexOf(oldSale) === -1);

console.log('\n-- inventory helpers --');
const low = ctx.lowStockList();
check('low stock list non-empty', low.length > 0, low.length);
check('low list sorted ascending', low.every((p, i) => i === 0 || low[i-1].qty <= p.qty));
check('every product has price >= 0', D.products.every(p => p.price >= 0 && p.cost >= 0));
check('every product has a unit', D.products.every(p => !!p.unit));
check('every product has a category', D.products.every(p => !!p.category));
check('every product supplier resolves', D.products.every(p => !p.supplierId || ctx.contactById(p.supplierId)));

console.log('\n-- views render without throwing --');
['dashboard','inventory','purchases','sales','contacts','reports','settings'].forEach(v => {
  let ok = true, err = '';
  try { const out = ctx['view' + v.charAt(0).toUpperCase() + v.slice(1)](); if (typeof out !== 'string' || out.length < 200) { ok = false; err = 'short output'; } }
  catch (e) { ok = false; err = e.message; }
  check('view ' + v, ok, err);
});

console.log('\n-- modals open --');
[['productForm', [null]], ['contactForm', [null]], ['adjustForm', [D.products[0]]],
 ['stockTakeForm', []], ['openDocForm', ['sale']], ['openDocForm', ['purchase']],
 ['ledgerModal', [D.contacts[0].id]], ['paymentForm', [D.contacts[5].id]],
 ['docViewModal', ['sale', D.sales[0].id]], ['docViewModal', ['purchase', D.purchases[0].id]]
].forEach(([fn, args]) => {
  let ok = true, err = '';
  try { ctx[fn].apply(null, args); } catch (e) { ok = false; err = e.message; }
  check(fn + '(' + args.join(',') + ')', ok, err);
});

console.log('\n-- document lifecycle (save a sale) --');
const before = D.products.find(p => p.name === 'Plastic Bucket 20L').qty;
const bucket = D.products.find(p => p.name === 'Plastic Bucket 20L');
const cust = D.contacts.find(c => c.type === 'customer');
const balBefore = ctx.partyBalance(cust.id);
const testDoc = {
  id: 'test_sale', no: 'TEST-0001', date: ctx.iso(), customerId: cust.id,
  items: [{ productId: bucket.id, name: bucket.name, sku: bucket.sku, unit: bucket.unit, qty: 4, price: bucket.price, cost: bucket.cost }],
  discount: 0, tax: 0, total: 0, paid: 0, method: 'Cash', notes: '', createdAt: ctx.nowStamp()
};
const stockValueBefore = ctx.totalStockValue();
testDoc.total = ctx.docTotals(testDoc, 'sale').total;
D.sales.push(testDoc);
bucket.qty = Math.round((bucket.qty - 4) * 100) / 100;
check('stock reduced by sale qty', Math.abs(ctx.productById(bucket.id).qty - (before - 4)) < 0.001, ctx.productById(bucket.id).qty);
check('sale raised receivable', Math.abs(ctx.partyBalance(cust.id) - (balBefore + testDoc.total)) < 0.01);
check('stock value fell by cost of goods',
  Math.abs(stockValueBefore - (ctx.totalStockValue() + 4 * bucket.cost)) < 0.05,
  [stockValueBefore, ctx.totalStockValue(), 4 * bucket.cost]);
D.sales.pop();
bucket.qty = before;
check('rollback restores balance', Math.abs(ctx.partyBalance(cust.id) - balBefore) < 0.01);

console.log('\n-- persistence --');
check('data written to localStorage', typeof store['hometrade.data.v1'] === 'string' && store['hometrade.data.v1'].length > 1000);
ctx.Store.save();
const parsed = JSON.parse(store['hometrade.data.v1']);
check('round-trips through JSON', parsed.products.length === 40 && parsed.sales.length === 8);

console.log('\n-- exports --');
[['csvInventory'],['csvContacts'],['csvSales'],['csvPurchases'],['csvReportSummary'],['csvReportProducts']].forEach(([fn]) => {
  let ok = true, err = '';
  try { ctx[fn](); } catch (e) { ok = false; err = e.message; }
  check(fn, ok, err);
});
let ok = true, err = '';
try { ctx.reportPrintHtml(); ctx.exportAllCsv(); } catch (e) { ok = false; err = e.message; }
check('print html + export all', ok, err);

console.log('\n-- number formatting --');
check('money formats with currency', /^USD [\d,]+\.\d\d$/.test(money(1234.5)), money(1234.5));
check('qty trims trailing zeros', qty(5) === '5' && qty(2.5) === '2.5', [qty(5), qty(2.5)]);
check('r2 rounds to 2dp', ctx.r2(1.005) === 1.01 || ctx.r2(1.005) === 1, ctx.r2(1.005));

console.log('\n-- helpers --');
check('esc escapes html', ctx.esc('<b>&"') === '&lt;b&gt;&amp;&quot;', ctx.esc('<b>&"'));
check('clamp works', ctx.clamp(5,0,3) === 3 && ctx.clamp(-1,0,3) === 0);
check('iso produces yyyy-mm-dd', /^\d{4}-\d{2}-\d{2}$/.test(ctx.iso()), ctx.iso());
check('byId finds and misses safely', ctx.byId(D.products, D.products[0].id) === D.products[0] && ctx.byId(D.products, 'nope') === null);

console.log('\n' + (fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'));
process.exit(fails === 0 ? 0 : 1);
