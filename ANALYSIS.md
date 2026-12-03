# MERO SHOP — what is in the zip, what is wrong, what to do

Analysed: `19191919191919191919.zip` (9 entries). Everything below was read from the code or
checked by running it, except where marked **not verified**.

## 1. You already have all the source
There is nothing hidden, compiled or minified. The whole app is **one HTML file** with all HTML, CSS and
JavaScript written inline, plus **one Node.js server file**. There is no Python, no Java, no separate
`.js`/`.css` files and no build step. "Microsoft server" is not required: Node.js runs on Windows, Linux and macOS.

| File | Size | What it is |
|---|---|---|
| `MERO_SHOP_Fresh_Inventory.html` | 2.26 MB | The entire app (v43.36). See section 2 |
| `server.js` (original) | 10 KB | Tiny Node server: serves the HTML, stores data in `data.json` |
| `accounting-tests.js` | 79 KB | Automated test suite (jsdom). ~264 assertions |
| `ACCOUNTING_UPGRADE_NOTES.md` | 25 KB | Notes on the double-entry accounting rewrite |
| `README.txt`, `package.json`, `start-*.bat/.command` | small | Setup and launch helpers |

## 2. Anatomy of the HTML file (14,389 lines)
**1.48 MB (66%) is one line**: a base64 WebP background image inside the CSS (line 202).
Without it the real code is about 770 KB.

* **CSS ≈ 163 KB in 6 `<style>` blocks.** Main sheet (line 37, 105 KB) then 5 later blocks that
  re-skin it: `ios26-glass-v41` (18 KB), `watery-glass-v43` (33 KB), two small patches, a key-navigation block.
  The later "glass" layers override the earlier ones, so some earlier rules are probably dead (**not verified in a browser**).
* **JavaScript ≈ 475 KB in 8 `<script>` blocks, 374 functions.** Main block (line 4009, 416 KB, 316 functions) holds
  data, accounting engine, all 14 pages and AI calls. Others: keyboard navigation engine (line 13732, 20 KB),
  server-sync layer (line 14211, 7 KB), and four small helper blocks.
* **Pages (14):** dashboard, transactions, inventory, clients, lookup, bill lookup, receivables, payables,
  aging, ledger, statements, expenses, monthly, settings.
* **Features:** sales/returns, purchases with weighted-average cost, supplier payables, stock adjustments,
  manual journals + reversal, opening balances, trial balance, general ledger, P&L, balance sheet,
  AR/AP aging, "Bill from Text" parser, XLSX export, automatic 9 PM backup download, AI business insights.
* **UI size:** about 96 modal blocks, 35 tables, 127 buttons, 174 inline `onclick` handlers.
* **Data:** about 21 `ms2_*` keys in the browser's `localStorage`, mirrored to the server's `data.json`.

## 3. Problems found (most serious first)

### A. Original server is unsafe on any network — **verified by running it**
* `GET /data.json` → **200** (all sales, clients, payments downloadable by anyone). Same for `/server.js`, `/README.txt`, `/backups/*`.
* `POST /api/data` with no login → **accepted**; any visitor can overwrite your data.
* `Access-Control-Allow-Origin: *`, and the server listens on all interfaces.
* The app itself has no login at all (no login/password code found).
* A corrupt `data.json` with no backup made it start from an empty dataset (the next save would overwrite the broken file).
* Oversized uploads were dropped without an error message.
**Fixed in the new `server.js`** (section 4). Do **not** put the original `server.js` on a public server.

### B. AI buttons cannot work on your own server
Two places call `https://api.anthropic.com/v1/messages` straight from the browser with **no API key** in the code.
That only works inside Claude's own environment. Elsewhere it fails (blocked by the browser or rejected for no key).
Putting a key in the HTML would expose it to every visitor. **Fixed**: the server now forwards the call and adds the key.
The model name `claude-sonnet-4-6` is hard-coded in the HTML; if your key cannot use it, set `ANTHROPIC_MODEL`.

### C. Needs internet at run time
Chart.js 4.4.1 (cdnjs), xlsx-js-style 1.2.0 (jsdelivr) and Google Fonts "Inter". No integrity hashes (SRI), so a
compromised CDN could inject code into a page that holds business data. Offline = no charts, no Excel export.

### D. Storage limits
The browser's `localStorage` (about 5 MB per site) is the working copy; the server gets a full snapshot on every save.
Large history will hit the browser limit. Conflict handling is whole-key last-writer-wins with a revision check,
which suits one user at a time, not several staff editing together. A JSON file is also not a database.

### E. Code-quality risks
* 171 `innerHTML` assignments. Escape helpers (`_esc`, `_escAttr`) exist, but I did **not** audit every site.
* One 416 KB script in one global scope, 174 inline handlers: hard to test and to change safely.
* Tests exist but I **could not run them** (no network here to install `jsdom`). Run `npm install && npm test` once on your PC.

## 4. What this package changes (the HTML is byte-identical to yours)
`server.js` v2 — same `/api/data`, `/api/ping` behaviour and `data.json` format:
serves only the app page · optional login, and **refuses to start on a network address without one** ·
login lockout after 10 failures · API key kept on the server (`/anthropic/v1/messages`) ·
no wildcard CORS · settings by environment variable · data in `./data` (existing `data.json` auto-migrated) ·
gzip (2.26 MB → 1.30 MB over the wire) · clear 413 on oversized uploads · refuses to start on unreadable data instead of wiping it.
Tested live: all of the above (see the list in the chat reply). Not tested: a real browser session, HTTPS proxy setups, a real Anthropic call (no key/network here).

## 5. Suggested next steps (your call)
1. Deploy with the new server + password + HTTPS (see `DEPLOY.md`). Back up `DATA_DIR`.
2. If staff will use it: per-user logins/roles, and move storage from JSON file to SQLite.
3. Bundle Chart.js / xlsx / the font locally (works offline, removes CDN risk).
4. Split the HTML into `index.html` + `app.js` + `styles.css` + `bg.webp`: smaller first load, background cached
   separately, easier edits. This conflicts with the "single HTML file" rule at the top of the file, so only if you want it.
5. Audit the 171 `innerHTML` sites, then run the test suite on every change.
