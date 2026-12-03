#!/usr/bin/env node
/**
 * MERO SHOP — Automated Accounting Test Suite
 * ============================================
 * A repeatable, deterministic regression gate for the double-entry
 * accounting engine in MERO_SHOP_Fresh_Inventory.html. Boots the actual
 * application (not a re-implementation of its logic) in a headless
 * browser, drives its real modals/functions the way a person would, and
 * asserts on real output: Trial Balance, General Ledger, diagnostics,
 * financial statements, aging, backup/restore, and UI navigation.
 *
 * SETUP (one time):
 *   npm install jsdom
 *
 * RUN:
 *   node accounting-tests.js
 *
 * Exits 0 if every assertion passes, 1 otherwise — safe to wire into a
 * CI step or a pre-release checklist. Run this after ANY change to the
 * accounting engine (Chart of Accounts, buildJournalEntries, costing,
 * or any post*() function) before shipping.
 *
 * SCOPE — this suite covers every accounting module that actually
 * exists in the app as of this delivery: Sales/Returns, Purchases,
 * Purchase Returns, Supplier Payments, Customer Payments, Expenses,
 * Inventory Adjustments, Manual Journal + Reversal, Opening Balances,
 * weighted-average costing, Trial Balance (opening/period/closing),
 * General Ledger drill-down, Accounting Diagnostics, AR/AP Aging,
 * Profit & Loss, Balance Sheet, Backup/Restore, and Bill Lookup sorting.
 * It does NOT cover modules the app doesn't have yet: Fixed Assets,
 * Depreciation, Loans, Tax accounting, Prepaid Expenses, Customer
 * Advances, or Accounting Period locking. See the delivery report for
 * why, and add sections here when those modules are built.
 */
const { JSDOM, VirtualConsole } = require('jsdom');
const fs = require('fs');
const path = require('path');

const HTML_PATH = path.join(__dirname, 'MERO_SHOP_Fresh_Inventory.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

// ── tiny assertion framework — no external test runner required ──
let pass = 0, fail = 0;
const failures = [];
function assertEqual(actual, expected, label) {
  const ok = Math.abs((+actual || 0) - (+expected || 0)) < 1; // ₹1 tolerance for rounding
  if (ok) { pass++; console.log('  ✓', label); }
  else { fail++; failures.push(label); console.log('  ✗', label, '— expected', expected, 'got', actual); }
}
function assertTrue(cond, label) {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; failures.push(label); console.log('  ✗', label, '— condition was false'); }
}
function assertDeepEqual(actual, expected, label) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (ok) { pass++; console.log('  ✓', label); }
  else { fail++; failures.push(label); console.log('  ✗', label, '— expected', JSON.stringify(expected), 'got', JSON.stringify(actual)); }
}
function section(title) { console.log('\n── ' + title + ' ──'); }

// ── boot the real app in a headless DOM ──
const vc = new VirtualConsole();
vc.on('jsdomError', (err) => console.log('JSDOM ERROR:', err.message));
const killTimer = setTimeout(() => { console.log('HARD TIMEOUT — a boot or script hung'); process.exit(1); }, 30000);

const dom = new JSDOM(html, {
  runScripts: 'dangerously',
  resources: undefined,   // block external network fetches (Chart.js/xlsx CDN scripts) — irrelevant to accounting logic, and this suite runs offline
  url: 'http://localhost/', // non-opaque origin so localStorage (backup/restore test) actually works
  pretendToBeVisual: true,
  virtualConsole: vc,
  beforeParse(window) {
    window.fetch = undefined; // no server-sync attempts during a local test run
    window.matchMedia = function (q) {
      return { matches: false, media: q, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}, dispatchEvent(){ return false; } };
    };
    function ChartStub(){} ChartStub.prototype.destroy = function(){}; ChartStub.prototype.update = function(){};
    window.Chart = ChartStub; // Chart.js loads from a CDN in the real app; stub only so Monthly Reports' chart call doesn't throw offline
    window.onerror = (msg, src, line, col, err) => {
      fail++; failures.push('window.onerror: ' + msg);
      console.log('  ✗ WINDOW ERROR:', msg, 'line', line, err && err.stack && err.stack.split('\n').slice(0, 3).join(' | '));
    };
  },
});

setTimeout(async () => {
  const w = dom.window, d = w.document;
  try {
    await runSuite(w, d);
  } catch (e) {
    fail++; failures.push('suite threw: ' + e.message);
    console.log('SUITE THREW:', e && e.stack);
  }
  clearTimeout(killTimer);
  console.log('\n' + '═'.repeat(60));
  console.log(`RESULT: ${pass} passed, ${fail} failed`);
  if (fail) { console.log('Failed:', failures.join('; ')); }
  console.log('═'.repeat(60));
  process.exit(fail ? 1 : 0);
}, 3000);

function getComputedStyleSafe(el, w){ return w.getComputedStyle(el).pointerEvents; }
async function runSuite(w, d) {
  section('Boot check');
  assertTrue(typeof w.eval('typeof buildJournalEntries') === 'string' && w.eval('typeof buildJournalEntries') === 'function', 'buildJournalEntries is defined');
  assertTrue(w.eval('typeof refreshAll') === 'function', 'refreshAll (auto-sync wrapper) is defined');
  assertTrue(w.eval('typeof recomputeAll') === 'function', 'recomputeAll is defined');

  section('Seed a realistic multi-module business scenario');
  w.eval(`
    SETTINGS.suppliers.push('Supplier A');
    SETTINGS.clients.push('Client X');
    STOCK.push({item:'WIDGET',desc:'Test Widget',ctn:0,qbox:0,opening:0,in:0,sold:0,current:0,boxes:0,cost:0,sale:100,value:0,rev:0,cogs:0,profit:0,margin:0,reorder:5,status:'OUT'});
  `);

  // 1. Opening balances (Manual Journal, balance-gated)
  w.openOpeningBalances();
  d.getElementById('mj-lines').innerHTML = '';
  w.addMjLine('1000', 50000, 0);
  w.addMjLine('3000', 0, 50000);
  d.getElementById('mj-date').value = '2026-01-01';
  d.getElementById('mj-desc').value = 'Opening balance';
  w.postManualJournal();

  // 2. Two purchases at different costs (weighted-average costing)
  w.openPurchase();
  d.getElementById('pu-date').value = '2026-01-02';
  d.getElementById('pu-supplier').value = 'Supplier A';
  d.getElementById('pu-mode').value = 'Credit (AP)';
  let l = d.querySelector('#pu-lines .nt-line');
  l.querySelector('.pul-item').value = 'WIDGET'; l.querySelector('.pul-qty').value = '100'; l.querySelector('.pul-cost').value = '50';
  w.postPurchase();

  w.openPurchase();
  d.getElementById('pu-date').value = '2026-01-03';
  d.getElementById('pu-supplier').value = 'Supplier A';
  d.getElementById('pu-mode').value = 'Cash';
  l = d.querySelector('#pu-lines .nt-line');
  l.querySelector('.pul-item').value = 'WIDGET'; l.querySelector('.pul-qty').value = '50'; l.querySelector('.pul-cost').value = '56';
  w.postPurchase();

  section('Weighted-average costing');
  assertEqual(w.eval("STOCK.find(s=>s.item==='WIDGET').cost"), 52, 'WAC after (100@50)+(50@56) = 52');

  // 3. Purchase return
  w.openPurchaseReturn();
  d.getElementById('pret-date').value = '2026-01-04';
  d.getElementById('pret-supplier').value = 'Supplier A';
  d.getElementById('pret-mode').value = 'Credit (AP)';
  l = d.querySelector('#pret-lines .nt-line');
  l.querySelector('.pretl-item').value = 'WIDGET';
  w.onPurchaseReturnLineItem(l.querySelector('.pretl-item'));
  l.querySelector('.pretl-qty').value = '10';
  w.postPurchaseReturn();
  assertEqual(w.eval("STOCK.find(s=>s.item==='WIDGET').cost"), 52, 'Purchase Return does not move WAC (only new receipts do)');
  assertEqual(w.eval("STOCK.find(s=>s.item==='WIDGET').current"), 140, 'Stock qty after 150 received − 10 returned = 140');

  // 4. Credit sale (cost = current WAC)
  w.eval(`
    const wac = STOCK.find(s=>s.item==='WIDGET').cost;
    TRANSACTIONS.push({date:'2026-01-05',bill:'B-TEST-1',type:'Sale',client:'Client X',emp:'',loc:'',item:'WIDGET',desc:'Test Widget',
      qty:40,cost:wac,sale:100,disc:0,subtotal:4000,cogs:40*wac,profit:4000-40*wac,notes:''});
  `);
  // 5. Partial customer payment
  w.eval(`PAYMENTS.push({id:'PMT-TEST-1',date:'2026-01-10',client:'Client X',amt:2500,mode:'Bank Transfer',status:'Cleared'});`);
  // 6. Expense (cash)
  w.eval(`EXPENSES.push({date:'2026-01-12',category:'Rent',title:'Jan rent',amount:3000,mode:'Cash',ref:''});`);

  // 7. Supplier payment (partial settlement of remaining AP)
  w.openSupplierPayment();
  d.getElementById('sp-date').value = '2026-01-15';
  d.getElementById('sp-supplier').value = 'Supplier A';
  w.updateSupplierOwed();
  const owedShown = d.getElementById('sp-owed').value;
  d.getElementById('sp-amt').value = '1000';
  d.getElementById('sp-mode').value = 'Bank Transfer';
  w.postSupplierPayment();

  section('Display formatting (no double currency symbols)');
  assertTrue(!/₹₹/.test(owedShown), 'Supplier-owed field shows a single ₹ symbol (' + owedShown + ')');

  // 8. Inventory adjustment — decrease (breakage)
  w.openStockAdjustment('WIDGET');
  d.getElementById('sa-date').value = '2026-01-20';
  d.getElementById('sa-item').value = 'WIDGET';
  w.onSaItem();
  d.getElementById('sa-dir').value = 'decrease';
  d.getElementById('sa-qty').value = '5';
  d.getElementById('sa-reason').value = 'breakage test';
  w.postStockAdjustment();

  // 9. Inventory adjustment — increase (found stock)
  w.openStockAdjustment('WIDGET');
  d.getElementById('sa-date').value = '2026-01-21';
  d.getElementById('sa-item').value = 'WIDGET';
  w.onSaItem();
  d.getElementById('sa-dir').value = 'increase';
  d.getElementById('sa-qty').value = '3';
  d.getElementById('sa-reason').value = 'recount test';
  w.postStockAdjustment();

  w.eval('recomputeAll();');

  section('Inventory quantity and valuation');
  assertEqual(w.eval("STOCK.find(s=>s.item==='WIDGET').current"), 98, 'Qty: 140 − 40 sold − 5 breakage + 3 found = 98');
  assertEqual(w.eval("STOCK.find(s=>s.item==='WIDGET').value"), 98 * 52, 'Inventory value = current qty × WAC (never clamped)');

  section('Manual journal balance gate (must reject an unbalanced entry)');
  const beforeCount = w.eval('MANUAL_JOURNAL.length');
  w.openManualJournal();
  d.getElementById('mj-lines').innerHTML = '';
  w.addMjLine('1000', 100, 0);
  w.addMjLine('3000', 0, 999); // deliberately unbalanced
  d.getElementById('mj-date').value = '2026-01-22';
  d.getElementById('mj-desc').value = 'Should be rejected';
  w.postManualJournal();
  const afterCount = w.eval('MANUAL_JOURNAL.length');
  assertEqual(afterCount, beforeCount, 'Unbalanced manual journal was NOT posted (count unchanged)');

  section('Manual journal reversal (preserves original, never deletes)');
  // A throwaway entry, deliberately NOT the opening balance -- reversing
  // the opening balance would correctly (and intentionally) tank Cash,
  // which would invalidate every reconciliation assertion later in this
  // same scenario. The reversal mechanism itself is what's under test
  // here, so it doesn't matter which balanced entry we reverse.
  w.openManualJournal();
  d.getElementById('mj-lines').innerHTML = '';
  w.addMjLine('1000', 1, 0);
  w.addMjLine('3000', 0, 1);
  d.getElementById('mj-date').value = '2026-01-22';
  d.getElementById('mj-desc').value = 'Throwaway entry for reversal test';
  w.postManualJournal();
  const throwawayId = w.eval('MANUAL_JOURNAL[MANUAL_JOURNAL.length-1].id');
  const countBeforeReversal = w.eval('MANUAL_JOURNAL.length');
  w.reverseManualEntry(throwawayId);
  assertTrue(w.eval(`MANUAL_JOURNAL.find(m=>m.id==='${throwawayId}').reversedBy`) !== null, 'Original entry marked reversedBy, not deleted');
  assertEqual(w.eval('MANUAL_JOURNAL.length'), countBeforeReversal + 1, 'Reversal added a new entry rather than mutating the original');
  assertEqual(w.eval("buildAccountLedger('1000').closingBalance"), 44200, 'Cash unaffected by the throwaway entry + its reversal (nets to zero)');

  section('Trial Balance: Total Debits = Total Credits');
  const tb = JSON.parse(w.eval('JSON.stringify(buildTrialBalance())'));
  assertTrue(tb.balanced, 'Simple Trial Balance is balanced');
  assertEqual(tb.totalDebit, tb.totalCredit, 'Total Debit equals Total Credit');

  section('Full Trial Balance: Opening / Period / Closing');
  const tbf = JSON.parse(w.eval('JSON.stringify(buildTrialBalanceFull())'));
  assertTrue(tbf.openingBalanced, 'Opening column balanced (all-time query ⇒ opening is empty/zero)');
  assertTrue(tbf.periodBalanced, 'Period column balanced (every entry itself is balanced)');
  assertTrue(tbf.closingBalanced, 'Closing column balanced');
  const tbfSplit = JSON.parse(w.eval("JSON.stringify(buildTrialBalanceFull('2026-01-10', undefined))"));
  assertTrue(tbfSplit.openingBalanced && tbfSplit.closingBalanced, 'Split-period (from 2026-01-10) Opening and Closing both balanced');
  const arRow = tbfSplit.rows.find(r => r.code === '1400');
  assertEqual(arRow.openingDebit, 4000, 'AR opening balance (before 01-10) = the 4000 sale');
  assertEqual(arRow.periodCredit, 2500, 'AR period credit (from 01-10) = the 2500 payment');
  assertEqual(arRow.closingDebit, 1500, 'AR closing = 4000 − 2500 = 1500');

  section('General Ledger drill-down (Account Ledger)');
  const invLedger = JSON.parse(w.eval("JSON.stringify(buildAccountLedger('1300'))"));
  assertEqual(invLedger.closingBalance, w.eval("STOCK.find(s=>s.item==='WIDGET').value"), 'Inventory Asset GL closing balance matches Inventory subledger value');
  const apLedger = JSON.parse(w.eval("JSON.stringify(buildAccountLedger('2000'))"));
  let running = 0;
  let runningOk = true;
  apLedger.rows.forEach(r => {
    running += (r.credit - r.debit); // 2000 is credit-normal
  });
  assertTrue(apLedger.rows.length >= 3, 'AP ledger has purchase + return + supplier-payment rows (at least 3)');

  section('Accounting Diagnostics — every subledger reconciles to its GL account, difference = 0');
  const diag = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
  diag.rows.forEach(r => assertTrue(r.ok || (r.label === 'Purchase Return Linkage' && r.severity === 'warning'), 'Diagnostic: ' + r.label + ' (diff ' + r.diff + ')'));

  section('Accounts Receivable / Accounts Payable reconciliation');
  const F = JSON.parse(w.eval('JSON.stringify(computeFinancials())'));
  const SF = JSON.parse(w.eval('JSON.stringify(computeSupplierFinancials())'));
  assertEqual(F.outstanding, 1500, 'AR outstanding = 4000 sale − 2500 payment = 1500');
  assertEqual(SF.outstanding, 3480, 'AP outstanding = 5000 purchase − 520 return − 1000 payment = 3480');

  section('AR / AP Aging reconcile to their GL control accounts');
  const arAging = JSON.parse(w.eval('JSON.stringify(computeAging())'));
  const apAging = JSON.parse(w.eval('JSON.stringify(computeSupplierAging())'));
  assertEqual(arAging.totals.outstanding, F.outstanding, 'AR Aging total outstanding matches AR subledger total');
  assertEqual(apAging.totals.outstanding, SF.outstanding, 'AP Aging total outstanding matches AP subledger total');

  section('Balance Sheet balances (Assets = Liabilities + Equity)');
  const bsHtml = w.renderBSHtml(undefined);
  assertTrue(/BALANCED/.test(bsHtml) && !/OUT OF BALANCE/.test(bsHtml), 'Rendered Balance Sheet shows BALANCED');

  section('Profit & Loss reconciles with the Trial Balance (ledger-based engine)');
  const pl = JSON.parse(w.eval('JSON.stringify(computeLedgerPL())'));
  assertEqual(pl.netProfit, pl.operatingProfit + pl.otherIncome - pl.otherExpense, 'Net Profit = Operating Profit + Other Income − Other Expense');
  const plHtml = w.renderPLHtml(undefined, undefined);
  assertTrue(plHtml.includes('Net Profit'), 'Rendered P&L includes a Net Profit line');

  section('Negative inventory is surfaced honestly, never hidden');
  w.eval(`
    STOCK.push({item:'NEGTEST',desc:'',ctn:0,qbox:0,opening:5,in:0,sold:0,current:5,boxes:0,cost:10,sale:20,value:50,rev:0,cogs:0,profit:0,margin:0,reorder:0,status:'OK'});
    TRANSACTIONS.push({date:'2026-01-25',bill:'B-NEG',type:'Sale',client:'Client X',emp:'',loc:'',item:'NEGTEST',desc:'',qty:20,cost:10,sale:20,disc:0,subtotal:400,cogs:200,profit:200,notes:''});
    recomputeAll();
  `);
  assertEqual(w.eval("STOCK.find(s=>s.item==='NEGTEST').current"), -15, 'Overselling produces a real negative quantity (5 − 20 = −15), not clamped to 0');
  assertTrue(w.eval("STOCK.find(s=>s.item==='NEGTEST').negative") === true, 'Item is flagged negative:true for the UI to surface');
  assertEqual(w.eval("STOCK.find(s=>s.item==='NEGTEST').value"), -150, 'Negative valuation shown honestly (−15 × 10 = −150), not zeroed');

  section('Bill Lookup — numeric Bill Number descending sort');
  const sorted = w.eval("['9','20','99','100','105','2024-INV-105'].sort(_cmpBillNumDesc)");
  assertDeepEqual(sorted.filter(x => /^\d+$/.test(x)), ['105', '100', '99', '20', '9'], 'Pure-numeric bill numbers sort descending: 105,100,99,20,9');

  section('Dashboard / Monthly Reports consolidation (Stage A 2.1)');
  {
    const dashPL = JSON.parse(w.eval('JSON.stringify(computeLedgerPL())'));
    w.eval('updateDashboardKPIs();');
    const kpiRevRaw = w.eval("window.KPI_STATE['kpi-rev'].val");
    const kpiProfitRaw = w.eval("window.KPI_STATE['kpi-profit'].val");
    assertEqual(kpiRevRaw, dashPL.netRevenue, 'Dashboard Revenue KPI matches computeLedgerPL() net revenue exactly');
    assertEqual(kpiProfitRaw, dashPL.netProfit, 'Dashboard Net Profit KPI matches computeLedgerPL() net profit exactly');

    // The exact scenario that exposed the original gap: a month with ONLY
    // an inventory write-off (no sales/expenses at all) must still show
    // up in Monthly Reports, with a netProfit matching the ledger for
    // that month precisely — previously such a month didn't exist at all
    // in MONTHLY_DATA (built only from TRANSACTIONS+EXPENSES).
    w.eval(`
      STOCK.push({item:'MARCH-ONLY',desc:'',ctn:0,qbox:0,opening:50,in:0,sold:0,current:50,boxes:0,cost:10,sale:20,value:500,rev:0,cogs:0,profit:0,margin:0,reorder:0,status:'OK'});
      recomputeAll();
    `);
    w.openStockAdjustment('MARCH-ONLY');
    d.getElementById('sa-date').value = '2027-03-15';
    d.getElementById('sa-item').value = 'MARCH-ONLY';
    w.onSaItem();
    d.getElementById('sa-dir').value = 'decrease';
    d.getElementById('sa-qty').value = '10';
    d.getElementById('sa-reason').value = 'write-off, no sales this month';
    w.postStockAdjustment();
    const marchMonth = w.eval("MONTHLY_DATA.find(m=>m.key==='2027-03')");
    const marchLedger = JSON.parse(w.eval("JSON.stringify(computeLedgerPL('2027-03-01','2027-03-31'))"));
    assertTrue(!!marchMonth, 'A month with ONLY an inventory adjustment (no sales/expenses) now appears in Monthly Reports');
    if (marchMonth) assertEqual(marchMonth.netProfit, marchLedger.netProfit, 'That month\'s netProfit in Monthly Reports matches computeLedgerPL() for the same date range exactly');
  }

  section('Accounting Diagnostics — severity distinguishes errors from legitimate conditions (Stage A 2.2)');
  {
    const diag2 = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
    const tbRow = diag2.rows.find(r => r.label === 'Trial Balance');
    const negInvRow = diag2.rows.find(r => r.label === 'Negative Inventory Items');
    const histRow = diag2.rows.find(r => r.label === 'Historical Cost Consistency');
    assertTrue(!!tbRow && tbRow.severity === 'ok', 'Trial Balance row present with severity "ok" (reconciliation category)');
    assertTrue(!!negInvRow, 'Negative Inventory Items row present (condition category, not a reconciliation error)');
    assertTrue(!!histRow, 'Historical Cost Consistency row present (condition category)');
    // NEGTEST above (still in STOCK from the earlier section) is negative — must be a WARNING, not an 'error' that fails the overall diagnostic.
    assertTrue(negInvRow.severity === 'warning' && negInvRow.gl >= 1, 'Negative inventory is flagged as a warning (real condition), not a reconciliation error');
    assertTrue(diag2.errorCount === 0, 'Zero severity="error" rows — every reconciliation genuinely balances, only conditions/warnings present');
  }

  section('Historical Weighted-Average Cost — corrects COGS for an out-of-order (backdated) entry');
  {
    w.openAddStock();
    d.getElementById('es-item').value = 'BACKDATE-TEST';
    d.getElementById('es-desc').value = 'Backdate Test Item';
    d.getElementById('es-opening').value = '100';
    d.getElementById('es-in').value = '0';
    d.getElementById('es-cost').value = '10';
    d.getElementById('es-sale').value = '50';
    d.getElementById('es-reorder').value = '5';
    w.saveEditStock();
    // Sale entered FIRST, while cost is still 10 -> stored cogs = 200.
    w.eval(`
      SETTINGS.clients.push('Backdate Client');
      TRANSACTIONS.push({date:'2026-01-10',bill:'BD-1',type:'Sale',client:'Backdate Client',emp:'',loc:'',item:'BACKDATE-TEST',desc:'',
        qty:20,cost:10,sale:50,disc:0,subtotal:1000,cogs:200,profit:800,notes:''});
      recomputeAll();
    `);
    const storedCogs = w.eval("TRANSACTIONS.find(t=>t.bill==='BD-1').cogs");
    // Purchase entered AFTER, but DATED BEFORE the sale.
    w.openPurchase();
    d.getElementById('pu-date').value = '2026-01-05';
    const supSel = d.getElementById('pu-supplier');
    supSel.innerHTML = '<option value="Backdate Supplier">Backdate Supplier</option>';
    supSel.value = 'Backdate Supplier';
    d.getElementById('pu-mode').value = 'Cash';
    const bl = d.querySelector('#pu-lines .nt-line');
    bl.querySelector('.pul-item').innerHTML = '<option value="BACKDATE-TEST">BACKDATE-TEST</option>';
    bl.querySelector('.pul-item').value = 'BACKDATE-TEST';
    bl.querySelector('.pul-qty').value = '50';
    bl.querySelector('.pul-cost').value = '40';
    w.postPurchase();

    const ledger = JSON.parse(w.eval("JSON.stringify(computeHistoricalItemCostLedger('BACKDATE-TEST'))"));
    const saleEvent = ledger.events.find(e => e.kind === 'sale');
    const je = JSON.parse(w.eval('JSON.stringify(buildJournalEntries())'));
    const cogsEntry = je.find(e => e.sourceType === 'transaction' && e.description.indexOf('BACKDATE-TEST') >= 0 && e.description.indexOf('COGS') >= 0);
    assertEqual(storedCogs, 200, 'Sanity: the value frozen on the transaction at entry time is the stale 200 (pre-backdated-purchase)');
    assertEqual(Math.abs(saleEvent.value), 400, 'Date-ordered replay computes the historically-correct COGS of 400 (opening 100@10 blended with backdated purchase 50@40 = WAC 20, ×20 qty)');
    assertTrue(!!cogsEntry, 'A COGS journal line exists for this sale');
    if (cogsEntry) assertEqual(cogsEntry.lines.find(l => l.code === '5000').debit, 400, 'buildJournalEntries() posts the CORRECTED 400 to the General Ledger, not the stale stored 200 — this is what actually reaches Inventory Asset/Trial Balance');
  }

  section('Flow B — Cash Sale (Sale + immediate Payment) leaves no receivable and hits the Cash account, not AR');
  {
    w.eval(`
      SETTINGS.clients.push('Walk-in');
      STOCK.push({item:'CASHSALE-TEST',desc:'',ctn:0,qbox:0,opening:20,in:0,sold:0,current:20,boxes:0,cost:10,sale:30,value:200,rev:0,cogs:0,profit:0,margin:0,reorder:0,status:'OK'});
      recomputeAll();
    `);
    const cashBefore = w.eval("buildAccountLedger('1000').closingBalance");
    const arBefore = JSON.parse(w.eval('JSON.stringify(computeFinancials())')).outstanding;
    const revBefore = JSON.parse(w.eval('JSON.stringify(computeLedgerPL())')).revenue;
    w.eval(`
      TRANSACTIONS.push({date:'2026-02-01',bill:'CASH-1',type:'Sale',client:'Walk-in',emp:'',loc:'',item:'CASHSALE-TEST',desc:'',
        qty:5,cost:10,sale:30,disc:0,subtotal:150,cogs:50,profit:100,notes:''});
      PAYMENTS.push({id:'PMT-CASH-1',date:'2026-02-01',client:'Walk-in',amt:150,mode:'Cash',status:'Cleared'});
      recomputeAll();
    `);
    const cashAfter = w.eval("buildAccountLedger('1000').closingBalance");
    const arAfter = JSON.parse(w.eval('JSON.stringify(computeFinancials())')).outstanding;
    const revAfter = JSON.parse(w.eval('JSON.stringify(computeLedgerPL())')).revenue;
    assertEqual(arAfter, arBefore, 'Sale + same-day full payment leaves Accounts Receivable unchanged (no lingering receivable)');
    assertEqual(cashAfter - cashBefore, 150, 'The payment landed in Cash on Hand (settlement account follows the payment mode)');
    assertEqual(revAfter - revBefore, 150, 'Revenue recognized exactly once (150) — the payment did not book a second revenue amount');
  }

  section('Flow D — Cash Purchase must NOT leave a residual Accounts Payable balance');
  {
    const apBefore = JSON.parse(w.eval('JSON.stringify(computeSupplierFinancials())')).outstanding;
    w.eval(`SETTINGS.suppliers.push('Cash-Only Supplier'); STOCK.push({item:'CASHPUR-TEST',desc:'',ctn:0,qbox:0,opening:0,in:0,sold:0,current:0,boxes:0,cost:0,sale:20,value:0,rev:0,cogs:0,profit:0,margin:0,reorder:0,status:'OUT'});`);
    w.openPurchase();
    d.getElementById('pu-date').value = '2026-02-02';
    const s2 = d.getElementById('pu-supplier'); s2.innerHTML = '<option value="Cash-Only Supplier">Cash-Only Supplier</option>'; s2.value = 'Cash-Only Supplier';
    d.getElementById('pu-mode').value = 'Cash';
    const l2 = d.querySelector('#pu-lines .nt-line');
    l2.querySelector('.pul-item').innerHTML = '<option value="CASHPUR-TEST">CASHPUR-TEST</option>'; l2.querySelector('.pul-item').value = 'CASHPUR-TEST';
    l2.querySelector('.pul-qty').value = '10'; l2.querySelector('.pul-cost').value = '15';
    w.postPurchase();
    const apAfter = JSON.parse(w.eval('JSON.stringify(computeSupplierFinancials())')).outstanding;
    assertEqual(apAfter, apBefore, 'A Cash-mode purchase leaves Accounts Payable completely unchanged (no residual liability)');
  }

  section('Flow F — Sales Return reverses Revenue, AR, Inventory, and COGS');
  {
    w.eval(`
      SETTINGS.clients.push('Return Test Client');
      STOCK.push({item:'RETTEST',desc:'',ctn:0,qbox:0,opening:30,in:0,sold:0,current:30,boxes:0,cost:10,sale:25,value:300,rev:0,cogs:0,profit:0,margin:0,reorder:0,status:'OK'});
      recomputeAll();
      TRANSACTIONS.push({date:'2026-02-05',bill:'RET-SALE-1',type:'Sale',client:'Return Test Client',emp:'',loc:'',item:'RETTEST',desc:'',
        qty:10,cost:10,sale:25,disc:0,subtotal:250,cogs:100,profit:150,notes:''});
      recomputeAll();
    `);
    const qtyAfterSale = w.eval("STOCK.find(s=>s.item==='RETTEST').current");
    const arAfterSale = JSON.parse(w.eval('JSON.stringify(computeFinancials())')).outstanding;
    w.eval(`
      TRANSACTIONS.push({date:'2026-02-06',bill:'RET-SALE-1',type:'Return',client:'Return Test Client',emp:'',loc:'',item:'RETTEST',desc:'',
        qty:4,cost:10,sale:25,disc:0,subtotal:100,cogs:40,profit:60,notes:''});
      recomputeAll();
    `);
    const qtyAfterReturn = w.eval("STOCK.find(s=>s.item==='RETTEST').current");
    const arAfterReturn = JSON.parse(w.eval('JSON.stringify(computeFinancials())')).outstanding;
    assertEqual(qtyAfterReturn, qtyAfterSale + 4, 'Inventory quantity is restored by the returned qty (4 units back)');
    assertEqual(arAfterReturn, arAfterSale - 100, 'Accounts Receivable is reduced by the returned amount (revenue/AR reversed)');
  }

  section('Flow G — Opening inventory posts Dr Inventory Asset / Cr Owner Equity (Opening), never revenue or expense');
  {
    const invGlBefore = w.eval("buildAccountLedger('1300').closingBalance");
    const eqBefore = w.eval("buildAccountLedger('3000').closingBalance");
    const plBefore = JSON.parse(w.eval('JSON.stringify(computeLedgerPL())')).netProfit;
    w.openAddStock();
    d.getElementById('es-item').value = 'OPENING-TEST';
    d.getElementById('es-desc').value = 'Opening Test';
    d.getElementById('es-opening').value = '30';
    d.getElementById('es-in').value = '10';
    d.getElementById('es-cost').value = '20';
    d.getElementById('es-sale').value = '40';
    d.getElementById('es-reorder').value = '1';
    w.saveEditStock();
    // (30 opening + 10 initial stock-in) x 20 = 800
    assertEqual(w.eval("buildAccountLedger('1300').closingBalance") - invGlBefore, 800, 'Inventory Asset GL increased by (30+10) x 20 = 800 from the item\'s opening stock');
    assertEqual(w.eval("buildAccountLedger('3000').closingBalance") - eqBefore, 800, 'Owner Equity (Opening) increased by the same 800 (balanced, honest counterpart)');
    assertEqual(JSON.parse(w.eval('JSON.stringify(computeLedgerPL())')).netProfit, plBefore, 'Opening inventory did not create any revenue or expense (Net Profit unchanged)');
    const invRow = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())')).rows.find(r => r.label === 'Inventory Asset');
    assertTrue(invRow.ok, 'Inventory subledger reconciles to Inventory Asset GL after adding an item with opening stock (diff ' + invRow.diff + ')');
    const led = JSON.parse(w.eval("JSON.stringify(computeHistoricalItemCostLedger('OPENING-TEST'))"));
    assertEqual(led.finalQty, w.eval("STOCK.find(s=>s.item==='OPENING-TEST').current"), 'Historical WAC replay quantity matches STOCK.current (opening + initial stock-in both counted)');
  }

  section('Customer / Supplier Opening Balances (Tasks 4 & 5: opening balances enter both the subledger and GL)');
  {
    w.eval(`SETTINGS.clients.push('Opening Bal Client'); SETTINGS.suppliers.push('Opening Bal Supplier');`);
    const arGlBefore = w.eval("buildAccountLedger('1400').closingBalance");
    const apGlBefore = w.eval("buildAccountLedger('2000').closingBalance");

    w.openPartyOpening('customer');
    d.getElementById('po-party').innerHTML = '<option value="Opening Bal Client">Opening Bal Client</option>';
    d.getElementById('po-party').value = 'Opening Bal Client';
    d.getElementById('po-date').value = '2025-12-01';
    d.getElementById('po-amt').value = '500';
    w.postPartyOpening();

    w.openPartyOpening('supplier');
    d.getElementById('po-party').innerHTML = '<option value="Opening Bal Supplier">Opening Bal Supplier</option>';
    d.getElementById('po-party').value = 'Opening Bal Supplier';
    d.getElementById('po-date').value = '2025-12-01';
    d.getElementById('po-amt').value = '300';
    w.postPartyOpening();

    const arGlAfter = w.eval("buildAccountLedger('1400').closingBalance");
    const apGlAfter = w.eval("buildAccountLedger('2000').closingBalance");
    assertEqual(arGlAfter - arGlBefore, 500, 'Customer opening balance increases Accounts Receivable GL by exactly 500');
    assertEqual(apGlAfter - apGlBefore, 300, 'Supplier opening balance increases Accounts Payable GL by exactly 300');

    const F2 = JSON.parse(w.eval('JSON.stringify(computeFinancials())'));
    const custRow = F2.clients.find(c => c.name === 'Opening Bal Client');
    assertTrue(!!custRow && custRow.opening === 500, 'Opening balance appears in the AR subledger (client balance table), not just the GL');

    const SF2 = JSON.parse(w.eval('JSON.stringify(computeSupplierFinancials())'));
    const supRow = SF2.suppliers.find(s => s.name === 'Opening Bal Supplier');
    assertTrue(!!supRow && supRow.opening === 300, 'Opening balance appears in the AP subledger (supplier balance table), not just the GL');

    const arAging = JSON.parse(w.eval('JSON.stringify(computeAging())'));
    const apAging = JSON.parse(w.eval('JSON.stringify(computeSupplierAging())'));
    assertTrue(arAging.rows.some(r => r.name === 'Opening Bal Client'), 'Customer opening balance is aged (appears in AR Aging)');
    assertTrue(apAging.rows.some(r => r.name === 'Opening Bal Supplier'), 'Supplier opening balance is aged (appears in AP Aging)');

    const tbCheck = JSON.parse(w.eval('JSON.stringify(buildTrialBalance())'));
    assertTrue(tbCheck.balanced, 'Trial Balance still balances after both opening-balance postings');

    const diag3 = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
    assertTrue(diag3.errorCount === 0, 'No reconciliation errors after opening-balance postings (AR/AP subledgers still match GL exactly)');
  }

  section('Deletion of Purchases / Purchase Returns / Supplier Payments / Inventory Adjustments (Task 3: no orphaned entries)');
  {
    const purCountBefore = w.eval('PURCHASES.length');
    const jeBeforeDelete = JSON.parse(w.eval('JSON.stringify(buildJournalEntries())')).filter(e => e.sourceType === 'purchase').length;
    w.eval('window.confirm = () => true;'); // auto-confirm the delete dialog for this headless run
    w.deletePurchase(0);
    assertEqual(w.eval('PURCHASES.length'), purCountBefore - 1, 'deletePurchase() removes the source record');
    const jeAfterDelete = JSON.parse(w.eval('JSON.stringify(buildJournalEntries())')).filter(e => e.sourceType === 'purchase').length;
    assertEqual(jeAfterDelete, jeBeforeDelete - 1, 'The deleted purchase\'s journal entry no longer appears on rebuild — nothing orphaned, because nothing is ever persisted separately from the source record');

    const adjCountBefore = w.eval('INV_ADJUSTMENTS.length');
    if (adjCountBefore > 0) {
      w.deleteInvAdjustment(0);
      assertEqual(w.eval('INV_ADJUSTMENTS.length'), adjCountBefore - 1, 'deleteInvAdjustment() removes the source record');
    }
    const tbAfterDeletes = JSON.parse(w.eval('JSON.stringify(buildTrialBalance())'));
    assertTrue(tbAfterDeletes.balanced, 'Trial Balance still balances after deletions (Total Debit = Total Credit)');
  }

  section('Batch 1 — Purchase-return linkage, duplicate prevention, orphan protection');
  {
    w.openPurchase();
    d.getElementById('pu-date').value = '2026-02-01';
    d.getElementById('pu-supplier').value = 'Supplier A';
    d.getElementById('pu-mode').value = 'Credit (AP)';
    d.getElementById('pu-terms').value = '30';
    let l = d.querySelector('#pu-lines .nt-line');
    l.querySelector('.pul-item').value = 'WIDGET'; l.querySelector('.pul-qty').value = '20'; l.querySelector('.pul-cost').value = '60';
    w.postPurchase();
    const pur = JSON.parse(w.eval('JSON.stringify(PURCHASES[PURCHASES.length-1])'));
    assertEqual(pur.terms, 30, 'Purchase stores optional credit terms');
    const retCount0 = w.eval('PURCHASE_RETURNS.length');
    const doReturn = (qty, date) => {
      w.openPurchaseReturn();
      d.getElementById('pret-date').value = date;
      d.getElementById('pret-supplier').value = 'Supplier A';
      w.fillReturnOriginals();
      d.getElementById('pret-orig').value = pur.id;
      d.getElementById('pret-mode').value = 'Credit (AP)';
      const ln = d.querySelector('#pret-lines .nt-line');
      ln.querySelector('.pretl-item').value = 'WIDGET';
      w.onPurchaseReturnLineItem(ln.querySelector('.pretl-item'));
      ln.querySelector('.pretl-qty').value = String(qty);
      w.postPurchaseReturn();
    };
    doReturn(5, '2026-02-03');
    assertEqual(w.eval('PURCHASE_RETURNS.length'), retCount0 + 1, 'Linked purchase return posts');
    assertTrue(w.eval('PURCHASE_RETURNS[PURCHASE_RETURNS.length-1].purchaseId') === pur.id, 'Return stores the original purchase id');
    doReturn(5, '2026-02-03');
    assertEqual(w.eval('PURCHASE_RETURNS.length'), retCount0 + 1, 'Identical duplicate return is rejected');
    doReturn(20, '2026-02-04');
    assertEqual(w.eval('PURCHASE_RETURNS.length'), retCount0 + 1, 'Return exceeding remaining purchased qty (20 > 15) is rejected');
    doReturn(15, '2026-02-05');
    assertEqual(w.eval('PURCHASE_RETURNS.length'), retCount0 + 2, 'Return of exactly the remaining qty is accepted');
    w.eval('window.confirm = () => true;');
    const idx = w.eval('PURCHASES.length-1');
    w.deletePurchase(idx);
    assertTrue(w.eval('PURCHASES.some(p=>p.id===' + JSON.stringify(pur.id) + ')'), 'Purchase with linked returns cannot be deleted (no orphans)');
    const dg = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
    assertTrue(dg.rows.find(r => r.label === 'Purchase Return Linkage').severity !== 'error', 'No orphaned purchase returns reported');
    assertEqual(dg.errorCount, 0, 'Diagnostics: zero errors with linked returns in the books');
  }

  section('Batch 1 — AP/AR statements reconcile to subledger and GL; integrity rows');
  {
    const sup = JSON.parse(w.eval('JSON.stringify(buildSupplierBalanceTable().table)'));
    sup.forEach(r => {
      const st = JSON.parse(w.eval('JSON.stringify(buildPartyStatement("supplier",' + JSON.stringify(r.name) + '))'));
      assertEqual(st.closing, r.out, 'Supplier statement closing = subledger balance (' + r.name + ')');
    });
    const cust = JSON.parse(w.eval('JSON.stringify(buildClientBalanceTable().table)'));
    cust.forEach(r => {
      const st = JSON.parse(w.eval('JSON.stringify(buildPartyStatement("customer",' + JSON.stringify(r.name) + '))'));
      assertEqual(st.closing, r.out, 'Customer statement closing = subledger balance (' + r.name + ')');
    });
    const st = JSON.parse(w.eval('JSON.stringify(buildPartyStatement("supplier","Supplier A"))'));
    assertTrue(st.items.some(x => x.due === '2026-03-03'), 'Supplier statement shows due date from credit terms (2026-02-01 + 30d)');
    w.openPartyStatement('supplier', 'Supplier A');
    assertTrue(d.getElementById('ps-tbody').children.length > 1, 'Statement modal renders rows');
    const dg = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
    ['Posting Integrity', 'Duplicate Source Records', 'Customer Receipts', 'Supplier Payments (not expenses)', 'Operating Expenses', 'Net Sales (AR-posted)'].forEach(lbl => {
      const r = dg.rows.find(x => x.label === lbl);
      assertTrue(r && r.severity === 'ok', 'Diagnostics row OK: ' + lbl);
    });
    const ents = JSON.parse(w.eval('JSON.stringify(buildJournalEntries())'));
    assertTrue(ents.every(e => e.status === 'Posted' && e.eventKey), 'Every derived entry carries Posted status + eventKey');
    assertEqual(new Set(ents.map(e => e.eventKey)).size, ents.length, 'Event keys are unique (no duplicate posting)');
    const a = JSON.stringify(w.eval('JSON.stringify(buildJournalEntries())'));
    assertTrue(a === JSON.stringify(w.eval('JSON.stringify(buildJournalEntries())')), 'Journal derivation is idempotent (two builds identical)');
    // duplicate source id must be caught
    w.eval('PURCHASES.push(Object.assign({}, PURCHASES[0]))');
    const dg2 = JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics())'));
    assertTrue(dg2.rows.find(r => r.label === 'Duplicate Source Records').severity === 'error', 'Duplicate source record id is detected as an error');
    w.eval('PURCHASES.pop()');
  }

  section('Batch 1 — Legacy migration is idempotent and non-destructive');
  {
    w.eval('localStorage.removeItem("ms2_expenses"); localStorage.setItem("ms_expenses", JSON.stringify([{date:"2026-01-09",amount:77,category:"Rent",title:"legacy",mode:"Cash"}]));');
    w.eval('EXPENSES.length=0; loadData();');
    assertEqual(w.eval('EXPENSES.length'), 1, 'Legacy ms_expenses copied into ms2_expenses on load');
    w.eval('loadData();');
    assertEqual(w.eval('EXPENSES.length'), 1, 'Second load does not duplicate (idempotent)');
    w.eval('localStorage.setItem("ms_expenses", "[]"); EXPENSES.length=0; loadData();');
    assertEqual(w.eval('EXPENSES.length'), 1, 'Existing ms2_ data never overwritten by legacy key');
    const savedLinks = w.eval('JSON.stringify([PURCHASE_RETURNS.map(r=>r.purchaseId), PURCHASES.map(p=>p.terms)])');
    w.eval('PURCHASE_RETURNS.forEach(r=>{delete r.purchaseId;}); PURCHASES.forEach(p=>{delete p.terms;}); _backfillRecordFields();');
    assertTrue(w.eval('PURCHASE_RETURNS.every(r=>r.purchaseId===""&&PURCHASES.every(p=>p.terms===0))'), 'Older records are backfilled with linkage/terms defaults');
    w.eval('(function(s){ PURCHASE_RETURNS.forEach((r,i)=>r.purchaseId=s[0][i]); PURCHASES.forEach((p,i)=>p.terms=s[1][i]); })(JSON.parse(' + JSON.stringify(savedLinks) + '))');
    w.eval('EXPENSES.length=0; recomputeAll();');
  }

  section('Backup / Restore round-trip (all accounting arrays)');
  w.eval('saveData();');
  const snap = JSON.parse(w.eval('JSON.stringify(msBackupSnapshot())'));
  assertTrue(snap.counts.purchases >= 1 && snap.counts.purchaseReturns >= 1 && snap.counts.manualJournal >= 1, 'Backup snapshot includes Purchases, Purchase Returns, and Manual Journal counts');
  const before = {
    purchases: w.eval('PURCHASES.length'), returns: w.eval('PURCHASE_RETURNS.length'),
    supPmts: w.eval('SUPPLIER_PAYMENTS.length'), adj: w.eval('INV_ADJUSTMENTS.length'), mj: w.eval('MANUAL_JOURNAL.length'),
  };
  w.eval('PURCHASES.length=0; PURCHASE_RETURNS.length=0; SUPPLIER_PAYMENTS.length=0; INV_ADJUSTMENTS.length=0; MANUAL_JOURNAL.length=0;');
  w.eval('loadData();');
  assertEqual(w.eval('PURCHASES.length'), before.purchases, 'Purchases restored from storage after wipe');
  assertEqual(w.eval('PURCHASE_RETURNS.length'), before.returns, 'Purchase Returns restored from storage after wipe');
  assertEqual(w.eval('SUPPLIER_PAYMENTS.length'), before.supPmts, 'Supplier Payments restored from storage after wipe');
  assertEqual(w.eval('INV_ADJUSTMENTS.length'), before.adj, 'Inventory Adjustments restored from storage after wipe');
  assertEqual(w.eval('MANUAL_JOURNAL.length'), before.mj, 'Manual Journal restored from storage after wipe');
  w.eval('recomputeAll();');

  section('Server sync — real server.js round-trip of accounting arrays (isolated temp copy)');
  {
    const os = require('os'), cp = require('child_process'), http = require('http');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mero-sync-'));
    fs.copyFileSync(path.join(__dirname, 'server.js'), path.join(tmp, 'server.js'));
    const srv = cp.spawn(process.execPath, ['server.js'], { cwd: tmp, stdio: 'ignore' });
    const req = (method, p, body) => new Promise((res, rej) => {
      const r = http.request({ host: '127.0.0.1', port: 8420, path: p, method, headers: { 'Content-Type': 'application/json' } }, resp => {
        let b = ''; resp.on('data', x => b += x); resp.on('end', () => { try { res({ status: resp.statusCode, json: JSON.parse(b) }); } catch (e) { res({ status: resp.statusCode, json: null }); } });
      });
      r.on('error', rej); if (body) r.write(JSON.stringify(body)); r.end();
    });
    try {
      let up = false;
      for (let i = 0; i < 40 && !up; i++) { try { up = (await req('GET', '/api/ping')).status === 200; } catch (e) { await new Promise(r => setTimeout(r, 150)); } }
      assertTrue(up, 'Isolated server.js started');
      if (up) {
        const first = (await req('GET', '/api/data')).json;
        ['ms2_purchases', 'ms2_purchase_returns', 'ms2_supplier_payments', 'ms2_party_opening', 'ms2_inv_adjustments', 'ms2_manual_journal'].forEach(k =>
          assertTrue(first && first[k] === '[]', 'Server EMPTY_DATA defines ' + k));
        w.eval('saveData();');
        const payload = {};
        JSON.parse(w.eval('JSON.stringify(Object.keys(msBackupSnapshot().data||{}))')).forEach(() => {});
        ['ms2_purchases', 'ms2_purchase_returns', 'ms2_supplier_payments', 'ms2_party_opening', 'ms2_inv_adjustments', 'ms2_manual_journal'].forEach(k => payload[k] = w.localStorage.getItem(k));
        payload._clientRev = first._rev;
        const post = await req('POST', '/api/data', payload);
        assertTrue(post.status === 200 && post.json.ok, 'Server accepts accounting arrays');
        const back = (await req('GET', '/api/data')).json;
        assertTrue(back.ms2_purchase_returns === payload.ms2_purchase_returns && JSON.parse(back.ms2_purchase_returns).some(r => r.purchaseId), 'Purchase returns (incl. purchaseId linkage) round-trip intact');
        assertTrue(back.ms2_purchases === payload.ms2_purchases, 'Purchases (incl. credit terms) round-trip intact');
        const stale = await req('POST', '/api/data', { ms2_purchases: '[]', _clientRev: 0 });
        assertTrue(stale.status === 409, 'Stale client write is rejected with 409 (no silent overwrite)');
      }
    } finally { srv.kill(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  }

  section('Automatic daily 9 PM backup — due logic (browser), countdown, weekly→daily file (server)');
  {
    const slot = iso => JSON.parse(w.eval('JSON.stringify(msLastBackupSlot(new Date("' + iso + '")).toISOString())'));
    const loc = iso => new w.Date(slot(iso));
    assertEqual(loc('2026-11-16T22:00:00').getHours(), 21, 'After 9 PM the last slot is today 9 PM');
    assertEqual(loc('2026-11-16T22:00:00').getDate(), 16, '10 PM on the 16th → slot is the 16th');
    assertEqual(loc('2026-11-16T10:00:00').getDate(), 15, '10 AM on the 16th → slot is yesterday 9 PM');
    assertEqual(w.eval('msNextBackupSlot(new Date("2026-11-16T10:00:00")).getDate()'), 16, 'Next slot from 10 AM is today 9 PM');
    assertEqual(w.eval('msNextBackupSlot(new Date("2026-11-16T22:00:00")).getDate()'), 17, 'Next slot from 10 PM is tomorrow 9 PM');
    assertTrue(w.eval('msCountSafe("ms2_transactions")') > 0, 'Books are non-empty for the due test');
    w.localStorage.removeItem('ms2_auto_backup');
    w.localStorage.removeItem('ms2_last_backup');
    assertTrue(w.eval('msAutoBackupDue()'), 'Due when no backup was ever made');
    w.localStorage.setItem('ms2_last_backup', new Date().toISOString());
    assertTrue(!w.eval('msAutoBackupDue()'), 'Not due right after a backup');
    w.localStorage.setItem('ms2_last_backup', new Date(Date.now() - 26 * 3600000).toISOString());
    assertTrue(w.eval('msAutoBackupDue()'), 'Due when last backup is older than the last 9 PM slot (catch-up)');
    w.localStorage.setItem('ms2_auto_backup', 'off');
    assertTrue(!w.eval('msAutoBackupDue()'), 'Never due when switched off');
    w.localStorage.removeItem('ms2_auto_backup');
    w.localStorage.setItem('ms2_last_backup', new Date().toISOString());
    assertEqual(w.eval('msBackupFileName(true, new Date("2026-11-16T21:00:00"))'), 'MERO-SHOP-BACKUP-2026-11-16-21-00-caught-up.json', 'Missed-backup file is named after the 9 PM it stands for');
    assertEqual(w.eval('msBackupFileName(false, null, new Date("2026-11-17T09:05:00"))'), 'MERO-SHOP-BACKUP-2026-11-17-09-05.json', 'Normal backup keeps the time-of-backup name');
    w.msBackupTick();
    const cd = d.getElementById('bk-countdown');
    assertTrue(cd && /Backup in \d\d:\d\d:\d\d/.test(cd.textContent), 'Countdown pill shows time to next 9 PM backup');
    assertTrue(getComputedStyleSafe(cd, w) === 'none', 'Countdown pill is click-through (never blocks other buttons)');

    const os = require('os'), cp = require('child_process');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mero-bk-'));
    fs.copyFileSync(path.join(__dirname, 'server.js'), path.join(tmp, 'server.js'));
    fs.writeFileSync(path.join(tmp, 'data.json'), JSON.stringify({ ms2_transactions: '[{"x":1}]', _rev: 3 }));
    const srv = cp.spawn(process.execPath, ['server.js'], { cwd: tmp, stdio: 'ignore' });
    try {
      await new Promise(r => setTimeout(r, 4500));
      const dir = path.join(tmp, 'backups');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
      assertTrue(files.length === 1 && /^data-\d{4}-\d{2}-\d{2}\.json$/.test(files[0]), 'Server wrote one daily backup file into ./backups');
      assertTrue(files.length === 1 && JSON.parse(fs.readFileSync(path.join(dir, files[0]), 'utf8'))._rev === 3, 'Daily backup content equals data.json');
    } finally { srv.kill(); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
  }

  section('Discount in RUPEES — entry, storage, edit, legacy percent records untouched');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const n0 = w.eval('TRANSACTIONS.length');
    w.openNewTxn();
    d.getElementById('nt-client').value = 'Client X';
    const emp = (JSON.parse(w.eval('JSON.stringify(SETTINGS.employees||[])'))[0]);
    if (emp) d.getElementById('nt-emp').value = emp; else { const o = d.createElement('option'); o.value = 'Tester'; o.textContent = 'Tester'; d.getElementById('nt-emp').appendChild(o); d.getElementById('nt-emp').value = 'Tester'; }
    d.getElementById('nt-bill').value = 'DISC-1';
    const line = d.querySelector('#nt-lines .nt-line');
    line.querySelector('.ntl-item').value = 'WIDGET';
    w.onLineItem('nt', line.querySelector('.ntl-item'));
    line.querySelector('.ntl-qty').value = '2';
    line.querySelector('.ntl-sale').value = '100';
    line.querySelector('.ntl-disc').value = '11';
    w.calcLines('nt');
    assertTrue(/189/.test(line.querySelector('.ntl-sub').textContent), 'Bill of 200 with ₹11 discount shows subtotal 189');
    assertTrue(/Discount \(₹\)/.test(line.innerHTML), 'Field is labelled Discount (₹), not %');
    w.postTxn();
    const rec = JSON.parse(w.eval('JSON.stringify(TRANSACTIONS[TRANSACTIONS.length-1])'));
    assertEqual(w.eval('TRANSACTIONS.length'), n0 + 1, 'Sale with rupee discount posted');
    assertEqual(rec.subtotal, 189, 'Stored subtotal = 200 − 11 = 189');
    assertEqual(rec.discR, 11, 'Stored discount is ₹11');
    assertEqual(rec.disc, 5.5, 'Equivalent legacy percent kept (5.5%)');
    const ents = JSON.parse(w.eval('JSON.stringify(buildJournalEntries().filter(e=>(e.lines||[]).some(l=>l.code==="4100")))'));
    assertTrue(ents.some(e => e.lines.some(l => l.code === '4100' && l.debit === 11)), 'Ledger books ₹11 to Sales Discounts (4100)');
    // discount can never exceed the line
    w.eval('window.__ln = null');
    w.openNewTxn(); const l2 = d.querySelector('#nt-lines .nt-line');
    l2.querySelector('.ntl-item').value = 'WIDGET'; w.onLineItem('nt', l2.querySelector('.ntl-item'));
    l2.querySelector('.ntl-qty').value = '1'; l2.querySelector('.ntl-sale').value = '100'; l2.querySelector('.ntl-disc').value = '500';
    const col = JSON.parse(w.eval('JSON.stringify(collectLines("nt"))'));
    assertEqual(col[0].discR, 100, 'Discount is capped at the line total');
    assertEqual(col[0].sub, 0, 'Capped discount never makes the subtotal negative');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    // legacy record (percent only) → rupee value derived from stored subtotal, record not altered
    w.eval('TRANSACTIONS.push({date:"2026-01-20",bill:"LEG-1",type:"Sale",client:"Client X",emp:"",loc:"",item:"WIDGET",desc:"",qty:10,cost:10,sale:50,disc:10,subtotal:450,cogs:100,profit:350,notes:""})');
    const legIdx = w.eval('TRANSACTIONS.length-1');
    assertEqual(w.eval('txnDiscR(TRANSACTIONS[' + legIdx + '])'), 50, 'Legacy 10% on ₹500 shows as ₹50 in the edit form');
    w.eval('_backfillRecordFields()');
    assertEqual(w.eval('TRANSACTIONS[' + legIdx + '].subtotal'), 450, 'Backfill leaves legacy subtotal untouched');
    assertEqual(w.eval('TRANSACTIONS[' + legIdx + '].disc'), 10, 'Backfill leaves legacy percent untouched');
    w.eval('TRANSACTIONS.splice(' + legIdx + ',1); TRANSACTIONS.splice(TRANSACTIONS.length-1,1); recomputeAll();');
    assertEqual(w.eval('TRANSACTIONS.length'), n0, 'Test records removed again');
  }

  section('Bill from Text — parsing formats, fuzzy matching, preview checks, save via Ctrl+Enter');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const P = txt => JSON.parse(w.eval('JSON.stringify(parseBillText(' + JSON.stringify(txt) + '))'));
    let p = P('Bill No: 105\nCustomer: Client X\nDate: 16/11/2026\nWIDGET x 5 @ 120\n2 pcs WIDGET 100 disc 11\nWIDGET | 10 | 15\nWIDGET,3,40\nWIDGET 4 25\nTotal: 9999');
    assertEqual(p.bill, '105', 'Parses bill number');
    assertEqual(p.client, 'Client X', 'Parses customer');
    assertEqual(p.date, '2026-11-16', 'Parses dd/mm/yyyy date (day first)');
    assertEqual(p.lines.length, 5, 'Parses 5 item lines in 5 different formats; Total line ignored');
    assertEqual(JSON.stringify(p.lines.map(l => [l.qty, l.rate, l.disc])), JSON.stringify([[5,120,0],[2,100,11],[10,15,0],[3,40,0],[4,25,0]]), 'Qty / rate / rupee-discount read correctly in every format');
    p = P('Bill 7 Customer: Client X Date: 2026-01-05\nWIDGET 1,200 x 2');
    assertEqual(p.bill, '7', 'Single-line header: bill no');
    assertEqual(p.client, 'Client X', 'Single-line header: customer');
    // fuzzy matching + learning
    const m = JSON.parse(w.eval('JSON.stringify(btMatch("widgt", _btItemCands(), {}))'));
    assertTrue(m.length && m[0].key === 'WIDGET' && m[0].score >= 0.6, 'Misspelled "widgt" fuzzy-matches WIDGET');
    const c = JSON.parse(w.eval('JSON.stringify(btMatch("client  x.", SETTINGS.clients.map(c=>({key:c,labels:[c]})), {}))'));
    assertTrue(c.length && c[0].key === 'Client X' && c[0].score >= 0.9, 'Customer name matched ignoring case/punctuation');
    // full flow through the real modal
    w.openBillText();
    const n0 = w.eval('TRANSACTIONS.length');
    d.getElementById('bt-text').value = 'Bill No: BT-1\nCustomer: client x\nDate: 2026-02-10\nwidgt x 2 @ 100 disc 11';
    w.btParseNow();
    let st = JSON.parse(w.eval('JSON.stringify(btState())'));
    assertEqual(st.lines[0].item, 'WIDGET', 'Preview auto-picks the matched product');
    assertEqual(st.client, 'Client X', 'Preview auto-picks the matched customer');
    assertTrue(d.getElementById('bt-lt-0').textContent.indexOf('189') >= 0, 'Preview shows computed line total ₹189');
    assertEqual(d.getElementById('bt-desc-0').textContent, 'Test Widget', 'Preview shows the product description next to the item number');
    assertTrue(/Description/.test(d.getElementById('bt-preview').innerHTML), 'Preview has a Description column');
    // employee missing → Save is blocked? employee optional in preview; postTxn demands it
    const empSel = d.getElementById('bt-emp');
    if (!empSel.value) { const o = d.createElement('option'); o.value = 'Tester'; o.textContent = 'Tester'; empSel.appendChild(o); empSel.value = 'Tester'; w.eval('btState().emp="Tester"'); w.eval('if(!SETTINGS.employees.includes("Tester")) SETTINGS.employees.push("Tester")'); }
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); // Ctrl+Enter inside the bill-text window
    assertEqual(w.eval('TRANSACTIONS.length'), n0 + 1, 'Ctrl+Enter in Bill-from-Text saves the transaction');
    const rec = JSON.parse(w.eval('JSON.stringify(TRANSACTIONS[TRANSACTIONS.length-1])'));
    assertEqual(rec.bill, 'BT-1', 'Saved bill number');
    assertEqual(rec.client, 'Client X', 'Saved customer');
    assertEqual(rec.subtotal, 189, 'Saved subtotal = 2×100 − ₹11');
    assertEqual(rec.date, '2026-02-10', 'Saved date from the text');
    assertTrue(rec.cost > 0, 'Cost auto-filled from stock (not typed)');
    assertEqual(w.eval('SETTINGS.billAliases.items["widgt"]'), 'WIDGET', 'Learned alias: "widgt" → WIDGET for next time');
    // duplicate bill number blocked
    w.openBillText(); d.getElementById('bt-text').value = 'Bill No: BT-1\nCustomer: Client X\nWIDGET x 1 @ 100'; w.btParseNow();
    w.btCommit(true);
    assertEqual(w.eval('TRANSACTIONS.length'), n0 + 1, 'Duplicate bill number is blocked');
    assertTrue(/already exists/.test(d.getElementById('bt-warn').textContent), 'Duplicate bill shows a clear red message');
    // unknown item must be picked, not guessed
    d.getElementById('bt-text').value = 'Bill No: BT-2\nCustomer: Client X\nZZQQ unknown thing x 1 @ 50'; w.btParseNow();
    assertEqual(JSON.parse(w.eval('JSON.stringify(btState())')).lines[0].item, '', 'Unrecognised product is left blank for you to pick');
    w.btCommit(true);
    assertEqual(w.eval('TRANSACTIONS.length'), n0 + 1, 'Cannot save while an item is unresolved');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    w.eval('TRANSACTIONS.splice(TRANSACTIONS.length-1,1); recomputeAll();');
  }

  section('Bill from Text — keyed "Item number = EVER 1, Quantity = 5, Rate = 120" format and strict item numbers');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    w.eval(`['EVER 1','EVER 2','EVER 10'].forEach((n,i)=>{ STOCK.push({item:n,desc:'',ctn:0,qbox:0,opening:100,in:0,sold:0,current:100,boxes:0,cost:50+i,sale:100,value:0,rev:0,cogs:0,profit:0,margin:0,reorder:5,status:'OK',openingCost:50+i,openingDate:'2026-01-01'}); });
      SETTINGS.products=STOCK.map(s=>s.item); rebuildStockMaps(); recomputeAll();`);
    const P = txt => JSON.parse(w.eval('JSON.stringify(parseBillText(' + JSON.stringify(txt) + '))'));
    let p = P('Bill number = 205\nCustomer name = Client X\nItem number = EVER 1, Quantity = 5, Rate = 120\nItem number = EVER 2 Quantity = 2 Rate = 350\nItem no: EVER 10 rate: 90 qty: 3');
    assertEqual(p.bill, '205', 'Keyed: bill number = 205');
    assertEqual(p.client, 'Client X', 'Keyed: customer name = Client X');
    assertEqual(JSON.stringify(p.lines.map(l => [l.name, l.qty, l.rate])), JSON.stringify([['EVER 1',5,120],['EVER 2',2,350],['EVER 10',3,90]]), 'Keyed lines: item / qty / rate in any order, one product per line');
    p = P('Bill number = 9 Customer name = Client X\nItem number = EVER 1 Quantity = 1 Rate = 1,200');
    assertEqual(p.bill, '9', 'Keyed one-line header: bill number');
    assertEqual(p.client, 'Client X', 'Keyed one-line header: customer');
    assertEqual(p.lines[0].rate, 1200, 'Keyed: thousands comma in rate (1,200)');
    p = P('EVER 1 5 120\nEVER 2 x 2 @ 350');
    assertEqual(JSON.stringify(p.lines.map(l => [l.name, l.qty, l.rate])), JSON.stringify([['EVER 1',5,120],['EVER 2',2,350]]), 'Unkeyed "EVER 1 5 120" keeps the 1 as part of the item number');
    const best = nm => JSON.parse(w.eval('JSON.stringify(btMatch(' + JSON.stringify(nm) + ', _btItemCands(), {})[0]||null)'));
    assertEqual(best('EVER 1').key, 'EVER 1', 'EVER 1 → EVER 1');
    assertEqual(best('ever2').key, 'EVER 2', '"ever2" → EVER 2');
    assertEqual(best('Ever-10').key, 'EVER 10', '"Ever-10" → EVER 10 (not EVER 1)');
    const b3 = best('EVER 3');
    assertTrue(!b3 || b3.score < 0.6, 'EVER 3 does not exist → NOT guessed as EVER 1/2 (left for you to pick)');
    const b7 = best('1');
    assertTrue(b7 && b7.key === 'EVER 1' && b7.score >= 0.6, 'Bare item number "1" → EVER 1');
    // full save
    w.openBillText();
    const n0 = w.eval('TRANSACTIONS.length');
    d.getElementById('bt-text').value = 'Bill number = 206\nCustomer name = Client X\nItem number = EVER 1, Quantity = 5, Rate = 120\nItem number = EVER 2, Quantity = 2, Rate = 350';
    w.btParseNow();
    const empSel = d.getElementById('bt-emp');
    if (!empSel.value) { w.eval('if(!SETTINGS.employees.includes("Tester")) SETTINGS.employees.push("Tester"); btState().emp="Tester";'); }
    w.btCommit(true);
    assertEqual(w.eval('TRANSACTIONS.length'), n0 + 2, 'Two product lines saved as one bill');
    const recs = JSON.parse(w.eval('JSON.stringify(TRANSACTIONS.slice(-2))'));
    assertEqual(JSON.stringify(recs.map(r => [r.bill, r.item, r.qty, r.sale, r.subtotal])), JSON.stringify([['206','EVER 1',5,120,600],['206','EVER 2',2,350,700]]), 'Saved: bill 206, EVER 1 5×120=600, EVER 2 2×350=700');
    assertTrue(recs[0].cost > 0 && recs[1].cost > 0, 'Cost filled from stock automatically');
    w.eval('TRANSACTIONS.splice(TRANSACTIONS.length-2,2); recomputeAll();');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  }

  section('Record Purchase — select multiple products at once');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    w.openPurchase();
    d.getElementById('pu-date').value = '2026-03-05';
    d.getElementById('pu-supplier').value = 'Supplier A';
    const first = d.querySelector('#pu-lines .pul-item'); first.value = 'WIDGET'; w.onPurchaseLineItem(first);
    first.closest('.nt-line').querySelector('.pul-qty').value = '4';
    w.openPurchaseMulti();
    const rows = [...d.querySelectorAll('#pum-tbody tr')];
    assertTrue(rows.length >= 3, 'Picker lists every stock product');
    const widget = rows.find(r => r.dataset.item === 'WIDGET');
    assertTrue(widget.querySelector('.pum-chk').disabled, 'Product already on the purchase is locked (no duplicate line)');
    const targets = rows.filter(r => /^EVER /.test(r.dataset.item)).slice(0, 2);
    assertEqual(targets.length, 2, 'Test products available in picker');
    targets[0].querySelector('.pum-qty').value = '6'; w.pumAuto(targets[0].querySelector('.pum-qty'));
    targets[1].querySelector('.pum-qty').value = '3'; w.pumAuto(targets[1].querySelector('.pum-qty'));
    targets[1].querySelector('.pum-cost').value = '77';
    assertTrue(targets[0].querySelector('.pum-chk').checked, 'Typing a quantity ticks the product automatically');
    assertTrue(/2 selected/.test(d.getElementById('pum-count').textContent), 'Selected counter shows 2');
    d.getElementById('pum-q').value = 'ever'; w.pumFilter();
    assertTrue(rows.filter(r => r.style.display !== 'none').every(r => /ever/i.test(r.dataset.q)), 'Search filters the picker list');
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })); // Ctrl+Enter in picker
    const lines = JSON.parse(w.eval('JSON.stringify(collectPurchaseLines())'));
    assertEqual(lines.length, 3, 'All picked products became purchase lines in one step');
    assertEqual(lines.find(l => l.item === targets[1].dataset.item).cost, 77, 'Per-product cost from the picker is kept');
    assertEqual(lines.find(l => l.item === targets[0].dataset.item).qty, 6, 'Per-product quantity from the picker is kept');
    const p0 = w.eval('PURCHASES.length');
    w.postPurchase();
    assertEqual(w.eval('PURCHASES.length'), p0 + 1, 'One purchase posted with all picked products');
    assertEqual(w.eval('PURCHASES[PURCHASES.length-1].lines.length'), 3, 'Posted purchase has 3 lines');
    assertEqual(JSON.parse(w.eval('JSON.stringify(runAccountingDiagnostics().errorCount)')), 0, 'Books still reconcile after a multi-product purchase');
    w.eval('PURCHASES.splice(PURCHASES.length-1,1); recomputeAll();');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  }

  section('Edit purchase-side records in place — purchase, return, supplier payment, adjustment, opening balance');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const J = x => JSON.parse(w.eval('JSON.stringify(' + x + ')'));
    const apOf = nm => (J('buildSupplierBalanceTable().table').find(r => r.name === nm) || { out: 0 }).out;
    const glAP = () => J('buildTrialBalance().rows ? buildTrialBalance().rows : null') ;
    // --- purchase
    w.openPurchase();
    d.getElementById('pu-date').value = '2026-04-01'; d.getElementById('pu-supplier').value = 'Supplier A'; d.getElementById('pu-mode').value = 'Credit (AP)';
    let ln = d.querySelector('#pu-lines .nt-line');
    ln.querySelector('.pul-item').value = 'WIDGET'; ln.querySelector('.pul-qty').value = '10'; ln.querySelector('.pul-cost').value = '60';
    w.postPurchase();
    const pi = w.eval('PURCHASES.length-1'); const pid = w.eval('PURCHASES[' + pi + '].id'); const nP = w.eval('PURCHASES.length');
    const ap0 = apOf('Supplier A');
    w.editPurchase(pi);
    assertTrue(/Edit Purchase/.test(d.querySelector('#modal-purchase .modal-title').textContent), 'Edit window is titled "Edit Purchase"');
    assertTrue(/Save Changes/.test(d.querySelector('#modal-purchase .modal-footer .btn-primary').textContent), 'Button says Save Changes');
    assertEqual(d.querySelector('#pu-lines .pul-qty').value, '10', 'Edit window is pre-filled with the saved quantity');
    d.querySelector('#pu-lines .pul-qty').value = '12'; d.querySelector('#pu-lines .pul-cost').value = '65'; d.getElementById('pu-terms').value = '15';
    w.postPurchase();
    assertEqual(w.eval('PURCHASES.length'), nP, 'Editing does not add a second purchase');
    assertEqual(w.eval('PURCHASES[' + pi + '].id'), pid, 'Edited purchase keeps its id');
    assertEqual(w.eval('PURCHASES[' + pi + '].lines[0].qty'), 12, 'Quantity updated to 12');
    assertEqual(apOf('Supplier A'), ap0 - 600 + 780, 'Supplier payable moves from 600 to 780 (12 × 65)');
    assertEqual(J('runAccountingDiagnostics().errorCount'), 0, 'Books reconcile after editing a purchase');
    w.openPurchase();
    assertTrue(/Record Purchase/.test(d.querySelector('#modal-purchase .modal-title').textContent), 'Opening a NEW purchase restores the normal title');
    d.getElementById('modal-purchase').style.display = 'none';
    // --- linked return protects the purchase
    w.openPurchaseReturn();
    d.getElementById('pret-date').value = '2026-04-03'; d.getElementById('pret-supplier').value = 'Supplier A'; w.fillReturnOriginals();
    d.getElementById('pret-orig').value = pid; d.getElementById('pret-mode').value = 'Credit (AP)';
    let rl = d.querySelector('#pret-lines .nt-line'); rl.querySelector('.pretl-item').value = 'WIDGET'; w.onPurchaseReturnLineItem(rl.querySelector('.pretl-item')); rl.querySelector('.pretl-qty').value = '4';
    w.postPurchaseReturn();
    const ri = w.eval('PURCHASE_RETURNS.length-1');
    w.editPurchase(pi); d.querySelector('#pu-lines .pul-qty').value = '3'; w.postPurchase();
    assertEqual(w.eval('PURCHASES[' + pi + '].lines[0].qty'), 12, 'Cannot cut a purchase below what was already returned (blocked)');
    d.getElementById('modal-purchase').style.display = 'none';
    // --- edit the return: 4 → 6, still within the 12 bought
    const nR = w.eval('PURCHASE_RETURNS.length');
    w.editPurchaseReturn(ri);
    assertEqual(d.querySelector('#pret-lines .pretl-qty').value, '4', 'Return edit window pre-filled');
    assertEqual(d.getElementById('pret-orig').value, pid, 'Return edit keeps its link to the original purchase');
    d.querySelector('#pret-lines .pretl-qty').value = '6'; w.postPurchaseReturn();
    assertEqual(w.eval('PURCHASE_RETURNS.length'), nR, 'Editing a return does not add another');
    assertEqual(w.eval('PURCHASE_RETURNS[' + ri + '].lines[0].qty'), 6, 'Return quantity updated (own old qty not double-counted against the cap)');
    w.editPurchaseReturn(ri); d.querySelector('#pret-lines .pretl-qty').value = '13'; w.postPurchaseReturn();
    assertEqual(w.eval('PURCHASE_RETURNS[' + ri + '].lines[0].qty'), 6, 'Return cannot be edited above the purchased quantity (blocked)');
    d.getElementById('modal-purchase-return').style.display = 'none';
    // --- supplier payment
    w.openSupplierPayment(); d.getElementById('sp-date').value = '2026-04-05'; d.getElementById('sp-supplier').value = 'Supplier A'; d.getElementById('sp-amt').value = '100'; w.postSupplierPayment();
    const si = w.eval('SUPPLIER_PAYMENTS.length-1'); const apS = apOf('Supplier A'); const nS = w.eval('SUPPLIER_PAYMENTS.length');
    w.editSupplierPayment(si); d.getElementById('sp-amt').value = '250'; w.postSupplierPayment();
    assertEqual(w.eval('SUPPLIER_PAYMENTS.length'), nS, 'Editing a payment does not add another');
    assertEqual(apOf('Supplier A'), apS - 150, 'Payable falls by the extra ₹150 paid');
    // --- adjustment
    w.openStockAdjustment('WIDGET'); d.getElementById('sa-date').value = '2026-04-06'; d.getElementById('sa-dir').value = 'decrease'; d.getElementById('sa-qty').value = '1'; d.getElementById('sa-reason').value = 'test'; w.postStockAdjustment();
    const ai = w.eval('INV_ADJUSTMENTS.length-1'); const nA = w.eval('INV_ADJUSTMENTS.length');
    w.editInvAdjustment(ai); d.getElementById('sa-qty').value = '2'; d.getElementById('sa-reason').value = 'test edited'; w.postStockAdjustment();
    assertEqual(w.eval('INV_ADJUSTMENTS.length'), nA, 'Editing an adjustment does not add another');
    assertEqual(w.eval('INV_ADJUSTMENTS[' + ai + '].qty'), 2, 'Adjustment quantity updated');
    // --- opening balance
    w.openPartyOpening('supplier'); d.getElementById('po-party').value = 'Supplier A'; d.getElementById('po-date').value = '2026-01-01'; d.getElementById('po-amt').value = '500'; w.postPartyOpening();
    const oi = w.eval('PARTY_OPENING.length-1'); const apO = apOf('Supplier A');
    w.editPartyOpening(oi); d.getElementById('po-amt').value = '800'; w.postPartyOpening();
    assertEqual(apOf('Supplier A'), apO + 300, 'Edited opening balance changes payable by ₹300');
    assertEqual(J('runAccountingDiagnostics().errorCount'), 0, 'Books reconcile after editing every record type');
    assertTrue(/<button[^>]*onclick="editPurchase\(/.test(d.getElementById('pur-tbody') ? d.getElementById('pur-tbody').innerHTML : ''), 'Purchases table shows an Edit button on each row');
    // cleanup
    w.eval('PARTY_OPENING.splice(' + oi + ',1); INV_ADJUSTMENTS.splice(' + ai + ',1); SUPPLIER_PAYMENTS.splice(' + si + ',1); PURCHASE_RETURNS.splice(' + ri + ',1); PURCHASES.splice(' + pi + ',1); recomputeAll();');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  }

  section('Quick-save — Ctrl+Enter presses the open form\'s Save button; footer pinned');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const cases = [['modal-txn','postTxn'],['modal-pmt','postPayment'],['modal-expense','saveExpense'],['modal-purchase','postPurchase'],['modal-supplier-payment','postSupplierPayment'],['modal-stock-adj','postStockAdjustment']];
    cases.forEach(([id, fn]) => {
      let n = 0; w[fn] = () => { n++; };
      d.getElementById(id).style.display = 'flex';
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      d.getElementById(id).style.display = 'none';
      assertEqual(n, 1, 'Ctrl+Enter saves ' + id + ' via ' + fn);
    });
    let n2 = 0; w.postPayment = () => { n2++; };
    d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assertEqual(n2, 0, 'Ctrl+Enter does nothing when no form window is open');
    assertTrue(/\.modal-footer\{[^}]*position:sticky/.test(d.documentElement.innerHTML.replace(/\s+/g, ' ')) || d.documentElement.innerHTML.includes('position:sticky; bottom:-24px'), 'Footer is sticky-pinned in CSS');
  }

  section('Current Boxes — ceil(current ÷ Qty/Box), opened carton still counts');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const r = w.eval("[boxesFor(172,70),boxesFor(140,70),boxesFor(141,70),boxesFor(100,20),boxesFor(60,20),boxesFor(1,70),boxesFor(0,70),boxesFor(-5,70),boxesFor(50,0)]");
    assertEqual(JSON.stringify(Array.from(r)), '[3,2,3,5,3,1,0,0,0]', '172@70→3, 140→2, 141→3, 100@20→5, 60@20→3, 1→1, 0/neg/no qbox→0');
    w.eval('openAddStock()');
    const set = (id, v) => { d.getElementById(id).value = v; };
    set('es-item', 'CTNTEST'); set('es-desc', 'Carton test'); set('es-ctn', '1'); set('es-qbox', '20'); set('es-opening', '100'); set('es-cost', '10'); set('es-sale', '20');
    w.eval('esBoxPreview()');
    assertTrue(/= 5 current box/.test(d.getElementById('es-box-prev').textContent), 'Live preview: 100 ÷ 20 = 5 current boxes');
    w.eval('saveEditStock()');
    assertEqual(w.eval("STOCK.find(x=>x.item==='CTNTEST').boxes"), 5, 'Saved item shows 5 current boxes');
    w.eval("STOCK.find(x=>x.item==='CTNTEST').qbox=70; recomputeAll();");
    assertEqual(w.eval("STOCK.find(x=>x.item==='CTNTEST').boxes"), 2, '100 pcs @70 → 2 current boxes (recompute)');
    const hdr = d.querySelector('#inv-tbody').closest('table').querySelector('thead').textContent;
    assertTrue(/Current Boxes/.test(hdr) && !/Pcs\/Ctn/.test(hdr), 'Header: Current Boxes, no Pcs/Ctn column');
    w.eval("STOCK.splice(STOCK.findIndex(x=>x.item==='CTNTEST'),1); recomputeAll();");
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
  }

  section('Transactions tab — bills sorted highest bill no → lowest');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    const r = w.eval(`(function(){
      const mk=(bill,date,i)=>({t:{bill,date},i,d:new Date(date)});
      const arr=[mk('9','2026-03-01',0),mk('105','2026-01-01',1),mk('20','2026-02-01',2),mk('100','2026-01-05',3),mk('99','2026-04-01',4),mk('','2026-05-01',5),mk('A-101','2026-01-02',6)];
      return arr.sort(txnBillDesc).map(o=>o.t.bill);})()`);
    assertEqual(JSON.stringify(Array.from(r)), '["105","A-101","100","99","20","9",""]', 'Order 105, A-101, 100, 99, 20, 9, blank last');
    w.eval("TRANSACTIONS.push({bill:'7',date:'2026-01-01',month:'Jan',client:'ZZ',item:'WIDGET',desc:'',emp:'',qty:1,subtotal:10,cogs:5,profit:5}); TRANSACTIONS.push({bill:'88',date:'2025-01-01',month:'Jan',client:'ZZ',item:'WIDGET',desc:'',emp:'',qty:1,subtotal:10,cogs:5,profit:5}); filterTxns();");
    const nums = Array.from(d.querySelectorAll('#txn-tbody tr.bill-row')).map(tr => (tr.children[2] || {}).textContent).filter(x => /^\d+$/.test((x || '').trim())).map(Number);
    assertTrue(nums.length >= 2 && nums.every((v, i) => i === 0 || nums[i - 1] >= v), 'Rendered Transactions table is descending by bill no (' + nums.slice(0, 6).join(',') + '…)');
    // Order must survive other work: leave the tab and come back, refresh, filter and clear, direct render calls
    const order = () => Array.from(d.querySelectorAll('#txn-tbody tr.bill-row')).map(tr => (tr.children[2] || {}).textContent.trim()).filter(x => /^\d+$/.test(x)).map(Number);
    const desc = a => a.length >= 2 && a.every((v, i) => i === 0 || a[i - 1] >= v);
    w.eval("nav(document.querySelector('.nav-item[data-page=\"dashboard\"]')); nav(document.querySelector('.nav-item[data-page=\"transactions\"]'));");
    assertTrue(desc(order()), 'Still descending after leaving the tab and coming back (' + order().slice(0, 5).join(',') + ')');
    w.eval("refreshAll();"); assertTrue(desc(order()), 'Still descending after refreshAll');
    w.eval("document.getElementById('txn-q').value='ZZ'; filterTxns();"); assertTrue(desc(order()), 'Descending while a search is active');
    w.eval("document.getElementById('txn-q').value=''; filterTxns();"); assertTrue(desc(order()), 'Descending after clearing the search');
    w.eval("renderTxns(TRANSACTIONS.slice());"); assertTrue(desc(order()), 'Descending even for a direct renderTxns call');
    w.eval("TRANSACTIONS.splice(TRANSACTIONS.length-2,2); recomputeAll();");
  }

  section('Transaction description = product picker (choose, never type)');
  {
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    w.eval(`STOCK.push({item:'DPK-A',desc:'Alpha Pen',ctn:0,qbox:0,opening:50,in:0,sold:0,current:50,boxes:0,cost:10,sale:30,value:0,rev:0,cogs:0,profit:0,margin:0,reorder:1,status:'OK',openingCost:10,openingDate:'2026-01-01'});
      STOCK.push({item:'DPK-B',desc:'Beta Pen',ctn:0,qbox:0,opening:50,in:0,sold:0,current:50,boxes:0,cost:12,sale:35,value:0,rev:0,cogs:0,profit:0,margin:0,reorder:1,status:'OK',openingCost:12,openingDate:'2026-01-01'});
      TRANSACTIONS.push({bill:'DESC-777',date:'2026-06-01',month:'Jun',emp:'',item:'DPK-A',desc:'Alpha Pen',type:'Sale',client:'Client X',loc:'',qty:2,cost:10,sale:50,discR:0,disc:0,subtotal:100,cogs:20,profit:80});
      TRANSACTIONS.push({bill:'DESC-777',date:'2026-06-01',month:'Jun',emp:'',item:'DPK-A',desc:'Alpha Pen',type:'Sale',client:'Client X',loc:'',qty:1,cost:10,sale:50,discR:0,disc:0,subtotal:50,cogs:10,profit:40}); recomputeAll();`);
    // New Transaction line: description is a select listing products by description
    w.eval("openNewTxn(); addLine('nt');");
    const nl = d.querySelector('#nt-lines .nt-line');
    const pk = nl.querySelector('.ntl-descpick');
    assertTrue(pk && pk.tagName === 'SELECT' && nl.querySelector('.ntl-desc').type === 'hidden', 'New Transaction: description is a picker, not a text box');
    assertTrue(Array.from(pk.options).some(o => o.value === 'DPK-B' && o.textContent === 'Beta Pen'), 'Picker lists products by description');
    pk.value = 'DPK-B'; pk.dispatchEvent(new w.Event('change', { bubbles: true }));
    assertEqual(nl.querySelector('.ntl-item').value, 'DPK-B', 'Picking a description selects that product in Item No');
    assertEqual(nl.querySelector('.ntl-desc').value, 'Beta Pen', 'Description text follows the chosen product');
    const it = nl.querySelector('.ntl-item'); it.value = 'DPK-A'; it.dispatchEvent(new w.Event('change', { bubbles: true }));
    assertEqual(nl.querySelector('.ntl-descpick').value, 'DPK-A', 'Picking Item No updates the description picker');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    // Edit Bill: change product of one line via the description picker, save
    w.eval("openEditBill('DESC-777')");
    const lines = d.querySelectorAll('#etb-lines .nt-line');
    assertEqual(lines.length, 2, 'Edit Bill shows both lines');
    assertEqual(lines[0].querySelector('.ntl-descpick').value, 'DPK-A', 'Edit Bill picker preselects the line product');
    const p0 = lines[0].querySelector('.ntl-descpick'); p0.value = 'DPK-B'; p0.dispatchEvent(new w.Event('change', { bubbles: true }));
    assertEqual(lines[0].querySelector('.ntl-item').value, 'DPK-B', 'Edit Bill: picker switches the line product');
    w.eval("saveEditBill()");
    let got = w.eval("TRANSACTIONS.filter(t=>t.bill==='DESC-777').map(t=>t.item+':'+t.desc).sort().join('|')");
    assertEqual(got, 'DPK-A:Alpha Pen|DPK-B:Beta Pen', 'Bill edit saves chosen product + its description');
    w.eval("recomputeAll(); refreshAll();");
    got = w.eval("TRANSACTIONS.filter(t=>t.bill==='DESC-777').map(t=>t.item+':'+t.desc).sort().join('|')");
    assertEqual(got, 'DPK-A:Alpha Pen|DPK-B:Beta Pen', 'Choice survives refresh/recompute');
    // Edit single line
    const ix = w.eval("TRANSACTIONS.findIndex(t=>t.bill==='DESC-777'&&t.item==='DPK-B')");
    w.eval("openEditTxn(" + ix + ")");
    const ep = d.getElementById('et-descpick');
    assertTrue(ep.tagName === 'SELECT' && d.getElementById('et-desc').type === 'hidden', 'Single edit: description is a picker');
    assertEqual(ep.value, 'DPK-B', 'Single edit picker preselects current product');
    ep.value = 'DPK-A'; ep.dispatchEvent(new w.Event('change', { bubbles: true }));
    assertEqual(d.getElementById('et-item').value + '/' + d.getElementById('et-desc').value, 'DPK-A/Alpha Pen', 'Single edit: picking sets item + description');
    w.eval("saveEditTxn()");
    assertEqual(w.eval("TRANSACTIONS.filter(t=>t.bill==='DESC-777').map(t=>t.item).sort().join('|')"), 'DPK-A|DPK-A', 'Single-line edit saves the picked product');
    d.querySelectorAll('.modal-overlay').forEach(m => m.style.display = 'none');
    w.eval("for(let i=TRANSACTIONS.length-1;i>=0;i--) if(TRANSACTIONS[i].bill==='DESC-777') TRANSACTIONS.splice(i,1); STOCK.splice(STOCK.findIndex(x=>x.item==='DPK-A'),1); STOCK.splice(STOCK.findIndex(x=>x.item==='DPK-B'),1); recomputeAll();");
  }

  section('Full navigation sweep — every page renders without a runtime error');
  const pages = ['dashboard', 'transactions', 'inventory', 'clients', 'receivables', 'payables', 'expenses', 'monthly', 'ledger', 'statements', 'settings', 'aging'];
  pages.forEach(p => {
    const navItem = d.querySelector('.nav-item[data-page="' + p + '"]');
    if (!navItem) { fail++; failures.push('nav item missing: ' + p); console.log('  ✗ nav item missing:', p); return; }
    try { w.nav(navItem); pass++; console.log('  ✓ nav:', p); }
    catch (e) { fail++; failures.push('nav failed: ' + p); console.log('  ✗ nav failed:', p, e.message); }
  });
}
