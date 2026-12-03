# MERO SHOP — Shared Local Storage Setup

## What changed

Previously, every downloaded copy of this app (`Application.html`,
`Application (1).html`, `Application (2).html`, etc.) stored its data in
the browser's `localStorage`, which is tied to the exact file path. Two
different files — even sitting in the same folder — get separate,
isolated storage. That's a browser rule, not something any code inside
the HTML file can override.

This folder fixes that by adding a tiny local server. All future
versions of the app now read and write one shared file, `data.json`,
in this folder — regardless of which `.html` filename you happen to
have open.

## One-time setup

1. Install Node.js if you don't have it: https://nodejs.org (choose the
   LTS version, takes about a minute).
2. Keep everything in **one folder** — this one. Every new version I
   send you should be dropped into this same folder (it can replace or
   sit alongside the old `.html` file; the filename doesn't matter).

## Every time you want to use the app

1. Double-click `start-mac.command` (Mac) or `start-windows.bat`
   (Windows). A terminal window opens and stays open — that's the
   server running. Leave it open while you use the app.
2. Open your browser and go to: **http://localhost:8420/**
3. Use the app normally. Every Save also writes to `data.json` in this
   folder, in addition to the browser's own local cache.
4. When you're done, you can close the browser tab. To stop the server,
   close the terminal window (or press Ctrl+C in it).

## How a new version stays in sync

- Drop the new `.html` file into this same folder.
- With the server running, `http://localhost:8420/` always serves the
  **newest** `.html` file in the folder automatically — you don't need
  to rename anything or update a link.
- The new version reads `data.json` on load, so it immediately has
  every transaction, client, payment, and setting you saved in any
  previous version.

## What if I open the .html file directly (double-click it, not via localhost)?

It still works — it just falls back to browser-only `localStorage`,
exactly like before, with no server sync. This is intentional and safe:
if the server isn't running, the app doesn't hang or error, it just
behaves as a normal standalone file. To get shared-storage behavior,
the server needs to be running and you need to open it via
`http://localhost:8420/`, not by double-clicking the HTML file.

## If two versions are open at once and both save

The server keeps one authoritative copy. If two tabs/versions save
within moments of each other, the second save is checked against what
the server already has; if the server moved ahead in the meantime, that
second client automatically pulls the newer data in first (you'll see a
small "Synced with newer data" notice) rather than silently overwriting
someone else's save.

## Files in this folder

- `server.js` — the local server. Don't need to edit this.
- `data.json` — created automatically on first run. This is your real,
  shared data. Back this up occasionally (it's just a plain JSON file,
  easy to copy).
- `data.json.bak` — automatic rolling backup of the previous save, used
  for recovery if `data.json` ever gets corrupted.
- `start-mac.command` / `start-windows.bat` — double-click to start.
- Any `MERO_SHOP_*.html` file — the app itself. Drop new versions here.

## Troubleshooting

**"Port 8420 is already in use"** — the server is probably already
running in another window. Just open http://localhost:8420/ directly.

**Browser shows an old version after I added a new .html file** — hard
refresh the page (Ctrl+Shift+R / Cmd+Shift+R) to make sure the browser
isn't using a cached copy of the page itself (this is separate from the
data, which is always fresh).

**I want to go back to the plain file, no server** — just double-click
the `.html` file directly instead of using localhost. Your data.json
data won't follow it into that mode; that mode uses the browser's own
localStorage as before.

AUTOMATIC DAILY BACKUP (9 PM)
- While the app is open, it downloads a full backup file by itself every
  day at 9 PM (or the next time you open it if 9 PM was missed). Check your
  Downloads folder for MERO-SHOP-BACKUP-....json. A small countdown at the
  bottom-right shows the time left. Switch on/off in Settings > Backup.
- If you use start-windows.bat / start-mac.command, the server also keeps
  daily copies of data.json in the "backups" folder (newest 30).
- Keep copies of these files somewhere safe (USB / cloud). Clearing browser
  data deletes browser storage but NOT these files.

BILL FROM TEXT
- Click "Bill from Text", paste the bill text (example: "Bill number = 105",
  "Customer name = Ram", "Item number = EVER 1, Quantity = 5, Rate = 120"), check the preview, press Ctrl+Enter.
- Only bill no, customer, item, qty and rate are needed; the rest is
  calculated automatically. The system learns your corrections.

