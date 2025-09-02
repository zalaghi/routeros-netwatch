# RouterOS Netwatch → Cloudflare Workers Uptime Dashboard (with Telegram alerts)

A lightweight status / uptime dashboard powered by **Cloudflare Workers + KV**, fed directly by **MikroTik RouterOS Netwatch** webhooks.

**Features**

- 🔐 Admin-only dashboard (simple secret gate; not public)
- 🌓 Dark/Light theme toggle (dark by default)
- 🔎 Live filter + status filter (refreshes every 5s; UI state persists)
- 🧭 Sorting (router/host/status/changed) + **grouped by router** (auto-expand if any host is **DOWN**)
- 🗑️ Per-host delete and **bulk delete** by router
- 🤖 Optional Telegram alerts on DOWN/UP
- 🕒 Optional cron to mark **stale** targets (no updates for 15 min)

> This repo uses a **single shared secret** for all routers (`ROUTER_SHARED_SECRET`) and an **admin secret** for the dashboard (`ADMIN_SECRET`).

---

## Demo (local)

- Login page → `http://127.0.0.1:8787/`
- Dashboard → `http://127.0.0.1:8787/dashboard`

> Replace with your Worker URL in production, e.g. `https://routeros-netwatch.example.workers.dev/`.

---

## How it works

1. Each RouterOS device runs Netwatch (up/down scripts).
2. On each state change, RouterOS calls the Worker `/hook` with:
   - `router` (auto from identity)
   - `host`, `status` (up/down), `comment` (optional)
   - `secret` = `ROUTER_SHARED_SECRET`
3. Worker stores each `(router, host)` record in **Cloudflare KV** under `target:<router>:<host>`.
4. Admin logs in with `ADMIN_SECRET` and sees a grouped, sortable dashboard.
5. On transitions, optional **Telegram** messages are sent.

---

## Quick Start

### 1) Prereqs
- Node 18+ (or 20+)
- Cloudflare account with Workers enabled
- `wrangler` CLI:
  ```bash
  npm i -g wrangler@latest
  ```

### 2) Create KV namespace
```bash
wrangler kv namespace create STATUS_KV
# Copy the "id" into wrangler.toml
```

### 3) Configure secrets
```bash
wrangler secret put ADMIN_SECRET
wrangler secret put ROUTER_SHARED_SECRET
# Optional:
wrangler secret put TELEGRAM_BOT_TOKEN
wrangler secret put TELEGRAM_CHAT_ID
```

### 4) Deploy
```bash
wrangler deploy
```

---

## RouterOS: Netwatch template

Replace `YOUR_SHARED_SECRET` with your Cloudflare **ROUTER_SHARED_SECRET**.  
Replace `https://routeros-netwatch.example.workers.dev` with **your** Worker URL.

**Netwatch → Up script**
```routeros
:local router [/system identity get name];
:local secret "YOUR_SHARED_SECRET";
:local host "$host";
:local comment "$comment";

/tool fetch url="https://routeros-netwatch.example.workers.dev/hook?router=$router&secret=$secret&host=$host&status=up&comment=$comment" keep-result=no;
```

**Netwatch → Down script**
```routeros
:local router [/system identity get name];
:local secret "YOUR_SHARED_SECRET";
:local host "$host";
:local comment "$comment";

/tool fetch url="https://routeros-netwatch.example.workers.dev/hook?router=$router&secret=$secret&host=$host&status=down&comment=$comment" keep-result=no;
```

> Netwatch “Host” is the gateway/IP you’re monitoring.  
> Optional: set “Comment” in Netwatch to label the target (e.g., `WAN ping`).

---

## Config

### `wrangler.toml` (sample)
- Update `name`, `compatibility_date`, and KV `id`.  
- Cron is optional (marks stale after 15 min).

### Secrets
- `ADMIN_SECRET`: password for UI/API access.
- `ROUTER_SHARED_SECRET`: shared secret all routers use to call `/hook`.
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` (optional): notifications.

---

## API (admin)

- `GET /api/state?secret=ADMIN_SECRET` → returns `{ targets: [...] }`
- `GET /api/delete?secret=ADMIN_SECRET&router=R&host=H` → delete entry
- `GET /api/delete-prefix?secret=ADMIN_SECRET&prefix=target:R:` → bulk delete by router
- `GET /api/mt-template?secret=ADMIN_SECRET` → returns RouterOS template text
- `GET /_cron` (invoked by Cloudflare cron trigger) → mark stale

## Webhook (routers)
- `GET /hook?router=R&secret=ROUTER_SHARED_SECRET&host=H&status=up|down&comment=...`

---

## CI: Deploy from GitHub (optional)

This repo includes `.github/workflows/deploy.yml`.  
Create a **Cloudflare API token** with “Edit Workers” and add as a repo secret:

- GitHub → Settings → Secrets and variables → Actions → **New repository secret**
  - `CF_API_TOKEN`: `<your_api_token>`

Then pushes to `main` will deploy automatically.

---

## Troubleshooting

- **Dashboard asks for login repeatedly / buttons dead**
  - Ensure `ADMIN_SECRET` matches what you enter on `/`.
  - DevTools Console → run:
    ```js
    fetch('/api/state?secret='+encodeURIComponent(localStorage.getItem('adminSecret'))).then(r=>r.status)
    ```
    - `401` → reset secret: `wrangler secret put ADMIN_SECRET` + redeploy.

- **Empty dashboard**
  - KV binding wrong or no data yet.
  - Verify `wrangler.toml` `[[kv_namespaces]]` `id` matches your namespace.
  - Send a test hook:
    ```bash
    curl "https://routeros-netwatch.example.workers.dev/hook?router=test&secret=YOUR_SHARED_SECRET&host=1.1.1.1&status=up&comment=ping"
    ```

- **ENETUNREACH during `wrangler deploy`**
  - Force IPv4: `export NODE_OPTIONS=--dns-result-order=ipv4first`
  - Or switch networks / VPN / update `wrangler`.

---

## License
[MIT](LICENSE)
