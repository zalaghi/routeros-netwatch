export interface Env {
  STATUS_KV: KVNamespace;

  ADMIN_SECRET: string;          // UI/UI API secret
  ROUTER_SHARED_SECRET: string;  // one shared secret for ALL routers

  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}

type Status = "up" | "down" | "stale";
type TargetRecord = {
  router: string;
  host: string;
  comment?: string;
  status: Status;
  lastChange: number;
  lastSeen: number;
  history?: { ts: number; status: Status }[];
};

async function notifyTelegram(env: Env, text: string) {
  try {
    if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
    const url = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML" }),
    });
  } catch {}
}

async function upsertTarget(env: Env, rec: TargetRecord, limitHistory = 50) {
  const key = `target:${rec.router}:${rec.host}`;
  const existing = (await env.STATUS_KV.get(key, { type: "json" })) as TargetRecord | null;
  const now = Date.now();
  const history = existing?.history ?? [];
  const statusChanged = existing?.status !== rec.status;
  const newRec: TargetRecord = {
    router: rec.router,
    host: rec.host,
    comment: rec.comment ?? existing?.comment,
    status: rec.status,
    lastSeen: now,
    lastChange: statusChanged ? now : existing?.lastChange ?? now,
    history: [...history, { ts: now, status: rec.status }].slice(-limitHistory),
  };
  await env.STATUS_KV.put(key, JSON.stringify(newRec));
  return { statusChanged, newRec };
}

/* ---------------- PAGES (front-end JS is plain JavaScript) ----------------- */
function loginHTML() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>RouterOS Netwatch Status – Login</title>
<style>
  :root{--bg:#0b0d12;--fg:#e8edf2;--muted:#94a3b8;--card:#12161e;--border:#1f2937;--accent:#6366f1}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);min-height:100vh;display:grid;place-items:center;font:14px/1.45 system-ui,Segoe UI,Roboto}
  .card{width:min(420px,92vw);background:var(--card);border:1px solid var(--border);border-radius:14px;padding:16px}
  .title{font-weight:800;margin:0 0 6px;font-size:18px}
  .muted{color:var(--muted);margin:0 0 10px;font-size:13px}
  input,button{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);font-size:14px}
  input{background:#0b0d12;color:var(--fg)}
  button{margin-top:10px;background:var(--accent);color:#fff;border-color:var(--accent);cursor:pointer}
  @media (max-width:420px){ .title{font-size:16px} input,button{font-size:13px} }
</style>
</head>
<body>
  <form class="card" onsubmit="event.preventDefault(); var v=(document.getElementById('sec').value||'').trim(); if(!v){alert('Enter secret');return;} localStorage.setItem('adminSecret',v); location='/dashboard?ts='+Date.now();">
    <h1 class="title">RouterOS Netwatch Status</h1>
    <p class="muted">Enter admin secret to view your dashboard.</p>
    <input id="sec" type="password" placeholder="Admin secret" autofocus />
    <button type="submit">Enter</button>
  </form>
</body></html>`;
}

function appHTML() {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>RouterOS Netwatch Status</title>
<style>
:root{ --bg:#0b0d12; --fg:#e8edf2; --muted:#94a3b8; --card:#12161e; --border:#1f2937; --accent:#6366f1;
       --ok:#16a34a20; --oktxt:#16a34a; --down:#ef444420; --downtxt:#ef4444; --stale:#f59e0b20; --staletxt:#f59e0b; }
:root.light{ --bg:#ffffff; --fg:#0b1220; --muted:#475569; --card:#f8fafc; --border:#e2e8f0; --accent:#4f46e5;
             --ok:#16a34a20; --oktxt:#166534; --down:#ef444420; --downtxt:#991b1b; --stale:#f59e0b20; --staletxt:#92400e; }
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,Segoe UI,Roboto}
.container{max-width:1200px;margin:24px auto;padding:0 16px}
.header{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.title{font-weight:800}
.toolbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
input,select,button{padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--card);color:var(--fg)}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button.danger{background:#ef4444;border-color:#ef4444;color:#fff}
.badge{padding:2px 8px;border-radius:999px;font-weight:700;font-size:12px}
.badge.up{background:var(--ok); color:var(--oktxt)}
.badge.down{background:var(--down); color:var(--downtxt)}
.badge.stale{background:var(--stale); color:var(--staletxt)}
.card{background:var(--card);border:1px solid var(--border);border-radius:14px;padding:14px}
table{width:100%;border-collapse:collapse}
th,td{padding:10px;border-bottom:1px solid var(--border);text-align:left;vertical-align:middle}
th.sortable{cursor:pointer;user-select:none}
th.sortable .arrow{opacity:.6;margin-left:6px}
tr.group{background:rgba(255,255,255,0.02)}
tr.group:hover{background:rgba(255,255,255,0.05)}
.mono{font-family:ui-monospace,Menlo,Consolas,monospace}
.muted{color:var(--muted)}
pre{white-space:pre-wrap;word-wrap:break-word}
.countpill{display:inline-block;padding:0 8px;border:1px solid var(--border);border-radius:999px;margin-left:8px;font-size:12px}
.downpill{border-color:#ef4444;color:#ef4444}
@media(max-width:640px){.container{padding:0 12px}.header{flex-direction:column;align-items:stretch;gap:8px}.header .toolbar{justify-content:flex-start}.card .toolbar{flex-direction:column;align-items:stretch;gap:8px}.card .toolbar input,.card .toolbar select,.card .toolbar button{width:100%}#ref{display:block;margin-top:4px;order:99}.card>table{display:block;width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch;white-space:nowrap}th,td{padding:8px}}
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <div class="title">RouterOS Netwatch Status</div>
    <div class="toolbar">
      <button class="primary" id="themeBtn">Toggle theme</button>
      <button id="logoutBtn">Logout</button>
    </div>
  </div>

  <div class="card" style="margin-bottom:12px">
    <div class="toolbar">
      <input id="q" placeholder="Filter by router, host, comment..."/>
      <select id="statusFilter">
        <option value="">All</option><option value="up">Up</option><option value="down">Down</option><option value="stale">Stale</option>
      </select>
      <input id="routerBulk" placeholder="Router for bulk delete (e.g., site-a)"/>
      <button class="danger" id="bulkBtn">Bulk delete by router</button>
      <span class="muted" id="ref"></span>
    </div>
  </div>

  <div class="card">
    <table>
      <thead>
        <tr>
          <th class="sortable" data-sort="router">Router <span class="arrow" id="arrow-router">↕</span></th>
          <th class="sortable" data-sort="host">Host <span class="arrow" id="arrow-host">↕</span></th>
          <th>Comment</th>
          <th class="sortable" data-sort="status">Status <span class="arrow" id="arrow-status">↕</span></th>
          <th class="sortable" data-sort="changed">Changed <span class="arrow" id="arrow-changed">↕</span></th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody id="rows"></tbody>
    </table>
    <div class="muted" style="margin-top:8px">Showing <span id="count">0</span> targets</div>
  </div>

  <div class="card" style="margin-top:12px">
    <details id="tmplDetails"><summary>RouterOS Netwatch template</summary>
      <pre class="mono" id="mt">(loading...)</pre>
    </details>
  </div>
</div>

<script>
var secret = localStorage.getItem('adminSecret') || '';
if(!secret){ location.href='/'; }
var theme = localStorage.getItem('theme') || 'dark';
if(theme === 'light') document.documentElement.classList.add('light');

var qEl = document.getElementById('q');
var sEl = document.getElementById('statusFilter');
var bulkEl = document.getElementById('routerBulk');
var tmpl = document.getElementById('tmplDetails');
qEl.value = localStorage.getItem('f_q') || '';
sEl.value = localStorage.getItem('f_status') || '';
if(localStorage.getItem('tmpl_open') === '1') tmpl.setAttribute('open','open');

var sortKey = localStorage.getItem('sort_key') || 'router';
var sortDir = localStorage.getItem('sort_dir') || 'asc';

var templateLoaded = false;
var CACHE = { data: { targets: [] } };

function debounce(fn, ms){ var t; return function(){ var args=arguments, ctx=this; clearTimeout(t); t=setTimeout(function(){ fn.apply(ctx,args); }, ms); }; }
function esc(t){ return (t||'').replace(/[&<>]/g,function(s){return {'&':'&amp;','<':'&lt;','>':'&gt;'}[s];}); }
function chip(status){ return '<span class="badge '+status+'">'+status.toUpperCase()+'</span>'; }
function setTheme(next){ theme = next; localStorage.setItem('theme', next); document.documentElement.classList.toggle('light', next==='light'); }
function updateSortArrows(){
  var map={'router':'arrow-router','host':'arrow-host','status':'arrow-status','changed':'arrow-changed'};
  for (var k in map){ var el=document.getElementById(map[k]); if(!el) continue; el.textContent=(k===sortKey)?(sortDir==='asc'?'↑':'↓'):'↕'; }
}
updateSortArrows();
function isGroupOpen(router, hasDown){
  var k='grp_open:'+router; var v=localStorage.getItem(k);
  if(v==='1') return true; if(v==='0') return false;
  return !!hasDown;
}
function setGroupOpen(router, open){ localStorage.setItem('grp_open:'+router, open?'1':'0'); }

document.getElementById('themeBtn').addEventListener('click', function(){ setTheme(theme==='dark'?'light':'dark'); });
document.getElementById('logoutBtn').addEventListener('click', function(){ localStorage.removeItem('adminSecret'); location.href='/'; });
document.getElementById('bulkBtn').addEventListener('click', function(){
  var r=(bulkEl.value||'').trim(); if(!r) return alert('Enter router name');
  if(!confirm('Delete ALL targets under "'+r+'"?')) return;
  fetch('/api/delete-prefix?secret='+encodeURIComponent(secret)+'&prefix='+encodeURIComponent('target:'+r+':')).then(function(){ refresh(); });
});
tmpl.addEventListener('toggle', function(){ localStorage.setItem('tmpl_open', tmpl.open?'1':'0'); });
qEl.addEventListener('input', debounce(function(){ localStorage.setItem('f_q', qEl.value); filterAndRender(); }, 150));
sEl.addEventListener('change', function(){ localStorage.setItem('f_status', sEl.value); filterAndRender(); });

var ths=document.querySelectorAll('th.sortable');
for(var i=0;i<ths.length;i++){
  ths[i].addEventListener('click', function(){
    var k=this.getAttribute('data-sort');
    if(sortKey===k) sortDir=(sortDir==='asc'?'desc':'asc'); else { sortKey=k; sortDir='asc'; }
    localStorage.setItem('sort_key',sortKey); localStorage.setItem('sort_dir',sortDir);
    updateSortArrows(); filterAndRender();
  });
}

var rowsEl=document.getElementById('rows');
rowsEl.addEventListener('click', function(e){
  var t=e.target; if(!t) return;
  var del=t.closest?t.closest('button[data-del]'):null;
  if(del){
    var router=del.getAttribute('data-router')||''; var host=del.getAttribute('data-host')||'';
    if(!router||!host) return; if(!confirm('Delete '+router+' '+host+' ?')) return;
    fetch('/api/delete?secret='+encodeURIComponent(secret)+'&router='+encodeURIComponent(router)+'&host='+encodeURIComponent(host)).then(function(){ refresh(); });
    return;
  }
  var grp=t.closest?t.closest('tr.group'):null;
  if(grp){
    var rname=grp.getAttribute('data-router')||''; var openNow=grp.getAttribute('data-open')==='1';
    setGroupOpen(rname, !openNow); filterAndRender();
  }
});

function filterAndRender(){
  var q=(qEl.value||'').toLowerCase(); var f=(sEl.value||'');
  var groups={};
  for(var i=0;i<CACHE.data.targets.length;i++){
    var r=CACHE.data.targets[i];
    var hay=(r.router+' '+r.host+' '+(r.comment||'')).toLowerCase();
    if(q && hay.indexOf(q)===-1) continue;
    if(f && r.status!==f) continue;
    if(!groups[r.router]) groups[r.router]=[];
    groups[r.router].push(r);
  }
  var meta=[]; var routers=Object.keys(groups);
  for(var g=0;g<routers.length;g++){
    var router=routers[g]; var arr=groups[router]; var down=0, last=0;
    for(var j=0;j<arr.length;j++){ if(arr[j].status==='down') down++; if(arr[j].lastChange>last) last=arr[j].lastChange; }
    meta.push({router:router, downCount:down, lastChangeMax:last, hosts:arr});
  }
  meta.sort(function(a,b){
    if(sortKey==='router'){
      var ba=a.downCount>0?0:1, bb=b.downCount>0?0:1;
      if(ba!==bb) return (sortDir==='asc'?ba-bb:bb-ba);
      var c=a.router.localeCompare(b.router); return sortDir==='asc'?c:-c;
    } else if (sortKey==='changed'){
      var c2=a.lastChangeMax-b.lastChangeMax; return sortDir==='asc'?c2:-c2;
    } else if (sortKey==='status'){
      var c3=a.downCount-b.downCount; return sortDir==='asc'?c3:-c3;
    } else {
      var c4=a.router.localeCompare(b.router); return sortDir==='asc'?c4:-c4;
    }
  });
  for(var m=0;m<meta.length;m++){
    var h=meta[m].hosts;
    h.sort(function(a,b){
      if(sortKey==='host'){ var c=a.host.localeCompare(b.host); return sortDir==='asc'?c:-c; }
      else if(sortKey==='status'){ var order={down:0,stale:1,up:2}; var c2=order[a.status]-order[b.status]; if(c2===0) c2=a.host.localeCompare(b.host); return sortDir==='asc'?c2:-c2; }
      else if(sortKey==='changed'){ var c3=a.lastChange-b.lastChange; if(c3===0) c3=a.host.localeCompare(b.host); return sortDir==='asc'?c3:-c3; }
      else { var order2={down:0,stale:1,up:2}; var c4=order2[a.status]-order2[b.status]; if(c4===0) c4=a.host.localeCompare(b.host); return c4; }
    });
  }
  var out=[]; var total=0;
  for(var x=0;x<meta.length;x++){
    var gm=meta[x]; var hasDown=gm.downCount>0; var open=isGroupOpen(gm.router, hasDown);
    out.push('<tr class="group" data-router="'+esc(gm.router)+'" data-open="'+(open?'1':'0')+'">'+
      '<td class="mono" colspan="6" style="cursor:pointer">'+(open?'▼':'▶')+' <strong>'+esc(gm.router)+'</strong>'+
      ' <span class="countpill">'+gm.hosts.length+'</span>'+(hasDown?' <span class="countpill downpill">'+gm.downCount+' DOWN</span>':'')+
      '</td></tr>');
    if(open){
      for(var y=0;y<gm.hosts.length;y++){
        var r2=gm.hosts[y]; total++; var lc=new Date(r2.lastChange).toLocaleString(); var ls=new Date(r2.lastSeen).toLocaleString();
        out.push('<tr class="row" data-parent="'+esc(gm.router)+'">'+
          '<td class="mono" style="padding-left:28px">'+esc(r2.router)+'</td>'+
          '<td class="mono">'+esc(r2.host)+'</td>'+
          '<td>'+esc(r2.comment||'')+'</td>'+
          '<td>'+chip(r2.status)+'</td>'+
          '<td class="muted">'+lc+'<br/><span class="muted">'+ls+'</span></td>'+
          '<td><button class="danger" data-del data-router="'+esc(r2.router)+'" data-host="'+esc(r2.host)+'">Delete</button></td>'+
        '</tr>');
      }
    }
  }
  rowsEl.innerHTML=out.join('');
  document.getElementById('count').textContent=String(total);
  var ref=document.getElementById('ref'); if(ref) ref.textContent='Refreshed '+new Date().toLocaleTimeString();
}

function loadTemplateOnce(){
  if (templateLoaded) return;
  fetch('/api/mt-template?secret='+encodeURIComponent(secret))
    .then(function(r){ if(!r.ok) return r.text().then(function(t){ throw new Error('HTTP '+r.status+': '+t); }); return r.text(); })
    .then(function(t){ var el=document.getElementById('mt'); if(el) el.textContent=t; templateLoaded = true; })
    .catch(function(err){ var el=document.getElementById('mt'); if(el) el.textContent='(failed to load template: '+err.message+')'; });
}

function refresh(){
  fetch('/api/state?secret='+encodeURIComponent(secret))
    .then(function(r){ if(!r.ok) throw new Error('unauth'); return r.json(); })
    .then(function(d){ CACHE.data=d; filterAndRender(); })
    .catch(function(){ location.href='/'; });
  loadTemplateOnce();
}

refresh();
setInterval(refresh, 5000);
</script>
</body></html>`;
}

/* ---------------- ROUTES ----------------- */
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") return new Response("ok");

    if (url.pathname === "/" || url.pathname === "/index.html")
      return new Response(loginHTML(), { headers: { "content-type": "text/html; charset=utf-8" } });

    if (url.pathname === "/dashboard")
      return new Response(appHTML(), { headers: { "content-type": "text/html; charset=utf-8" } });

    // Public webhook for RouterOS (single shared secret)
    if (url.pathname === "/hook") {
      const router = url.searchParams.get("router")?.trim();
      const secret = url.searchParams.get("secret")?.trim();
      const host   = url.searchParams.get("host")?.trim();
      const status = url.searchParams.get("status")?.trim() as Status;
      const comment= url.searchParams.get("comment")?.trim() || undefined;

      if (!router || !secret || !host || !status) return new Response(JSON.stringify({ ok:false, error:"missing params" }), { status:400 });
      if (secret !== env.ROUTER_SHARED_SECRET) return new Response(JSON.stringify({ ok:false, error:"unauthorized" }), { status:401 });
      if (!["up","down","stale"].includes(status)) return new Response(JSON.stringify({ ok:false, error:"bad status" }), { status:400 });

      const { statusChanged } = await upsertTarget(env, { router, host, comment, status, lastChange: Date.now(), lastSeen: Date.now() });
      if (status === "down" && statusChanged) await notifyTelegram(env, `🚨 <b>${router}</b> host <b>${host}</b> is <b>DOWN</b> ${comment?`(${comment})`:''}`);
      else if (status === "up" && statusChanged) await notifyTelegram(env, `✅ <b>${router}</b> host <b>${host}</b> is back <b>UP</b> ${comment?`(${comment})`:''}`);
      return new Response(JSON.stringify({ ok:true }), { headers: { "content-type": "application/json" } });
    }

    // Admin APIs (require ?secret=ADMIN_SECRET)
    if (url.pathname === "/api/state") {
      const s = url.searchParams.get("secret");
      if (s !== env.ADMIN_SECRET) return new Response("unauthorized", { status: 401 });

      const list = await env.STATUS_KV.list({ prefix: "target:" });
      const targets: TargetRecord[] = [];
      for (const k of list.keys) {
        const rec = (await env.STATUS_KV.get(k.name, { type: "json" })) as TargetRecord | null;
        if (rec) targets.push(rec);
      }
      return new Response(JSON.stringify({ targets }), { headers: { "content-type": "application/json" } });
    }

    if (url.pathname === "/api/delete") {
      const s = url.searchParams.get("secret");
      if (s !== env.ADMIN_SECRET) return new Response("unauthorized", { status: 401 });
      const router = url.searchParams.get("router")?.trim();
      const host   = url.searchParams.get("host")?.trim();
      if (!router || !host) return new Response("missing params", { status: 400 });
      await env.STATUS_KV.delete(`target:${router}:${host}`);
      return new Response(JSON.stringify({ ok:true }), { headers: { "content-type": "application/json" } });
    }

    if (url.pathname === "/api/delete-prefix") {
      const s = url.searchParams.get("secret");
      if (s !== env.ADMIN_SECRET) return new Response("unauthorized", { status: 401 });
      const prefix = url.searchParams.get("prefix")?.trim();
      if (!prefix) return new Response("missing prefix", { status: 400 });
      let cursor: string | undefined = undefined;
      do {
        const batch = await env.STATUS_KV.list({ prefix, cursor });
        for (const k of batch.keys) { await env.STATUS_KV.delete(k.name); }
        cursor = batch.list_complete ? undefined : batch.cursor;
      } while (cursor);
      return new Response(JSON.stringify({ ok:true }), { headers: { "content-type": "application/json" } });
    }

    // RouterOS template endpoint
    if (url.pathname === "/api/mt-template") {
      const s = url.searchParams.get("secret");
      if (s !== env.ADMIN_SECRET) return new Response("(unauthorized)", { status: 401 });
      const origin = url.origin;
      const sample =
`# === MikroTik Netwatch (shared secret + auto router name) ===
:local router [/system identity get name];
:local secret "YOUR_SHARED_SECRET";     # must match Cloudflare ROUTER_SHARED_SECRET
:local host "$host";
:local comment "$comment";

# Up
/tool fetch url="${origin}/hook?router=$router&secret=$secret&host=$host&status=up&comment=$comment" keep-result=no;

# Down
/tool fetch url="${origin}/hook?router=$router&secret=$secret&host=$host&status=down&comment=$comment" keep-result=no;
`;
      return new Response(sample, { headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    // Cron: mark stale after 15m
    if (url.pathname === "/_cron") {
      const now = Date.now();
      const staleMs = 15*60*1000;
      const list = await env.STATUS_KV.list({ prefix: "target:" });
      for (const k of list.keys) {
        const rec = (await env.STATUS_KV.get(k.name, { type: "json" })) as TargetRecord | null;
        if (!rec) continue;
        if (now - rec.lastSeen > staleMs && rec.status !== "stale") {
          await upsertTarget(env, { ...rec, status:"stale", lastChange: now, lastSeen: rec.lastSeen });
        }
      }
      return new Response(JSON.stringify({ ok:true }), { headers: { "content-type": "application/json" } });
    }

    return new Response("not found", { status: 404 });
  }
} satisfies ExportedHandler<Env>;
