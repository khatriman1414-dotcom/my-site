# Deploy MERO SHOP on another server

You need: Node.js 18+ (LTS). Nothing else. No `npm install` to run the app.
Works on Windows Server, Linux, macOS.

## 1. Copy these files to the server (one folder)
`server.js` + `MERO_SHOP_Fresh_Inventory.html` (+ `start-*.bat/.command` if you like).
Your existing `data.json` can sit next to `server.js`; it is copied into `./data/` on first start
(the old file is left untouched).

## 2. Set environment variables, then start
Minimum for a server other people can reach:

| Variable | Meaning |
|---|---|
| `HOST=0.0.0.0` | listen on the network (default is `127.0.0.1` = this machine only) |
| `MERO_PASSWORD=...` | **required** when HOST is not local; the server refuses to start without it |
| `MERO_USER=mero` | login name (default `mero`) |
| `PORT=8420` | port |
| `DATA_DIR=D:\mero-data` | where data.json + backups live (put it somewhere you back up) |
| `TRUST_PROXY=1` | set when behind Caddy / nginx / IIS |
| `ANTHROPIC_API_KEY=...` | turns on the AI buttons; the key never goes to the browser |
| `ANTHROPIC_MODEL=...` | optional: model to use instead of the one hard-coded in the HTML |

Windows (PowerShell):
```
$env:HOST="0.0.0.0"; $env:MERO_PASSWORD="long-random-password"; $env:TRUST_PROXY="1"
node server.js
```
Linux:
```
HOST=0.0.0.0 MERO_PASSWORD='long-random-password' TRUST_PROXY=1 node server.js
```

## 3. HTTPS is mandatory
The login is HTTP Basic: without HTTPS the password travels in clear text.
Easiest: put Caddy in front (automatic certificates). `Caddyfile`:
```
shop.yourdomain.com {
    reverse_proxy 127.0.0.1:8420
}
```
Then run MERO SHOP with `HOST=127.0.0.1` (only Caddy can reach it) and `TRUST_PROXY=1`.
IIS works too (URL Rewrite + Application Request Routing → reverse proxy to 127.0.0.1:8420).

## 4. Keep it running
* Windows: NSSM (`nssm install MeroShop "C:\Program Files\nodejs\node.exe" server.js`, set the env vars in the service)
  or Task Scheduler "at startup".
* Linux: a systemd service with `Environment=` lines and `Restart=always`.
* Docker: `docker build -t mero . && docker run -d -p 8420:8420 -v mero-data:/data -e MERO_PASSWORD=... mero`

## 5. Back up
Copy the whole `DATA_DIR` folder (data.json, data.json.bak, backups/) off the server regularly.
Daily copies (newest 30) are made automatically after 9 PM while the server is running.

## 6. Updating the app
Drop the new `MERO_SHOP_*.html` next to `server.js`; the newest one is served automatically
(or pin one with `APP_FILE=MERO_SHOP_xxx.html`). Hard-refresh the browser once.

## Health check
`GET /healthz` returns `{"ok":true}` with no login and no data (for uptime monitors).
