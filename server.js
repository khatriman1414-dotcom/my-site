#!/usr/bin/env node
/*
 * MERO SHOP — persistence server  (v2, deployable)
 * ─────────────────────────────────────────────────────────────────
 * Same /api/data, /api/ping behaviour and data.json format as v1, so
 * existing data and every MERO_SHOP_*.html build keep working.
 *
 * What changed vs v1 (see ANALYSIS.md):
 *   1. Serves ONLY the app HTML. v1 served every file in the folder,
 *      including data.json, server.js and backups.
 *   2. Optional login (HTTP Basic) via MERO_PASSWORD. Refuses to start
 *      on a non-local address without one.
 *   3. Anthropic API key stays on the server. The browser calls
 *      /anthropic/v1/messages, this server adds the key and forwards.
 *   4. No wildcard CORS. Same-origin only.
 *   5. Settings come from environment variables (PORT, HOST, DATA_DIR…).
 *   6. Data lives in ./data (or DATA_DIR), outside anything that is served.
 *
 * No npm install needed — only Node's built-in modules.
 * Start:  node server.js     (see DEPLOY.md for production settings)
 * ─────────────────────────────────────────────────────────────────
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

// ── Settings (environment variables) ────────────────────────────────
const PORT = Number(process.env.PORT || 8420);
const HOST = process.env.HOST || '127.0.0.1';          // 0.0.0.0 = reachable from network
const APP_DIR = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(APP_DIR, 'data'));
const APP_FILE = process.env.APP_FILE || '';           // optional: force one HTML file name
const AUTH_USER = process.env.MERO_USER || 'mero';
const AUTH_PASS = process.env.MERO_PASSWORD || '';
const ANTHROPIC_KEY = process.env.ANTHROPIC_API_KEY || '';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL || ''; // optional: override model the HTML asks for
const TRUST_PROXY = process.env.TRUST_PROXY === '1';    // 1 when behind Caddy/nginx/IIS: use X-Forwarded-For for lockout
const MAX_DATA_BODY = 50 * 1024 * 1024;
const MAX_AI_BODY = 512 * 1024;

const DATA_FILE = path.join(DATA_DIR, 'data.json');
const DATA_TMP = path.join(DATA_DIR, 'data.json.tmp');
const DATA_BAK = path.join(DATA_DIR, 'data.json.bak');

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];
if (!LOOPBACK.includes(HOST) && !AUTH_PASS && process.env.MERO_ALLOW_NO_AUTH !== '1') {
  console.error('REFUSING TO START: HOST=' + HOST + ' is reachable from the network but MERO_PASSWORD is not set.');
  console.error('Anyone who can reach this port could read and overwrite all business data.');
  console.error('Set MERO_PASSWORD (and serve over HTTPS), or set MERO_ALLOW_NO_AUTH=1 to override on a trusted private network.');
  process.exit(1);
}

// ── Data store ──────────────────────────────────────────────────────
fs.mkdirSync(DATA_DIR, { recursive: true });

// One-time migration from v1 layout (data.json next to server.js).
if (!fs.existsSync(DATA_FILE) && fs.existsSync(path.join(APP_DIR, 'data.json'))) {
  try {
    fs.copyFileSync(path.join(APP_DIR, 'data.json'), DATA_FILE);
    if (fs.existsSync(path.join(APP_DIR, 'data.json.bak'))) {
      fs.copyFileSync(path.join(APP_DIR, 'data.json.bak'), DATA_BAK);
    }
    console.log('Migrated existing data.json into ' + DATA_DIR + ' (old copy left untouched).');
  } catch (e) { console.error('Migration failed:', e.message); }
}

const EMPTY_DATA = {
  ms2_transactions: '[]',
  ms2_stock: '[]',
  ms2_payments: '[]',
  ms2_clients: '[]',
  ms2_balances: '[]',
  ms2_settings: '{}',
  ms2_saved: '',
  ms2_trash: '[]',
  ms2_page: 'dashboard',
  ms2_api_base: '',
  ms2_purchases: '[]',
  ms2_purchase_returns: '[]',
  ms2_supplier_payments: '[]',
  ms2_party_opening: '[]',
  ms2_inv_adjustments: '[]',
  ms2_manual_journal: '[]',
  _rev: 0,
  _updated: null
};

function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      fs.writeFileSync(DATA_FILE, JSON.stringify(EMPTY_DATA, null, 2));
      console.log('Created new data.json (first run).');
      return { ...EMPTY_DATA };
    }
    return { ...EMPTY_DATA, ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
  } catch (e) {
    console.error('data.json was unreadable/corrupt:', e.message);
    if (fs.existsSync(DATA_BAK)) {
      console.log('Attempting recovery from data.json.bak ...');
      try { return { ...EMPTY_DATA, ...JSON.parse(fs.readFileSync(DATA_BAK, 'utf8')) }; }
      catch (e2) { console.error('Backup also unreadable:', e2.message); }
    }
    // Do NOT continue silently: the next save would overwrite the broken file.
    console.error('Cannot load data. Fix or restore ' + DATA_FILE + ' and start again.');
    process.exit(1);
  }
}

// Atomic write: temp file, rolling .bak of the previous good state, rename.
function saveData(d) {
  d._updated = new Date().toISOString();
  const json = JSON.stringify(d, null, 2);
  if (fs.existsSync(DATA_FILE)) { try { fs.copyFileSync(DATA_FILE, DATA_BAK); } catch (e) { /* non-fatal */ } }
  fs.writeFileSync(DATA_TMP, json);
  fs.renameSync(DATA_TMP, DATA_FILE);
}

let data = loadData();
let writeChain = Promise.resolve();
function queueSave(d) {
  writeChain = writeChain.then(() => saveData(d));
  return writeChain;
}

// ── Helpers ─────────────────────────────────────────────────────────
function secureHeaders(extra) {
  return Object.assign({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer'
  }, extra || {});
}
function sendJson(res, status, body) {
  const out = JSON.stringify(body);
  res.writeHead(status, secureHeaders({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }));
  res.end(out);
}
function sendText(res, status, text, extra) {
  res.writeHead(status, secureHeaders(Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, extra || {})));
  res.end(text);
}
function readBody(req, limit, cb) {
  let size = 0; const chunks = []; let done = false;
  req.on('data', c => {
    if (done) return;
    size += c.length;
    if (size > limit) { done = true; cb(new Error('too large')); req.resume(); return; }
    chunks.push(c);
  });
  req.on('end', () => { if (!done) { done = true; cb(null, Buffer.concat(chunks).toString('utf8')); } });
  req.on('error', e => { if (!done) { done = true; cb(e); } });
}

// ── Login (HTTP Basic) ──────────────────────────────────────────────
function safeEq(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
const failures = new Map(); // ip -> {n, t}
const LOCK_MS = 15 * 60 * 1000;
function checkAuth(req, res) {
  if (!AUTH_PASS) return true;
  let ip = req.socket.remoteAddress || '?';
  if (TRUST_PROXY && req.headers['x-forwarded-for']) ip = String(req.headers['x-forwarded-for']).split(',')[0].trim();
  const f = failures.get(ip);
  if (f && f.n >= 10 && Date.now() - f.t < LOCK_MS) {
    sendText(res, 429, 'Too many failed logins. Try again later.', { 'Retry-After': '900' });
    return false;
  }
  const h = req.headers.authorization || '';
  if (h.startsWith('Basic ')) {
    const dec = Buffer.from(h.slice(6), 'base64').toString('utf8');
    const i = dec.indexOf(':');
    if (i >= 0) {
      const okUser = safeEq(dec.slice(0, i), AUTH_USER);
      const okPass = safeEq(dec.slice(i + 1), AUTH_PASS);
      if (okUser && okPass) { failures.delete(ip); return true; }
    }
    const n = f && Date.now() - f.t < LOCK_MS ? f.n + 1 : 1;
    failures.set(ip, { n, t: Date.now() });
  }
  sendText(res, 401, 'Login required', { 'WWW-Authenticate': 'Basic realm="MERO SHOP", charset="UTF-8"' });
  return false;
}

// ── Serve the app HTML (only this file) ─────────────────────────────
let appCache = { file: null, mtime: 0, raw: null, gz: null };
function findAppHtml() {
  if (APP_FILE) {
    const p = path.join(APP_DIR, path.basename(APP_FILE));
    return fs.existsSync(p) ? p : null;
  }
  const list = fs.readdirSync(APP_DIR)
    .filter(f => f.toLowerCase().endsWith('.html'))
    .map(f => ({ f, m: fs.statSync(path.join(APP_DIR, f)).mtimeMs }))
    .sort((a, b) => b.m - a.m);
  return list.length ? path.join(APP_DIR, list[0].f) : null;
}
function loadApp() {
  const file = findAppHtml();
  if (!file) return null;
  const mtime = fs.statSync(file).mtimeMs;
  if (appCache.file === file && appCache.mtime === mtime) return appCache;
  let html = fs.readFileSync(file, 'utf8');
  // Point the app's AI calls at this server, so the API key never reaches the browser.
  const inject = '<script>window.MS_CONFIG=window.MS_CONFIG||{};window.MS_CONFIG.apiBase="/anthropic";</script>';
  html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + inject) : inject + html;
  const raw = Buffer.from(html, 'utf8');
  appCache = { file, mtime, raw, gz: zlib.gzipSync(raw, { level: 6 }) };
  return appCache;
}
function serveApp(req, res) {
  const app = loadApp();
  if (!app) return sendText(res, 404, 'No MERO_SHOP_*.html file found next to server.js.');
  const wantsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const headers = secureHeaders({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Vary': 'Accept-Encoding'
  });
  if (wantsGzip) headers['Content-Encoding'] = 'gzip';
  res.writeHead(200, headers);
  res.end(wantsGzip ? app.gz : app.raw);
}

// ── Anthropic proxy (key stays on the server) ───────────────────────
function proxyAnthropic(req, res) {
  if (req.method !== 'POST') return sendText(res, 405, 'POST only');
  if (!ANTHROPIC_KEY) {
    return sendJson(res, 200, { content: [{ type: 'text', text: 'AI features are not configured on this server. Set ANTHROPIC_API_KEY and restart.' }] });
  }
  readBody(req, MAX_AI_BODY, (err, body) => {
    if (err) return sendJson(res, 413, { error: 'request too large' });
    let j;
    try { j = JSON.parse(body); } catch (e) { return sendJson(res, 400, { error: 'invalid JSON' }); }
    const payload = JSON.stringify({
      model: ANTHROPIC_MODEL || j.model,
      max_tokens: Math.min(Number(j.max_tokens) || 1000, 2000),
      messages: j.messages,
      ...(j.system ? { system: j.system } : {})
    });
    const up = https.request({
      hostname: 'api.anthropic.com', path: '/v1/messages', method: 'POST', timeout: 60000,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        'x-api-key': ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01'
      }
    }, r => {
      const parts = [];
      r.on('data', c => parts.push(c));
      r.on('end', () => {
        res.writeHead(r.statusCode || 502, secureHeaders({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }));
        res.end(Buffer.concat(parts));
      });
    });
    up.on('timeout', () => up.destroy(new Error('upstream timeout')));
    up.on('error', e => { if (!res.headersSent) sendJson(res, 502, { error: 'AI upstream error: ' + e.message }); });
    up.end(payload);
  });
}

// ── Routes ──────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { return sendText(res, 400, 'Bad request'); }
  const p = url.pathname;

  if (p === '/healthz') return sendJson(res, 200, { ok: true });   // no data, no login: for uptime checks
  if (!checkAuth(req, res)) return;

  if (p === '/' || p === '/index.html') return req.method === 'GET' || req.method === 'HEAD' ? serveApp(req, res) : sendText(res, 405, 'Method not allowed');

  if (p === '/anthropic/v1/messages') return proxyAnthropic(req, res);

  if (p === '/api/ping' && req.method === 'GET') return sendJson(res, 200, { ok: true, rev: data._rev, updated: data._updated });

  if (p === '/api/data' && req.method === 'GET') return sendJson(res, 200, data);

  if (p === '/api/data' && req.method === 'POST') {
    return readBody(req, MAX_DATA_BODY, (err, body) => {
      if (err) return sendJson(res, 413, { ok: false, error: 'payload too large' });
      try {
        const incoming = JSON.parse(body || '{}');
        const clientRev = Number.isFinite(Number(incoming._clientRev)) ? Number(incoming._clientRev) : 0;
        // Optimistic concurrency: a client older than the server must pull first.
        if (clientRev < data._rev) return sendJson(res, 409, { conflict: true, server: data });
        const merged = { ...data, ...incoming };
        delete merged._clientRev;
        merged._rev = (data._rev || 0) + 1;
        data = merged;
        queueSave(data)
          .then(() => sendJson(res, 200, { ok: true, _rev: data._rev, _updated: data._updated }))
          .catch(e => sendJson(res, 500, { ok: false, error: e.message }));
      } catch (e) {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON: ' + e.message });
      }
    });
  }

  // Everything else (data.json, server.js, backups, README…) is deliberately NOT served.
  sendText(res, 404, 'Not found');
});

// ── Daily 9 PM backup (works with no browser open) ──────────────────
function dailyBackup() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const d = new Date(); d.setHours(21, 0, 0, 0);
    if (d.getTime() > Date.now()) d.setDate(d.getDate() - 1);
    const pad = n => String(n).padStart(2, '0');
    const dir = path.join(DATA_DIR, 'backups');
    const target = path.join(dir, 'data-' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + '.json');
    if (fs.existsSync(target)) return;
    if (!(data && data._rev > 0)) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(DATA_FILE, target);
    const files = fs.readdirSync(dir).filter(f => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    files.slice(0, Math.max(0, files.length - 30)).forEach(f => { try { fs.unlinkSync(path.join(dir, f)); } catch (e) { /* ignore */ } });
    console.log('Daily backup saved: ' + target);
  } catch (e) { console.error('Daily backup failed:', e.message); }
}
setTimeout(dailyBackup, 3000);
setInterval(dailyBackup, 10 * 60 * 1000);

server.listen(PORT, HOST, () => {
  console.log('─────────────────────────────────────────────────');
  console.log(' MERO SHOP server running');
  console.log(' Open:        http://' + (HOST === '0.0.0.0' ? 'localhost' : HOST) + ':' + PORT + '/');
  console.log(' Data folder: ' + DATA_DIR);
  console.log(' Revision:    ' + data._rev);
  console.log(' Login:       ' + (AUTH_PASS ? 'ON (user "' + AUTH_USER + '")' : 'off (local use only)'));
  console.log(' AI proxy:    ' + (ANTHROPIC_KEY ? 'ON' : 'off (set ANTHROPIC_API_KEY to enable)'));
  console.log('─────────────────────────────────────────────────');
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') {
    console.error('Port ' + PORT + ' is already in use. The server may already be running — open http://localhost:' + PORT + '/');
  } else {
    console.error('Server error:', e.message);
  }
  process.exit(1);
});

function shutdown() {
  console.log('Shutting down — flushing last save...');
  writeChain.finally(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
