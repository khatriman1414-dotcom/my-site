# MERO SHOP — Accounting Upgrade Notes (Pass 1, Pass 2, Batch 1)

> Single accounting document. Sections: Pass 1 (core fix + statements), Pass 2 (ledger completeness), Batch 1 (consolidation, WAC, AP/AR, integrity). Later sections supersede earlier "limitations" lists where noted.

This covers the scope agreed for this pass: fix the core double-entry bug,
add a real Supplier/AP module, an opening-balance workflow, and Profit &
Loss / Balance Sheet statements. It does **not** cover the full 119-section
spec (fixed assets, loans, tax module, period locking, full audit trail,
multi-currency, etc.) — see "Not done yet" below.

## The bug this fixes

`Inventory Asset` could show an impossible **credit** balance. Root cause,
confirmed by reading the code (not guessed): the journal engine only
special-cased `Return` transactions — a `Purchase` was journaled exactly
like a `Sale` (Dr Accounts Receivable / Cr Sales Revenue), and the "Add
Stock" quantity edit created **no journal entry at all**. So Inventory
only ever got credited (COGS on sale) and never debited. Inventory
valuation was also clamped with `Math.max(0, qty)`, hiding negative stock
instead of surfacing it.

## What changed

- **Chart of Accounts**: every account now carries its own `side` (normal
  balance) explicitly; nothing infers it from the account code prefix
  anymore. Added Owner Drawings, Retained Earnings (computed), Other
  Income, and a distinct GL code per expense category (previously every
  expense category collided on one code, which also collided with the
  Inventory Write-off account).
- **Purchases** (`+ Record Purchase`, on the Inventory and Payables
  pages): a real purchase workflow — supplier, items, qty, unit cost,
  payment mode. Posts `Dr Inventory / Cr <mode account>` and updates each
  item's **weighted-average cost**. This is the actual fix for the bug
  above.
- **Payables page**: supplier balances, purchase history, supplier
  payments — the payable-side mirror of the existing Receivables page.
- **Stock Adjustments** (`+ Stock Adjustment`): the one controlled path
  for a manual quantity correction (count, breakage, write-off). Always
  posts a real entry; requires a reason.
- **Manual Journal Entry** (Ledger page): can post to any account, but
  only if Total Debit = Total Credit exactly — there's no "post anyway."
  Includes reversal (creates a new offsetting entry; never deletes or
  edits the original).
- **Opening Balances**: a guided Manual Journal Entry (Settings page) —
  same balance-before-post gate, so it can never be forced in unbalanced.
- **Accounting Diagnostics** (Ledger page): Inventory / AR / AP / Cash /
  Bank subledger-vs-GL reconciliation, each showing PASS/FAIL and the
  actual difference — never just "mismatch."
- **Financial Statements page**: Profit & Loss and Balance Sheet, both
  derived from the Trial Balance (see `computeLedgerPL()`), not a
  separate calculation.
- Negative inventory is now shown honestly (with a banner on the
  Inventory page) instead of clamped to zero.
- All new data (Purchases, Supplier Payments, Inventory Adjustments,
  Manual Journal, Suppliers) is included in Save/Load, Backup/Restore,
  and server sync.

## How this was verified

Not just "the UI renders" — ran the actual application code (not a
re-implementation) through realistic scenarios in a headless browser
(jsdom), driving the real modals end-to-end:

1. Opening balance → two Purchases at different unit costs (verified
   weighted-average blends correctly: (100×50 + 50×56)/150 = 52 exactly)
   → a Sale → a Customer Payment → an Expense → a Supplier Payment → a
   Stock Adjustment (write-off) → a reversed Manual Journal Entry.
2. Confirmed: Trial Balance balanced (Total Debit = Total Credit) at
   every step. Inventory/AR/AP diagnostics all reconciled to exactly
   zero difference against their subledgers. The Balance Sheet's own
   rendered output showed **BALANCED** (Assets = Liabilities + Equity).
3. In the course of this test, found and fixed a real second bug: the
   Balance Sheet's Retained Earnings figure was pulling from the old
   Dashboard profit calculation, which never looked at Inventory
   Adjustments — so a stock write-off would silently vanish from the
   Balance Sheet and it would stop balancing. Fixed by adding
   `computeLedgerPL()`, which derives Revenue/COGS/Expenses purely from
   the Trial Balance, and pointing the Financial Statements page at it.
4. Backup/restore round-trip tested directly: saved, wiped all four new
   arrays from memory, reloaded from storage, confirmed everything came
   back intact.
5. Navigated every page in the app with data seeded across all new
   arrays — zero runtime errors.

## Known limitation introduced by fix #3

The **Dashboard and Monthly Reports** net-profit figures still use the
original calculation, which only reads Sales + Expenses. If you post an
Inventory Adjustment or a Manual Journal entry that touches a
Revenue/COGS/Expense account, the **Financial Statements page is the
correct number** — Dashboard/Monthly won't include that entry yet. On an
ordinary day with only Sales/Purchases/Payments/Expenses, the two agree
exactly. Recommend migrating Dashboard/Monthly to `computeLedgerPL()` in
a follow-up pass rather than touching that already-stable code now.

## Not done yet (out of scope for this pass)

Fixed assets & depreciation, loan accounting, tax module, prepaid
expenses, period locking/closing, multi-currency, bank reconciliation UI,
AR/AP aging on the new Payables page, full audit-trail (who/when) on
every record, the 30-scenario formal test suite, and the remaining
lower-priority items from the original 119-section spec. The engine
underneath (Chart of Accounts, journal posting, diagnostics) is built to
extend into these without another architecture change — each is a new
account + a new posting function following the same pattern as Purchases
or Stock Adjustments above.

---

## MERO SHOP — Accounting Upgrade, Pass 2: Ledger Completeness

Continuation of the accounting upgrade. Scope for this pass, as selected:
**Phases 5, 6, 8b, 9, 10, 30** — General Ledger drill-down, full Trial
Balance, Purchase Returns, AP Aging, AR Aging reconciliation, and a
persisted automated test suite. Everything from Pass 1 (Purchases,
Supplier/AP, Manual Journal, Opening Balances, Diagnostics, Financial
Statements) is preserved and extended, not rebuilt.

### 1. What was preserved

Every module from Pass 1, unchanged in behavior: Chart of Accounts,
`buildJournalEntries()`'s Sales/Returns/Purchases/Supplier Payments/
Inventory Adjustments/Manual Journal postings, weighted-average costing,
Accounting Diagnostics, Financial Statements (P&L/Balance Sheet), and
Backup/Restore/server-sync for the Pass 1 arrays. Also explicitly
verified untouched and working: Bill Lookup's descending numeric sort
(`_cmpBillNumDesc`), the existing AR Aging page and its FIFO bucket
engine (`computeAging`), and all pre-existing Sales/Payments/Expenses/
Dashboard functionality.

### 2. What was newly implemented

- **General Ledger drill-down** (`buildAccountLedger()`): click any
  account (from the Trial Balance) to see its opening balance, every
  line that hit it with a running balance, and its closing balance —
  sourced from the same `buildJournalEntries()` as everything else, so
  it can never disagree with the Trial Balance.
- **Full Trial Balance** (`buildTrialBalanceFull()`): Opening / Period
  Activity / Closing columns per account, with a date-range filter. Same
  netting convention as the existing simple Trial Balance (an unusual
  balance shows in full on the opposite column, never hidden or
  clamped) — refactored into one shared helper (`netBalanceForDisplay`)
  so both views can't drift apart.
- **Purchase Returns** (`PURCHASE_RETURNS`, `+ Purchase Return` modal):
  reverses a Purchase's accounting (`Dr <mode account> / Cr Inventory
  Asset`), reduces stock at the item's *current* weighted-average cost
  (not the original purchase cost — WAC only moves on new receipts,
  standard practice), and reduces the supplier's payable when settled
  via "Credit (AP)".
- **AP Aging** (`computeSupplierAging()`, new panel on the Payables
  page): same FIFO oldest-charge-first bucket logic as the existing AR
  Aging, same 4 buckets (Current/0–30, 31–60, 61–90, 90+) for direct
  consistency — a documented judgment call, see §4. Reconciles inline
  against GL account 2000.
- **AR reconciliation surfaced directly**: the AR Aging page's numbers
  were already correct; this pass adds nothing new there but the AP
  Aging panel now shows both subledgers' reconciliation status
  side-by-side in the same accounting-diagnostic style.
- **Persisted automated test suite** (`accounting-tests.js`): a
  standalone, re-runnable Node script (`node accounting-tests.js`, one
  `npm install jsdom` beforehand) that boots the real application
  headless, drives the real modals, and asserts on real output — not a
  re-implementation of the accounting logic. 59 assertions across
  costing, Trial Balance, General Ledger, diagnostics, AR/AP aging,
  financial statements, negative-inventory handling, Bill Lookup
  sorting, and backup/restore. Exits non-zero on any failure — meant to
  be re-run after every future change to the engine.

### 3. What was corrected

Testing this pass's own new code caught real, unrelated bugs from Pass 1
that had shipped without being exercised end-to-end:

- **Double ₹ symbol** in five places (Supplier Payment modal's "Currently
  Owed" field, Manual Journal's Total Debit/Credit, and three Payables
  KPI cards) — `f()` already prepends ₹; these were doing `'₹'+f(x)`.
  Cosmetic only, but wrong on screen. Fixed.

Testing this pass's *own* new code the same way — not just checking it
renders, but running real scenarios through it — also caught issues in
the test harness itself before they could hide a real regression:
two arithmetic mistakes in expected test values, and one test-design
mistake (reversing the opening-balance entry itself and then asserting
the books still looked funded — the app was correct to flag the
resulting negative cash; the test's assumption was wrong). Both fixed
in `accounting-tests.js`, not by loosening the assertions.

### 4. Judgment calls made explicit

- **AP Aging uses the same 4 buckets as the existing AR Aging** (Current/
  0–30, 31–60, 61–90, 90+), not a 5th separate "Current" bucket as one
  literal reading of the phase spec could imply. Reason: the existing,
  proven AR Aging page already labels its first bucket "Current (0-30)"
  consistently across its table, dashboard card, Excel export, and print
  report — a genuinely separate same-day-only "Current" bucket would be
  near-always empty (there's no payment-terms/due-date concept in this
  app to make "not yet due" mean something different from "0–30 days"),
  and splitting it would require touching that proven code's four
  separate surfaces for negligible real accounting value. Matching AP to
  AR's existing convention was judged the lower-risk, more consistent
  choice. If a true "Current vs 1-30" distinction is wanted later, it
  needs a payment-terms field first, which doesn't exist yet.

### 5. Tests executed and reconciliation results

Ran `accounting-tests.js` against the actual delivered
`MERO_SHOP_Fresh_Inventory.html` (not a copy, not a simulation):

```
RESULT: 59 passed, 0 failed
```

Covering: weighted-average costing across two different-cost purchases
and a return, an unbalanced manual journal correctly rejected, a
reversal correctly preserving the original entry, Trial Balance balanced
at Opening/Period/Closing for both an all-time and a split-period query,
General Ledger drill-down running balances verified account-by-account,
all 6 Accounting Diagnostics (Inventory/AR/AP/Cash/Bank/Digital) at zero
difference, AR and AP Aging both reconciling to their GL control
accounts exactly, Balance Sheet balanced, P&L internally consistent,
negative inventory surfaced honestly (not clamped), Bill Lookup's
numeric descending sort, a full backup/wipe/restore round-trip across
every accounting array, and a 12-page navigation sweep with zero
runtime errors.

### 6. Remaining limitations (genuinely not done)

Out of scope for this pass, per the agreed slice:

- **Fixed Assets, Depreciation, Loans, Tax accounting, Prepaid Expenses,
  Customer Advances** — no code exists for any of these yet (Option 2
  in the original scope proposal).
- **Accounting Period locking, full Audit Trail (who/when/prev-value),
  Bank Reconciliation UI, Cash Flow Statement** — not built (Option 3).
- **Dashboard/Monthly Reports** still use the original profit
  calculation, which doesn't see Inventory Adjustments or Manual
  Journal entries touching P&L accounts (documented in the Pass 1
  notes; unchanged this pass — Financial Statements page remains the
  authoritative figure when the two diverge).
- Purchase Return does not currently link back to a specific original
  Purchase record (no "select the original bill" convenience) — the
  user enters item/qty/cost directly. Functionally correct, less
  convenient than it could be.
- AP Aging's "Current (0-30)" bucket convention (§4) means this app
  doesn't yet distinguish a genuinely-not-yet-due amount from an
  amount aged 1-30 days; would need a payment-terms field to do so.

None of the above are placeholders or partially-wired — they simply
don't exist. Building any of them follows the same pattern already
established: a Chart of Accounts entry, a source-of-truth array, a
`buildJournalEntries()` posting block, a diagnostic reconciliation
check, and a test suite section.

---

# Batch 1 — Consolidation, Inventory/WAC, Purchase Returns, AP/AR, Integrity

## Stage A — resumed in-process work (all done)
- **Dashboard / Expenses summary / Monthly** now read the ledger (`computeLedgerPL` / `_plFromEntries`); Monthly builds one journal and slices it per month. Supersedes the Pass 1 "Dashboard uses old profit maths" limitation.
- **Diagnostics** rows carry severity `ok | warning | error`. Errors = books disagree; warnings = real business conditions (negative cash, negative inventory, historical-cost mismatch, unlinked purchase returns). Rows: Trial Balance, Inventory/AR/AP vs GL, Customer Receipts, Supplier Payments (not expenses), Operating Expenses, Net Sales, Posting Integrity, Duplicate Source Records, Purchase Return Linkage.
- **GL/TB/P&L/BS** all derive from the same journal; opening-inventory entries (Dr 1300 / Cr 3000) and party opening balances feed them.
- **Backup/Restore + server sync**: `ms2_party_opening`, `ms2_purchase_returns` etc. in `MS_BACKUP_KEYS`, `server.js EMPTY_DATA`; round-trip tested against a real isolated `server.js`.
- **Migration**: `migrateLegacyData()` copies legacy `ms_*` keys into `ms2_*` only when the `ms2_` key is absent; `_backfillRecordFields()` adds missing ids / `purchaseId` / `terms`. Both idempotent, never overwrite.

## Stage B — workstreams
1. **Posted-journal architecture.** The journal is *derived* from source records on every build, so nothing can be silently rewritten or double-posted: editing/deleting a source changes its entry by construction, and no balancing/plug entries exist. Every entry now carries `status:'Posted'` and a unique `eventKey`; diagnostics fail on duplicate events, unbalanced entries, unknown accounts, and duplicate source ids. Manual journals correct via reversal entries (Pass 2). *Limit:* there is no stored per-entry audit history (a full audit trail is a future module).
2. **Inventory + historical WAC.** Date-ordered replay (`_collectItemMovements` → `_replayMovements`); opening first; value-tracked so qty × WAC = value; sales COGS, purchase-return and adjustment-decrease values come from the replay; item `cost`/`value` come from it; Inventory subledger = Σ item value = GL 1300 even for backdated entries. Opening Stock/Stock-In/Cost locked after item creation.
3. **Purchases & returns.** Delete for purchases, returns, supplier payments, adjustments (+ adjustment history panel). A return can be linked to its original purchase (`purchaseId`): same supplier enforced, cumulative returned qty capped at purchased qty, identical duplicate returns rejected, a purchase with linked returns cannot be deleted (no orphans). AP subledger and aging value returns exactly as the journal does. Purchases, returns, supplier payments, stock adjustments and opening balances can now be **edited in place** (see below); returns may remain unlinked (allowed, shown as a warning).
4. **AP.** Supplier payments are Dr AP / Cr cash, never expenses (diagnostic-enforced). Aging on open items. Statement drill-down per supplier (click name) with running balance; optional credit terms per purchase give due dates on the statement. *Limit:* aging buckets still run from invoice date, not due date; no supplier credit-note/adjustment document.
5. **AR.** Customer statement drill-down (click name): sales, returns, receipts, opening balance, running balance = subledger = GL. Client-less sales bucketed as "(no client)" so subledger cannot diverge from GL. *Limit:* no payment terms/due dates on sales.

## Judgment calls
- AP aging reuses AR's 4 buckets (Current 0-30, 31-60, 61-90, 90+).
- Unlinked purchase returns are a *warning*, not an error, because legacy returns have no link.
- Billing-sort rule untouched: Bill Lookup "All Bill" stays numeric-descending (105,100,99,20,9).

## Tests actually executed
`node accounting-tests.js` (jsdom, real app): **285 passed, 0 failed** at delivery. Covers Flows A–H, WAC backdating, opening inventory, party openings, deletions, return linkage/caps/duplicates/orphan block, statements = subledger, integrity rows, derivation idempotency, legacy migration, backup/restore, real `server.js` sync round-trip with 409 stale-write check, and a 12-page navigation sweep. Embedded JS and `server.js` pass `node --check`.

## Not built (explicitly out of scope)
Customer Advances, Prepaid, Fixed Assets, Depreciation, Loans, Tax, Accounting Periods/Locking/Closing, Full Audit Trail, Bank Reconciliation, Cash Flow Statement, Retained Earnings/Year-End.

## Data-safety addition: automatic backup (now DAILY at 9 PM)
- **App:** while open, if the most recent 9 PM has no backup yet, the app runs the same "Create & Download Full Backup" itself (checked 5 s after load, then every 30 min; catches up if 9 PM was missed). Skipped when the books are empty. On/off switch in Settings → Backup. A browser cannot run while closed, so the download happens the next time the app is open.
- **Server:** `server.js` copies `data.json` to `backups/data-<date>.json` daily after 9 PM (no browser needed), keeping the newest 30. A small click-through countdown pill (bottom-right) shows time to the next backup.
- Restore a backup via Settings → Restore, or copy a `backups/data-*.json` over `data.json` while the server is stopped.
- Tests: 285 passed, 0 failed (Friday date logic, due/catch-up/off, server weekly file).

## Quick-save in every form
The Save/Post button row is pinned to the bottom of every form window (no scrolling to reach it), and Ctrl+Enter (Cmd+Enter on Mac) presses it. Applies to sale, payment, expense, purchase, return, supplier payment, adjustment, journal, edit and opening-balance forms. Tested (285 passed, 0 failed).

## Discount now in rupees
The discount field on every transaction form (new sale, edit bill, edit single line) is ₹ off the line total (qty × unit sale), capped at the line total. New records store `discR` (₹, authoritative) plus the equivalent `disc` % for older readers. Records saved before this change keep their stored subtotal and percent unchanged; their ₹ value is derived (line total − subtotal) for display/edit/export. Excel export has both Discount (%) and Discount (₹) columns; import accepts an optional `discr` column. Ledger posting is unchanged (gross − subtotal → Sales Discounts 4100). Tests: 285 passed, 0 failed.

## Bill from Text
Buttons: Transactions page (“📋 Bill from Text”), top bar (“📋 Bill Text”), and inside New Transaction. Paste text (or “Read from photo”), review the preview, press **Ctrl+Enter** to save (or “Open in form”).
- Reads bill no, customer, date, employee, type and item lines in many layouts (`Item x 5 @ 120`, `5 pcs Item 120`, `Item | 5 | 120`, `Item,5,120`, `Item 5 120`, optional `disc 11` in ₹, `1,200` thousands, one-line headers). Total/tax/paid lines are ignored.
- Fuzzy-matches products (code or description) and customers; unknown names stay blank for you to pick; new customers can be added. Your choices are remembered (`SETTINGS.billAliases`) so the same wording maps automatically next time.
- Live checks: duplicate bill no (blocked), unresolved item/qty/rate (blocked), low stock, below cost, rate far from list price, same product twice. Employee defaults to the last one used.
- Saving goes through the normal `postTxn()`, so cost, totals, COGS, stock and ledger entries come from the existing engine.
- Photo reading loads Tesseract.js from the internet only when clicked; it was **not** exercised in the test sandbox (no network) and is unreliable on handwriting — always check the preview.
- Tests: 285 passed, 0 failed.

### Bill from Text — keyed format and item numbers (update)
Preferred format, one product per line:
```
Bill number = 105
Customer name = Ram Traders
Item number = EVER 1, Quantity = 5, Rate = 120
Item number = EVER 2, Quantity = 2, Rate = 350
```
Labels may be in any order, `=`/`:` optional, header fields may share one line. Item numbers are matched strictly: `EVER 1`, `ever1`, `Ever-1` are the same item, but `EVER 1`, `EVER 2` and `EVER 10` are never confused, and a non-existent number (e.g. `EVER 3`) is left blank for you to pick rather than guessed. A bare `1` maps to the one item numbered 1. Tests: 285 passed, 0 failed.

Bill-from-Text preview now has a Description (product name) column next to Item No; it updates when you pick another item.

## Record Purchase — select multiple products
New "☑ Select Multiple Products" button in Record Purchase: search, tick many products (or just type a quantity and it ticks itself), edit cost per product, then Add (Ctrl+Enter) puts every product on the purchase at once. Products already on the purchase are locked. Posting is unchanged (same purchase, same ledger entries). Tests: 285 passed, 0 failed.

## Edit purchase-side records
Every row in Payables → Purchases / Purchase Returns / Supplier Payments, the Inventory Adjustments panel, and the Opening Balances panel now has an **Edit** button beside Delete. The same form opens pre-filled ("Edit …" / "Save Changes"); saving replaces the record in place (same id and position, `editedAt` stamped), and stock, weighted-average cost, payables, aging and ledger are re-derived — no duplicate or orphan entries. Guards: a purchase with linked returns can't change supplier or be cut below the quantity already returned; a return can't be edited above what was purchased (its own old quantity isn't double-counted); duplicate-return check ignores the record being edited. Tests: 285 passed, 0 failed.

## Backup when the computer was off at 9 PM
A browser page and a local server cannot run while the computer is off/asleep, so a 9 PM backup cannot be taken then. On the next open the missed backup is taken immediately and the file is named for the 9 PM it stands for (`MERO-SHOP-BACKUP-YYYY-MM-DD-21-00-caught-up.json`); the data is identical to 9 PM because it cannot change while the app is closed. Tests: 285 passed, 0 failed.

## Current Boxes

Qty/Box = pieces in ONE carton. Inventory column **Current Boxes** = current stock ÷ Qty/Box, rounded UP.
An opened, half-sold carton still counts until fully sold: 172 pcs @70 → 3; 140 → 2; 100 @20 → 5; 0 or less → 0.
Edit Stock shows a live preview. Display only — no stock quantity, cost or journal value changes.

## Transactions order

Transactions tab lists bills highest bill no → lowest (numeric: 105, 100, 99, 20, 9). Prefix bills use last digit run; blank-bill rows last. Enforced inside the table renderer, so tab switches, refresh, search and saves all keep this order. Display only.

## Transaction description = product picker

Description in New Transaction, Edit Bill (each line) and Edit single line is a dropdown of products (listed by description), not a text box. Picking a description selects that product in Item No (cost, stock check follow), and picking Item No updates the description. Saved text on old lines is kept until a different product is picked. Display/selection only — no accounting change.
