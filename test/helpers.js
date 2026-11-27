import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';

export async function start(opts = {}) {
  const db = openDb();
  const app = createApp(db, { secret: 'test-secret', now: () => '2026-06-15', ...opts });
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, auth) => {
    const headers = { 'content-type': 'application/json' };
    if (auth?.startsWith('bd_')) headers['x-api-key'] = auth; else if (auth) headers.authorization = `Bearer ${auth}`;
    const res = await fetch(base + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let parsed = text; try { parsed = text ? JSON.parse(text) : null; } catch { /* csv or html */ }
    return { status: res.status, body: parsed, headers: res.headers };
  };
  let n = 0;
  const signup = async (orgName = 'Acme') => {
    n += 1;
    const r = await call('POST', '/api/auth/register', { name: `User ${n}`, email: `u${n}@example.com`, password: 'password123', orgName });
    return { token: r.body.token, uid: r.body.user.id, org: r.body.orgId, base: `/api/orgs/${r.body.orgId}` };
  };
  const customer = async (t, name = 'Client') => (await call('POST', `${t.base}/customers`, { name, email: 'c@example.com' }, t.token)).body;
  const invoice = async (t, customerId, extra = {}) => (await call('POST', `${t.base}/invoices`, { customer_id: customerId, items: [{ description: 'Work', qty: 2, unit_price: 10000 }], ...extra }, t.token)).body;
  return { call, db, signup, customer, invoice, close: () => { server.closeAllConnections?.(); server.close(); } };
}
