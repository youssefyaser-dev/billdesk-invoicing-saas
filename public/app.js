'use strict';
const $app = document.getElementById('app');
const S = { token: localStorage.getItem('bd_token'), orgs: [], org: null, view: 'dashboard', arg: null };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n < 0 ? '-' : '') + (Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ' + (S.org?.currency || '');
const base = () => `/api/orgs/${S.org.id}`;
async function api(method, url, body, raw) {
  const r = await fetch(url, { method, headers: { 'content-type': 'application/json', ...(S.token ? { authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401 && S.token) { logout(); throw new Error('Session expired'); }
  if (raw) return r;
  const data = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(data?.error || 'Request failed');
  return data;
}
function logout() { S.token = null; localStorage.removeItem('bd_token'); render(); }
const badge = (s) => `<span class="badge ${esc(s)}">${esc(s)}</span>`;
const go = (view, arg) => { S.view = view; S.arg = arg ?? null; render(); };
window.go = go;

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
  $app.innerHTML = `<form class="login" id="f"><h1>BillDesk</h1><p style="color:#64708a;margin-top:-8px">Invoicing for small teams</p>
  ${mode === 'register' ? '<label>Your name</label><input name="name" required><label>Organization</label><input name="orgName" required>' : ''}
  <label>Email</label><input name="email" type="email" required value="${mode === 'login' ? 'demo@billdesk.test' : ''}">
  <label>Password</label><input name="password" type="password" required minlength="8" value="${mode === 'login' ? 'demo12345' : ''}">
  <div class="err">${esc(err)}</div><button style="width:100%">${mode === 'login' ? 'Sign in' : 'Create account'}</button>
  <p style="text-align:center"><a id="sw">${mode === 'login' ? 'Create an account' : 'I already have an account'}</a></p></form>`;
  document.getElementById('sw').onclick = () => loginView(mode === 'login' ? 'register' : 'login');
  document.getElementById('f').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await api('POST', mode === 'login' ? '/api/auth/login' : '/api/auth/register', Object.fromEntries(new FormData(e.target)));
      S.token = r.token; localStorage.setItem('bd_token', r.token); S.view = 'dashboard'; boot();
    } catch (x) { loginView(mode, x.message); }
  };
}
const NAV = [['dashboard', 'Dashboard'], ['invoices', 'Invoices'], ['customers', 'Customers'], ['recurring', 'Recurring'], ['settings', 'Settings']];
async function render() {
  if (!S.token || !S.org) return;
  const sel = S.orgs.length > 1 ? `<small>Organization</small><select id="orgsel">${S.orgs.map((o) => `<option value="${o.id}" ${o.id === S.org.id ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>` : `<small>${esc(S.org.name)}</small>`;
  $app.innerHTML = `<div class="shell"><nav class="side"><b>BillDesk</b>${NAV.map(([k, l]) => `<a class="${S.view === k || (k === 'invoices' && S.view === 'invoice') ? 'on' : ''}" onclick="go('${k}')">${l}</a>`).join('')}${sel}<small>${esc(S.user.email)} (${esc(S.org.role)})</small><a id="lo">Sign out</a></nav><main class="main" id="main">Loading...</main></div>`;
  document.getElementById('lo').onclick = logout;
  const os = document.getElementById('orgsel'); if (os) os.onchange = () => { localStorage.setItem('bd_org', os.value); boot(); };
  try { await VIEWS[S.view](document.getElementById('main')); } catch (e) { document.getElementById('main').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
const canWrite = () => ['accountant', 'admin', 'owner'].includes(S.org.role);
const canAdmin = () => ['admin', 'owner'].includes(S.org.role);
const VIEWS = {
  async dashboard(m) {
    const [sum, ag, inv] = await Promise.all([api('GET', base() + '/reports/summary'), api('GET', base() + '/reports/aging'), api('GET', base() + '/invoices')]);
    const max = Math.max(1, ...Object.values(ag.buckets));
    m.innerHTML = `<h1>Dashboard</h1><div class="cards">
    <div class="card"><div class="k">Outstanding</div><div class="v">${money(sum.outstanding)}</div></div>
    <div class="card warn"><div class="k">Overdue</div><div class="v">${money(sum.overdue)}</div></div>
    <div class="card"><div class="k">Collected</div><div class="v">${money(sum.collected)}</div></div>
    <div class="card"><div class="k">Invoiced</div><div class="v">${money(sum.invoiced)}</div></div></div>
    <div class="panel"><h2>Receivables by age</h2><div class="aging" style="margin-bottom:28px">${Object.entries(ag.buckets).map(([k, v]) => `<div style="height:${Math.max(3, (v / max) * 100)}%"><span>${v ? money(v) : ''}</span><i>${esc(k)}</i></div>`).join('')}</div></div>
    <h2>Recent invoices</h2>${invTable(inv.slice(0, 6))}`;
  },
  async invoices(m) {
    const f = S.arg || '';
    const rows = await api('GET', base() + '/invoices' + (f ? '?status=' + f : ''));
    m.innerHTML = `<div class="bar"><h1>Invoices</h1><div>${['', 'draft', 'sent', 'overdue', 'paid', 'void'].map((s) => `<button class="${s === f ? '' : 'ghost'}" onclick="go('invoices','${s}')">${s || 'All'}</button>`).join('')}${canWrite() ? '<button onclick="go(\'invoice-new\')">New invoice</button>' : ''}</div></div>${invTable(rows)}`;
  },
  async 'invoice-new'(m) {
    const cs = await api('GET', base() + '/customers');
    m.innerHTML = `<h1>New invoice</h1><form class="panel" id="f"><div class="row"><div><label>Customer</label><select name="customer_id">${cs.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></div>
    <div><label>Discount %</label><input name="disc" type="number" min="0" max="100" step="0.01" value="0"></div></div>
    <div id="items"></div><p><a id="add">+ Add line</a></p><label>Notes</label><textarea name="notes" rows="2"></textarea><div class="err" id="e"></div><button>Save draft</button></form>`;
    const items = document.getElementById('items');
    const line = (d = '', q = 1, p = '') => { const r = document.createElement('div'); r.className = 'row'; r.innerHTML = `<div style="flex:3"><label>Description</label><input class="d" value="${esc(d)}"></div><div><label>Qty</label><input class="q" type="number" min="1" value="${q}"></div><div><label>Unit price</label><input class="p" type="number" min="0" step="0.01" value="${p}"></div>`; items.appendChild(r); };
    line(); document.getElementById('add').onclick = () => line();
    document.getElementById('f').onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      const its = [...items.children].map((r) => ({ description: r.querySelector('.d').value, qty: Number(r.querySelector('.q').value), unit_price: Math.round(Number(r.querySelector('.p').value) * 100) })).filter((i) => i.description);
      try { const inv = await api('POST', base() + '/invoices', { customer_id: Number(fd.customer_id), discount_bp: Math.round(Number(fd.disc) * 100), notes: fd.notes, items: its }); go('invoice', inv.id); }
      catch (x) { document.getElementById('e').textContent = x.message; }
    };
  },
  async invoice(m) {
    const i = await api('GET', `${base()}/invoices/${S.arg}`);
    const act = (label, cls, fn) => { const id = 'b' + Math.random().toString(36).slice(2); setTimeout(() => { const b = document.getElementById(id); if (b) b.onclick = fn; }); return `<button id="${id}" class="${cls}">${label}</button>`; };
    const run = (method, path, body) => async () => { try { await api(method, `${base()}/invoices/${i.id}${path}`, body); render(); } catch (e) { alert(e.message); } };
    m.innerHTML = `<div class="bar"><h1>${esc(i.number || 'Draft invoice')} ${badge(i.display_status)}</h1><div>
      ${i.status === 'draft' && canWrite() ? act('Send', '', run('POST', '/send')) + act('Delete', 'danger', async () => { if (confirm('Delete this draft?')) { await run('DELETE', '')(); go('invoices'); } }) : ''}
      ${i.status === 'sent' && canAdmin() && !i.paid ? act('Void', 'danger', run('POST', '/void')) : ''}
      ${i.number ? act('Print view', 'ghost', async () => { const r = await api('GET', `${base()}/invoices/${i.id}/print`, null, true); const u = URL.createObjectURL(new Blob([await r.text()], { type: 'text/html' })); window.open(u); }) : ''}</div></div>
    <div class="panel"><div class="row"><div><b>${esc(i.customer_name)}</b><br>Issued ${esc(i.issue_date)}<br>Due ${esc(i.due_date)}</div><div class="n" style="text-align:right">Total<br><b style="font-size:24px">${money(i.total)}</b><br>Balance ${money(i.balance)}</div></div></div>
    <table><tr><th>Description</th><th class="n">Qty</th><th class="n">Unit</th><th class="n">Amount</th></tr>${i.items.map((x) => `<tr><td>${esc(x.description)}</td><td class="n">${x.qty}</td><td class="n">${money(x.unit_price)}</td><td class="n">${money(x.qty * x.unit_price)}</td></tr>`).join('')}
    <tr><td colspan=3 class="n">Subtotal</td><td class="n">${money(i.subtotal)}</td></tr><tr><td colspan=3 class="n">Discount</td><td class="n">${i.discount ? "-" : ""}${money(i.discount)}</td></tr><tr><td colspan=3 class="n">Tax (${i.tax_rate_bp / 100}%)</td><td class="n">${money(i.tax)}</td></tr><tr><td colspan=3 class="n"><b>Total</b></td><td class="n"><b>${money(i.total)}</b></td></tr></table>
    <h2 style="margin-top:20px">Payments</h2>${i.payments.length ? `<table><tr><th>Date</th><th>Method</th><th class="n">Amount</th></tr>${i.payments.map((p) => `<tr><td>${esc(p.paid_on)}</td><td>${esc(p.method)}</td><td class="n">${money(p.amount)}</td></tr>`).join('')}</table>` : '<p style="color:#64708a">No payments yet.</p>'}
    ${i.status === 'sent' && canWrite() && i.balance > 0 ? `<form class="panel" id="pf" style="margin-top:12px"><div class="row"><div><label>Amount</label><input name="amount" type="number" step="0.01" value="${i.balance / 100}"></div><div><label>Method</label><select name="method"><option>bank_transfer</option><option>cash</option><option>card</option></select></div><div style="align-self:end"><button>Record payment</button></div></div></form>` : ''}`;
    const pf = document.getElementById('pf');
    if (pf) pf.onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(pf)); try { await api('POST', `${base()}/invoices/${i.id}/payments`, { amount: Math.round(Number(f.amount) * 100), method: f.method }); render(); } catch (x) { alert(x.message); } };
  },
  async customers(m) {
    const cs = await api('GET', base() + '/customers');
    m.innerHTML = `<h1>Customers</h1>${canWrite() ? `<form class="panel row" id="f"><div><label>Name</label><input name="name" required></div><div><label>Email</label><input name="email" type="email"></div><div style="align-self:end"><button>Add customer</button></div></form>` : ''}
    <table><tr><th>Name</th><th>Email</th><th class="n">Balance</th><th></th></tr>${cs.map((c) => `<tr><td>${esc(c.name)}</td><td>${esc(c.email)}</td><td class="n">${money(c.balance)}</td><td>${canWrite() ? `<a onclick="archiveCustomer(${c.id})">Archive</a>` : ''}</td></tr>`).join('')}</table>`;
    const f = document.getElementById('f'); if (f) f.onsubmit = async (e) => { e.preventDefault(); try { await api('POST', base() + '/customers', Object.fromEntries(new FormData(f))); render(); } catch (x) { alert(x.message); } };
  },
  async recurring(m) {
    const rs = await api('GET', base() + '/recurring');
    m.innerHTML = `<div class="bar"><h1>Recurring invoices</h1>${canWrite() ? '<button id="run">Generate due drafts</button>' : ''}</div>${rs.length ? `<table><tr><th>Frequency</th><th>Next</th><th>Lines</th></tr>${rs.map((r) => `<tr><td>${esc(r.frequency)}</td><td>${esc(r.next_date)}</td><td>${r.items.map((i) => esc(i.description)).join(', ')}</td></tr>`).join('')}</table>` : '<p>No schedules yet. Create one through the API: POST /recurring.</p>'}`;
    const b = document.getElementById('run'); if (b) b.onclick = async () => { const r = await api('POST', base() + '/recurring/run', {}); alert(`${r.created.length} draft(s) created`); render(); };
  },
  async settings(m) {
    const o = S.org;
    const keys = canAdmin() ? await api('GET', base() + '/api-keys') : [];
    const mem = await api('GET', base() + '/members');
    m.innerHTML = `<h1>Settings</h1>${canAdmin() ? `<form class="panel" id="f"><h2>Organization</h2><div class="row"><div><label>Name</label><input name="name" value="${esc(o.name)}"></div><div><label>Currency</label><input name="currency" value="${esc(o.currency)}"></div><div><label>Tax %</label><input name="tax" type="number" step="0.01" value="${o.tax_rate_bp / 100}"></div><div><label>Invoice prefix</label><input name="invoice_prefix" value="${esc(o.invoice_prefix)}"></div></div><p><button>Save</button></p></form>` : ''}
    <div class="panel"><h2>Members</h2><table>${mem.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.email)}</td><td>${esc(x.role)}</td></tr>`).join('')}</table></div>
    ${canAdmin() ? `<div class="panel"><h2>API keys</h2><p style="color:#64708a">Send a key in the <code>x-api-key</code> header. A key is shown once, when created.</p><div id="newkey" class="err" style="color:#13703a;word-break:break-all"></div>
    <table>${keys.map((k) => `<tr><td>${esc(k.name)}</td><td>${esc(k.prefix)}...</td><td>${esc(k.scope)}</td><td>${k.revoked_at ? 'revoked' : `<a onclick="revokeKey(${k.id})">Revoke</a>`}</td></tr>`).join('')}</table>
    <form class="row" id="kf" style="margin-top:10px"><div><label>Name</label><input name="name" required></div><div><label>Scope</label><select name="scope"><option>read</option><option>write</option></select></div><div style="align-self:end"><button>Create key</button></div></form></div>` : ''}`;
    const f = document.getElementById('f');
    if (f) f.onsubmit = async (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(f)); try { await api('PATCH', base(), { name: d.name, currency: d.currency, tax_rate_bp: Math.round(Number(d.tax) * 100), invoice_prefix: d.invoice_prefix }); S.org = await api('GET', base()); alert('Saved'); render(); } catch (x) { alert(x.message); } };
    const kf = document.getElementById('kf');
    if (kf) kf.onsubmit = async (e) => { e.preventDefault(); const k = await api('POST', base() + '/api-keys', Object.fromEntries(new FormData(kf))); document.getElementById('newkey').textContent = 'New key (copy it now): ' + k.key; };
  },
};
window.archiveCustomer = async (id) => { if (confirm('Archive this customer?')) { await api('DELETE', `${base()}/customers/${id}`); render(); } };
window.revokeKey = async (id) => { await api('DELETE', `${base()}/api-keys/${id}`); render(); };
function invTable(rows) {
  if (!rows.length) return '<p style="color:#64708a">Nothing here yet.</p>';
  return `<table><tr><th>Number</th><th>Customer</th><th>Due</th><th>Status</th><th class="n">Total</th><th class="n">Balance</th></tr>${rows.map((r) => `<tr><td><a onclick="go('invoice',${r.id})">${esc(r.number || 'Draft')}</a></td><td>${esc(r.customer_name)}</td><td>${esc(r.due_date)}</td><td>${badge(r.display_status)}</td><td class="n">${money(r.total)}</td><td class="n">${money(r.balance)}</td></tr>`).join('')}</table>`;
}
boot();
