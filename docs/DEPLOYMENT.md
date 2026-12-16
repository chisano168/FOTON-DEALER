# Deployment Guide

> **Easiest option:** a free Oracle Cloud server with a one-command installer. See [DEPLOY_ORACLE_FREE.md](DEPLOY_ORACLE_FREE.md). This page covers on-premises and custom setups.

One Node.js process serves both the web application and the API on a single port (default **8080**). PostgreSQL listens only on the local machine.

```
 Browsers ──► (optional HTTPS proxy / tunnel) ──► Node.js :8080 ──► PostgreSQL 127.0.0.1:5432
```

## Security rules for every deployment

- **Never expose PostgreSQL (5432) or any admin port to the internet.** Keep `listen_addresses = 'localhost'` in `postgresql.conf`.
- Expose only port 8080 on the LAN, or only the HTTPS proxy/tunnel for remote access.
- Use HTTPS for any access from outside the office network, and set `COOKIE_SECURE=true`.
- Keep the operating system, Node.js and PostgreSQL updated.

## Option A: Office LAN only (simplest)

1. Give the server a fixed IP (e.g. `192.168.1.50`).
2. Allow inbound TCP 8080 from the LAN only:
   - Ubuntu: `sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp`
   - Windows: Windows Defender Firewall → Inbound Rules → New Rule → Port 8080 → *Private* profile only.
3. Users open `http://192.168.1.50:8080`.

Plain HTTP is acceptable only inside a trusted LAN. Keep `COOKIE_SECURE=false` in that case, or logins will not stick.

## Option B: Dealers connect over the internet

Dealers in other locations need an HTTPS address. Free options, from most to least robust:

| Option | Cost | Notes |
|---|---|---|
| **Cloudflare Tunnel with a named tunnel** (your own domain on a free Cloudflare account) | Free (a domain costs ~฿400/year) | Stable hostname, automatic HTTPS, no open inbound ports. Recommended |
| **Caddy reverse proxy** with port 443 forwarded on the router | Free | Needs a public IP and a domain; Caddy obtains Let's Encrypt certificates automatically |
| **Cloudflare Quick Tunnel** (`cloudflared tunnel --url http://localhost:8080`) | Free | **Testing and demos only.** The random `trycloudflare.com` address changes on every restart, there is no uptime guarantee, and Cloudflare may rate-limit it. Do not give it to dealers as the permanent address |

None of these free options comes with a guaranteed availability (SLA). If the server PC is switched off or loses internet, the system is unavailable. For business-critical use, put the server on a UPS and a reliable connection.

### Named Cloudflare Tunnel (summary)

```bash
cloudflared tunnel login
cloudflared tunnel create foton-service
cloudflared tunnel route dns foton-service service.example.com
# ~/.cloudflared/config.yml
#   tunnel: foton-service
#   credentials-file: /home/<user>/.cloudflared/<tunnel-id>.json
#   ingress:
#     - hostname: service.example.com
#       service: http://localhost:8080
#     - service: http_status:404
sudo cloudflared service install
```

Then set the following in `server/.env` and restart:
```
COOKIE_SECURE=true
TRUST_PROXY=true
```

### Caddy (summary)

`/etc/caddy/Caddyfile`:
```
service.example.com {
    reverse_proxy 127.0.0.1:8080
}
```
Set `COOKIE_SECURE=true` and `TRUST_PROXY=true`.

`TRUST_PROXY=true` makes the server read the client IP from `X-Forwarded-For`, which rate limiting and the audit log depend on. Enable it **only** when a proxy or tunnel on the same host is the sole way in. Otherwise clients could forge their IP.

## Start automatically and restart on failure

### Linux (systemd)

`/etc/systemd/system/foton-service.service`:
```ini
[Unit]
Description=SENTINEL Aftersales Command
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=foton
WorkingDirectory=/opt/foton-service-command/server
Environment=NODE_ENV=production
ExecStart=/usr/bin/node dist/src/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```
```bash
sudo systemctl daemon-reload
sudo systemctl enable --now foton-service
journalctl -u foton-service -f        # logs
```

### Windows

Use the free **NSSM** service wrapper:
```
nssm install FotonService "C:\Program Files\nodejs\node.exe" "dist\src\index.js"
nssm set FotonService AppDirectory C:\foton-service-command\server
nssm set FotonService AppEnvironmentExtra NODE_ENV=production
nssm start FotonService
```
Set the PostgreSQL service to *Automatic* as well. Disable sleep or hibernation on the server PC.

## Updating to a new version

```bash
# 1. Take a backup first (Admin → Backups, or wait for the nightly one)
git pull
npm install
npm run db:migrate
npm run build
sudo systemctl restart foton-service      # or: nssm restart FotonService
```

## Scheduled jobs

These run inside the server process when `SCHEDULER_ENABLED=true`. All times are Asia/Bangkok.

| Job | Default schedule | Configurable in |
|---|---|---|
| Alert engine (aging, parts, QC, follow-up escalation) | Every 15 minutes + 00:01 | — |
| Database and file backups, retention pruning | Daily 02:15, keep 14 days | Admin → Settings |
| Official model catalog sync (preview only, never auto-applied) | Mondays 03:30 | Admin → Settings |

If more than one server process runs (not recommended), enable the scheduler on only one of them.

## Outbound internet access

The server needs outbound HTTPS only for the official model catalog sync (`www.cpfoton.co.th`). Everything else works offline on the LAN.

If the server can reach the internet **only through a corporate HTTP proxy**, set `HTTPS_PROXY=http://proxy:port` **and** `NODE_USE_ENV_PROXY=1` (Node.js 22.21+/24) in the service environment, because Node's built-in `fetch` ignores proxy variables otherwise. A server with direct internet access does not need either setting.

## Health and monitoring

- `GET /api/health` returns `{ ok: true }` when the server and database are reachable.
- Admin → Backups shows the last backup result. Admin → Audit shows recent administrative changes.
