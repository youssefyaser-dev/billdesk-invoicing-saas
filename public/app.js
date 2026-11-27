'use strict';
const $app = document.getElementById('app');
const S = { token: localStorage.getItem('bd_token'), orgs: [], org: null, view: 'dashboard', arg: null };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICONS = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', wallet: '<path d="M20 7H5a2 2 0 0 1 0-4h13v4zM3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16" cy="14" r="1.2"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.1"/>', trend: '<path d="M3 17l6-6 4 4 8-8M15 7h6v6"/>', receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  moon: '<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>', out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>', print: '<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7" rx="1"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
};
const ic = (n) => `<svg class="i" viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;
const money = (n) => (n < 0 ? '-' : '') + (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cur = () => S.org?.currency || '';
const base = () => `/api/orgs/${S.org.id}`;
const initials = (s) => String(s).split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
const hue = (s) => [...String(s)].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const avatar = (s) => `<span class="av" style="background:linear-gradient(135deg,hsl(${hue(s)} 70% 55%),hsl(${(hue(s) + 40) % 360} 70% 45%))">${esc(initials(s))}</span>`;
async function api(method, url, body, raw) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && S.token) { logout(); throw new Error('Session expired'); }
  if (raw) return r;
  const data = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(data?.error || 'Request failed');
  return data;
}
function logout() { S.token = null; localStorage.removeItem('bd_token'); boot(); }
const badge = (s) => `<span class="badge ${esc(s)}">${esc(s)}</span>`;
const go = (view, arg) => { S.view = view; S.arg = arg ?? null; render(); };
window.go = go;
const toggleTheme = () => { const r = document.documentElement; const d = (r.dataset.theme || (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light')) === 'dark'; r.dataset.theme = d ? 'light' : 'dark'; localStorage.setItem('bd_theme', r.dataset.theme); };
if (localStorage.getItem('bd_theme')) document.documentElement.dataset.theme = localStorage.getItem('bd_theme');

async function boot() {
  if (!S.token) return loginView();
  try { const me = await api('GET', '/api/me'); S.orgs = me.orgs; S.user = me.user; } catch { return loginView(); }
  const id = Number(localStorage.getItem('bd_org'));
  const pick = S.orgs.find((o) => o.id === id) || S.orgs[0];
  if (!pick) return loginView();
  S.org = await api('GET', `/api/orgs/${pick.id}`);
  render();
}
function loginView(mode = 'login', err = '') {
  $app.innerHTML = `<div class="login"><div class="art"><div class="logo" style="padding:0"><i>${ic('receipt')}</i><span>BillDesk</span></div><div><h2>Get paid faster, with invoicing that stays out of your way.</h2><p style="margin:16px 0 22px">Gapless invoice numbers, partial payments, recurring billing and a clear view of who owes you what.</p><div class="pill"><span>Multi-tenant</span><span>Role-based access</span><span>API keys</span><span>Audit log</span></div></div><small style="color:#6f8d83">Sample data is fictional.</small></div>
  <div class="form"><form id="f"><h1 style="font-size:26px">${mode === 'login' ? 'Welcome back' : 'Create your workspace'}</h1><p class="sub" style="margin-bottom:10px">${mode === 'login' ? 'Sign in to continue.' : 'Start invoicing in a minute.'}</p>
  ${mode === 'register' ? '<label>Your name</label><input name="name" required><label>Organization</label><input name="orgName" required>' : ''}
  <label>Email</label><input name="email" type="email" required value="${mode === 'login' ? 'laila@papyrusstudio.test' : ''}"><label>Password</label><input name="password" type="password" required minlength="8" value="${mode === 'login' ? 'welcome123' : ''}">
  <div class="err">${esc(err)}</div><button class="btn" style="width:100%;justify-content:center">${mode === 'login' ? 'Sign in' : 'Create account'}</button><p style="text-align:center;margin-top:18px"><a id="sw">${mode === 'login' ? 'Create an account' : 'I already have an account'}</a></p></form></div></div>`;
  document.getElementById('sw').onclick = () => loginView(mode === 'login' ? 'register' : 'login');
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api('POST', mode === 'login' ? '/api/auth/login' : '/api/auth/register', Object.fromEntries(new FormData(e.target))); S.token = r.token; localStorage.setItem('bd_token', r.token); S.view = 'dashboard'; boot(); }
    catch (x) { loginView(mode, x.message); }
  };
}
const NAV = [['dashboard', 'Dashboard', 'grid'], ['invoices', 'Invoices', 'file'], ['customers', 'Customers', 'users'], ['recurring', 'Recurring', 'repeat'], ['settings', 'Settings', 'cog']];
async function render() {
  if (!S.token || !S.org) return;
  const sel = S.orgs.length > 1 ? `<select id="orgsel">${S.orgs.map((o) => `<option value="${o.id}" ${o.id === S.org.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>` : '';
  $app.innerHTML = `<div class="shell"><nav class="side"><div class="logo"><i>${ic('receipt')}</i><span>BillDesk</span></div>${NAV.map(([k, l, i]) => `<a class="nav ${S.view === k || (k === 'invoices' && S.view.startsWith('invoice')) ? 'on' : ''}" onclick="go('${k}')">${ic(i)}<span>${l}</span></a>`).join('')}<div class="grow"></div>
  <a class="nav" id="th">${ic('moon')}<span>Theme</span></a><div class="org"><small>Workspace</small><b>${esc(S.org.name)}</b>${sel}</div><div class="me">${avatar(S.user.name)}<span>${esc(S.user.email)}<br><small style="color:var(--sideink)">${esc(S.org.role)}</small></span><button id="lo" title="Sign out" aria-label="Sign out">${ic('out')}</button></div></nav><main class="main" id="main"></main></div>`;
  document.getElementById('lo').onclick = logout; document.getElementById('th').onclick = toggleTheme;
  const os = document.getElementById('orgsel'); if (os) os.onchange = () => { localStorage.setItem('bd_org', os.value); boot(); };
  try { await VIEWS[S.view](document.getElementById('main')); } catch (e) { document.getElementById('main').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
const canWrite = () => ['accountant', 'admin', 'owner'].includes(S.org.role);
const canAdmin = () => ['admin', 'owner'].includes(S.org.role);
const short = (n) => (n >= 100000000 ? (n / 100000000).toFixed(1) + 'M' : n >= 100000 ? Math.round(n / 100000) + 'k' : String(Math.round(n / 100)));
function donut(parts) {
  const total = parts.reduce((s, p) => s + p.v, 0) || 1; let acc = 0; const R = 54, C = 2 * Math.PI * R;
  return `<svg width="150" height="150" viewBox="0 0 150 150" style="flex:none"><circle cx="75" cy="75" r="${R}" fill="none" stroke="var(--line)" stroke-width="18"/>${parts.filter((p) => p.v).map((p) => { const len = p.v / total * C; const s = `<circle cx="75" cy="75" r="${R}" fill="none" stroke="${p.c}" stroke-width="18" stroke-dasharray="${Math.max(0, len - 3)} ${C}" stroke-dashoffset="${-acc}" transform="rotate(-90 75 75)" stroke-linecap="round"/>`; acc += len; return s; }).join('')}<text x="75" y="72" text-anchor="middle" font-size="11" fill="var(--mut)" font-weight="600">Receivable</text><text x="75" y="92" text-anchor="middle" font-size="17" font-weight="800" fill="var(--ink)">${short(total === 1 ? 0 : total)}</text></svg>`;
}
const VIEWS = {
  async dashboard(m) {
    const [sum, ag, inv] = await Promise.all([api('GET', base() + '/reports/summary'), api('GET', base() + '/reports/aging'), api('GET', base() + '/invoices')]);
    const months = Object.entries(sum.collected_by_month).slice(-6); const mx = Math.max(1, ...months.map((x) => x[1]));
    const mname = (k) => new Date(k + '-15').toLocaleDateString('en', { month: 'short' });
    const colors = { current: '#10b981', '1-30': '#3b82f6', '31-60': '#f59e0b', '61-90': '#f97316', '90+': '#e5484d' };
    m.innerHTML = `<div class="head"><div><h1>Good to see you, ${esc(S.user.name.split(' ')[0])}</h1><div class="sub">Here is where ${esc(S.org.name)} stands today.</div></div>${canWrite() ? `<button class="btn" onclick="go('invoice-new')">${ic('plus')}New invoice</button>` : ''}</div>
    <div class="kpis"><div class="kpi hero"><div class="ic">${ic('wallet')}</div><div class="k">Outstanding</div><div class="v">${money(sum.outstanding)} <small>${cur()}</small></div></div>
    <div class="kpi" style="--c:#e5484d"><div class="ic">${ic('alert')}</div><div class="k">Overdue</div><div class="v" style="color:var(--bad)">${money(sum.overdue)} <small>${cur()}</small></div></div>
    <div class="kpi" style="--c:#10b981"><div class="ic">${ic('trend')}</div><div class="k">Collected</div><div class="v">${money(sum.collected)} <small>${cur()}</small></div></div>
    <div class="kpi" style="--c:#3b82f6"><div class="ic">${ic('receipt')}</div><div class="k">Invoiced</div><div class="v">${money(sum.invoiced)} <small>${cur()}</small></div></div></div>
    <div class="grid2"><div class="card"><h2>Collected per month</h2><div class="chart">${months.map(([k, v]) => `<div class="col"><div class="b" style="height:${Math.max(3, v / mx * 82)}%"><span>${short(v)}</span></div><i>${mname(k)}</i></div>`).join('')}</div></div>
    <div class="card"><h2>Receivables by age</h2><div class="donut">${donut(Object.entries(ag.buckets).map(([k, v]) => ({ v, c: colors[k] })))}<div class="legend">${Object.entries(ag.buckets).map(([k, v]) => `<div style="--c:${colors[k]}"><s></s>${k === 'current' ? 'Not due' : k + ' days'}<b>${short(v)}</b></div>`).join('')}</div></div></div></div>
    <div class="card tbl"><div style="display:flex;justify-content:space-between;padding:12px 14px 4px"><h2>Recent invoices</h2><a onclick="go('invoices')">View all</a></div>${invTable(inv.slice(0, 6))}</div>`;
  },
  async invoices(m) {
    const f = S.arg || '';
    const rows = await api('GET', base() + '/invoices' + (f ? '?status=' + f : ''));
    m.innerHTML = `<div class="head"><div><h1>Invoices</h1><div class="sub">${rows.length} ${f || 'total'}</div></div>${canWrite() ? `<button class="btn" onclick="go('invoice-new')">${ic('plus')}New invoice</button>` : ''}</div>
    <div class="tabs" style="margin-bottom:16px">${['', 'draft', 'sent', 'overdue', 'paid', 'void'].map((s) => `<button class="${s === f ? 'on' : ''}" onclick="go('invoices','${s}')">${s || 'All'}</button>`).join('')}</div><div class="card tbl">${invTable(rows)}</div>`;
  },
  async 'invoice-new'(m) {
    const cs = await api('GET', base() + '/customers');
    m.innerHTML = `<div class="head"><div><h1>New invoice</h1><div class="sub">Saved as a draft until you send it.</div></div></div><form class="card" id="f"><div class="row"><div><label>Customer</label><select name="customer_id">${cs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div><label>Discount %</label><input name="disc" type="number" min="0" max="100" step="0.01" value="0"></div></div><div id="items"></div><p><a id="add">+ Add line</a></p><label>Notes</label><textarea name="notes" rows="2"></textarea><div class="err" id="e"></div><button class="btn">Save draft</button></form>`;
    const items = document.getElementById('items');
    const line = (d = '', q = 1, p = '') => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<div style="flex:3"><label>Description</label><input class="d" value="${esc(d)}"></div><div><label>Qty</label><input class="q" type="number" min="1" value="${q}"></div><div><label>Unit price</label><input class="p" type="number" min="0" step="0.01" value="${p}"></div>`; items.appendChild(r); };
    line(); document.getElementById('add').onclick = () => line();
    document.getElementById('f').onsubmit = async (e) => {
      e.preventDefault(); const fd = Object.fromEntries(new FormData(e.target));
      const its = [...items.children].map((r) => ({ description: r.querySelector('.d').value, qty: Number(r.querySelector('.q').value), unit_price: Math.round(Number(r.querySelector('.p').value) * 100) })).filter((i) => i.description);
      try { const inv = await api('POST', base() + '/invoices', { customer_id: Number(fd.customer_id), discount_bp: Math.round(Number(fd.disc) * 100), notes: fd.notes, items: its }); go('invoice', inv.id); } catch (x) { document.getElementById('e').textContent = x.message; }
    };
  },
  async invoice(m) {
    const i = await api('GET', `${base()}/invoices/${S.arg}`);
    const act = (label, cls, fn, icon) => { const id = 'b' + Math.random().toString(36).slice(2); setTimeout(() => { const b = document.getElementById(id); if (b) b.onclick = fn; }); return `<button id="${id}" class="btn ${cls}">${icon ? ic(icon) : ''}${label}</button>`; };
    const run = (method, path, body) => async () => { try { await api(method, `${base()}/invoices/${i.id}${path}`, body); render(); } catch (e) { alert(e.message); } };
    m.innerHTML = `<div class="head"><div><a onclick="go('invoices')">&larr; Invoices</a><h1 style="margin-top:6px">${esc(i.number || 'Draft invoice')} ${badge(i.display_status)}</h1></div><div style="display:flex;gap:8px;flex-wrap:wrap">
      ${i.status === 'draft' && canWrite() ? act('Send invoice', '', run('POST', '/send'), 'send') + act('Delete', 'ghost', async () => { if (confirm('Delete this draft?')) { await run('DELETE', '')(); go('invoices'); } }) : ''}
      ${i.status === 'sent' && canAdmin() && !i.paid ? act('Void', 'danger', run('POST', '/void')) : ''}
      ${i.number ? act('Print view', 'ghost', async () => { const r = await api('GET', `${base()}/invoices/${i.id}/print`, null, true); window.open(URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' }))); }, 'print') : ''}</div></div>
    <div class="paper"><div class="row" style="align-items:flex-start"><div><div class="sub">Billed to</div><div class="who" style="margin-top:6px">${avatar(i.customer_name)}<b>${esc(i.customer_name)}</b></div><div class="sub" style="margin-top:14px">Issued ${esc(i.issue_date)} &middot; Due ${esc(i.due_date)}</div></div><div style="text-align:right"><div class="sub">Amount due</div><div class="total">${money(i.balance)} <small style="font-size:15px;color:var(--mut)">${cur()}</small></div></div></div>
    <table style="margin-top:26px"><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Amount</th></tr>${i.items.map((x) => `<tr><td>${esc(x.description)}</td><td class="n">${x.qty}</td><td class="n">${money(x.unit_price)}</td><td class="n">${money(x.qty * x.unit_price)}</td></tr>`).join('')}
    <tr><td colspan=3 class="n" style="color:var(--mut)">Subtotal</td><td class="n">${money(i.subtotal)}</td></tr>${i.discount ? `<tr><td colspan=3 class="n" style="color:var(--mut)">Discount</td><td class="n">-${money(i.discount)}</td></tr>` : ''}<tr><td colspan=3 class="n" style="color:var(--mut)">Tax (${i.tax_rate_bp / 100}%)</td><td class="n">${money(i.tax)}</td></tr><tr><td colspan=3 class="n"><b>Total</b></td><td class="n"><b>${money(i.total)}</b></td></tr></table></div>
    <div class="card" style="margin-top:16px"><h2>Payments</h2>${i.payments.length ? `<table>${i.payments.map((p) => `<tr><td>${esc(p.paid_on)}</td><td style="text-transform:capitalize">${esc(p.method.replace('_', ' '))}</td><td class="n"><b>${money(p.amount)}</b></td></tr>`).join('')}</table>` : '<div class="sub">No payments yet.</div>'}
    ${i.status === 'sent' && canWrite() && i.balance > 0 ? `<form id="pf" style="margin-top:14px"><div class="row"><div><label>Amount</label><input name="amount" type="number" step="0.01" value="${i.balance / 100}"></div><div><label>Method</label><select name="method"><option>bank_transfer</option><option>cash</option><option>card</option></select></div><div style="align-self:flex-end"><button class="btn">Record payment</button></div></div></form>` : ''}</div>`;
    const pf = document.getElementById('pf');
    if (pf) pf.onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(pf)); try { await api('POST', `${base()}/invoices/${i.id}/payments`, { amount: Math.round(Number(f.amount) * 100), method: f.method }); render(); } catch (x) { alert(x.message); } };
  },
  async customers(m) {
    const cs = await api('GET', base() + '/customers');
    m.innerHTML = `<div class="head"><div><h1>Customers</h1><div class="sub">${cs.length} active</div></div></div>${canWrite() ? `<form class="card row" id="f" style="margin-bottom:16px"><div><label>Name</label><input name="name" required></div><div><label>Email</label><input name="email" type="email"></div><div style="align-self:flex-end"><button class="btn">${ic('plus')}Add customer</button></div></form>` : ''}
    <div class="card tbl"><table><tr><th>Customer</th><th>Email</th><th class="n">Balance</th><th></th></tr>${cs.map((c) => `<tr><td><div class="who">${avatar(c.name)}<b>${esc(c.name)}</b></div></td><td>${esc(c.email)}</td><td class="n"><b>${money(c.balance)}</b></td><td class="n">${canWrite() ? `<a onclick="archiveCustomer(${c.id})">Archive</a>` : ''}</td></tr>`).join('')}</table></div>`;
    const f = document.getElementById('f'); if (f) f.onsubmit = async (e) => { e.preventDefault(); try { await api('POST', base() + '/customers', Object.fromEntries(new FormData(f))); render(); } catch (x) { alert(x.message); } };
  },
  async recurring(m) {
    const rs = await api('GET', base() + '/recurring');
    m.innerHTML = `<div class="head"><div><h1>Recurring invoices</h1><div class="sub">Schedules create draft invoices for you.</div></div>${canWrite() ? `<button class="btn" id="run">${ic('repeat')}Generate due drafts</button>` : ''}</div>${rs.length ? `<div class="card tbl"><table><tr><th>Frequency</th><th>Next</th><th>Lines</th></tr>${rs.map((r) => `<tr><td style="text-transform:capitalize">${esc(r.frequency)}</td><td>${esc(r.next_date)}</td><td>${r.items.map((i) => esc(i.description)).join(', ')}</td></tr>`).join('')}</table></div>` : `<div class="card empty">${ic('repeat')}<h2 style="margin-top:10px">No schedules yet</h2>Create one with <code>POST /recurring</code> and it will appear here.</div>`}`;
    const b = document.getElementById('run'); if (b) b.onclick = async () => { const r = await api('POST', base() + '/recurring/run', {}); alert(`${r.created.length} draft(s) created`); render(); };
  },
  async settings(m) {
    const o = S.org; const keys = canAdmin() ? await api('GET', base() + '/api-keys') : []; const mem = await api('GET', base() + '/members');
    m.innerHTML = `<div class="head"><div><h1>Settings</h1><div class="sub">Organization, team and API access.</div></div></div>${canAdmin() ? `<form class="card" id="f" style="margin-bottom:16px"><h2>Organization</h2><div class="row"><div><label>Name</label><input name="name" value="${esc(o.name)}"></div><div><label>Currency</label><input name="currency" value="${esc(o.currency)}"></div><div><label>Tax %</label><input name="tax" type="number" step="0.01" value="${o.tax_rate_bp / 100}"></div><div><label>Invoice prefix</label><input name="invoice_prefix" value="${esc(o.invoice_prefix)}"></div></div><p><button class="btn">Save changes</button></p></form>` : ''}
    <div class="grid2" style="grid-template-columns:1fr 1fr"><div class="card"><h2>Team</h2><table>${mem.map((x) => `<tr><td><div class="who">${avatar(x.name)}<span><b>${esc(x.name)}</b><small>${esc(x.email)}</small></span></div></td><td class="n"><span class="badge sent">${esc(x.role)}</span></td></tr>`).join('')}</table></div>
    ${canAdmin() ? `<div class="card"><h2>API keys</h2><div id="newkey" style="color:var(--brand);word-break:break-all;font-weight:600"></div><table>${keys.map((k) => `<tr><td>${ic('key')} <b>${esc(k.name)}</b><br><small style="color:var(--mut)">${esc(k.prefix)}... &middot; ${esc(k.scope)}</small></td><td class="n">${k.revoked_at ? 'revoked' : `<a onclick="revokeKey(${k.id})">Revoke</a>`}</td></tr>`).join('') || '<tr><td class="sub">No keys yet.</td></tr>'}</table>
    <form id="kf" class="row" style="margin-top:8px"><div><label>Name</label><input name="name" required></div><div><label>Scope</label><select name="scope"><option>read</option><option>write</option></select></div><div style="align-self:flex-end"><button class="btn">Create</button></div></form></div>` : ''}</div>`;
    const f = document.getElementById('f');
    if (f) f.onsubmit = async (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); try { await api('PATCH', base(), { name: d.name, currency: d.currency, tax_rate_bp: Math.round(Number(d.tax) * 100), invoice_prefix: d.invoice_prefix }); S.org = await api('GET', base()); render(); } catch (x) { alert(x.message); } };
    const kf = document.getElementById('kf');
    if (kf) kf.onsubmit = async (e) => { e.preventDefault(); const k = await api('POST', base() + '/api-keys', Object.fromEntries(new FormData(kf))); document.getElementById('newkey').textContent = 'New key (copy it now): ' + k.key; };
  },
};
window.archiveCustomer = async (id) => { if (confirm('Archive this customer?')) { await api('DELETE', `${base()}/customers/${id}`); render(); } };
window.revokeKey = async (id) => { await api('DELETE', `${base()}/api-keys/${id}`); render(); };
function invTable(rows) {
  if (!rows.length) return `<div class="empty">${ic('file')}<div style="margin-top:8px">No invoices here yet.</div></div>`;
  return `<table><tr><th>Invoice</th><th>Customer</th><th>Due</th><th>Status</th><th class="n">Total</th><th class="n">Balance</th></tr>${rows.map((r) => `<tr class="click" onclick="go('invoice',${r.id})"><td><b>${esc(r.number || 'Draft')}</b></td><td><div class="who">${avatar(r.customer_name)}<b>${esc(r.customer_name)}</b></div></td><td>${esc(r.due_date)}</td><td>${badge(r.display_status)}</td><td class="n">${money(r.total)}</td><td class="n"><b>${money(r.balance)}</b></td></tr>`).join('')}</table>`;
}
boot();
