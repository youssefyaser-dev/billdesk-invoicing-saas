import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js';
import { HttpError, ROLE_RANK, validators, rateLimit } from './http.js';
import { computeTotals, addMonths, addDays, today, fmt } from './money.js';

const { str, date, oneOf, int } = validators();
const sha = (s) => createHash('sha256').update(s).digest('hex');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function createApp(db, { secret = 'dev-secret', now = today } = {}) {
  const app = express();
  app.use(express.json({ limit: '200kb' }));
  const wrap = (fn) => (req, res, next) => { try { const r = fn(req, res); if (r?.catch) r.catch(next); } catch (e) { next(e); } };
  const q = (sql, ...a) => db.prepare(sql).all(...a);
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = (fn) => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  const audit = (req, action, entity, entityId, meta) =>
    run('INSERT INTO audit_log (org_id, actor, action, entity, entity_id, meta) VALUES (?,?,?,?,?,?)',
      req.org.id, req.actor, action, entity ?? null, entityId ?? null, meta ? JSON.stringify(meta) : null);

  // ---- auth: session token (users) or API key (machines), resolved per organization
  const authn = (req, _res, next) => {
    const hdr = req.get('authorization') || '';
    const key = req.get('x-api-key');
    if (key) {
      const row = one('SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL', sha(key));
      if (!row) throw new HttpError(401, 'invalid api key');
      run("UPDATE api_keys SET last_used_at = datetime('now') WHERE id = ?", row.id);
      req.auth = { type: 'key', orgId: row.org_id, scope: row.scope, id: row.id };
      return next();
    }
    const data = hdr.startsWith('Bearer ') ? verifyToken(hdr.slice(7), secret) : null;
    if (!data) throw new HttpError(401, 'sign in required');
    req.auth = { type: 'user', userId: data.uid };
    next();
  };
  const orgScope = (minRole = 'viewer') => (req, _res, next) => {
    const orgId = Number(req.params.orgId);
    const org = one('SELECT * FROM orgs WHERE id = ?', orgId);
    let role;
    if (req.auth.type === 'key') {
      if (req.auth.orgId !== orgId) throw new HttpError(404, 'organization not found');
      role = req.auth.scope === 'write' ? 'accountant' : 'viewer';
      req.actor = `key:${req.auth.id}`;
    } else {
      const m = org && one('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', orgId, req.auth.userId);
      if (!m) throw new HttpError(404, 'organization not found'); // never reveal other tenants
      role = m.role;
      req.actor = `user:${req.auth.userId}`;
    }
    if (ROLE_RANK[role] < ROLE_RANK[minRole]) throw new HttpError(403, 'not allowed');
    if (req.auth.type === 'key' && minRole !== 'viewer' && req.method === 'GET') { /* reads are fine */ }
    req.org = org; req.role = role;
    next();
  };
  const noKeys = (req, _res, next) => { if (req.auth.type === 'key') throw new HttpError(403, 'not available to api keys'); next(); };

  // ---- accounts
  const authLimit = rateLimit({ windowMs: 60000, max: 30 });
  const startOrg = (userId, name, cur = 'EGP') => {
    const id = run('INSERT INTO orgs (name, currency) VALUES (?, ?)', name, cur).lastInsertRowid;
    run("INSERT INTO memberships (org_id, user_id, role) VALUES (?, ?, 'owner')", id, userId);
    return Number(id);
  };
  const session = (u) => ({ token: signToken({ uid: u.id }, secret), user: { id: u.id, name: u.name, email: u.email } });
  app.post('/api/auth/register', authLimit, wrap((req, res) => {
    const name = str(req.body.name, 'name', { max: 80 });
    const email = str(req.body.email, 'email', { max: 120 }).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new HttpError(400, 'email is invalid');
    const password = str(req.body.password, 'password', { max: 200 });
    if (password.length < 8) throw new HttpError(400, 'password must be at least 8 characters');
    if (one('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'email already registered');
    const orgName = str(req.body.orgName ?? `${name}'s company`, 'orgName', { max: 80 });
    const out = tx(() => {
      const id = Number(run('INSERT INTO users (name, email, password_hash) VALUES (?,?,?)', name, email, hashPassword(password)).lastInsertRowid);
      const orgId = startOrg(id, orgName);
      return { id, name, email, orgId };
    });
    res.status(201).json({ ...session(out), orgId: out.orgId });
  }));
  app.post('/api/auth/login', authLimit, wrap((req, res) => {
    const u = one('SELECT * FROM users WHERE email = ?', String(req.body.email || '').toLowerCase());
    if (!u || !verifyPassword(String(req.body.password || ''), u.password_hash)) throw new HttpError(401, 'wrong email or password');
    res.json(session(u));
  }));
  app.get('/api/me', authn, noKeys, wrap((req, res) => {
    const user = one('SELECT id, name, email FROM users WHERE id = ?', req.auth.userId);
    const orgs = q('SELECT o.id, o.name, o.currency, m.role FROM memberships m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY o.id', req.auth.userId);
    res.json({ user, orgs });
  }));
  app.post('/api/orgs', authn, noKeys, wrap((req, res) => {
    const id = startOrg(req.auth.userId, str(req.body.name, 'name', { max: 80 }), req.body.currency ? str(req.body.currency, 'currency', { max: 3 }).toUpperCase() : 'EGP');
    res.status(201).json(one('SELECT * FROM orgs WHERE id = ?', id));
  }));

  const O = '/api/orgs/:orgId';
  // ---- organization settings and members
  app.get(O, authn, orgScope(), wrap((req, res) => res.json({ ...req.org, role: req.role })));
  app.patch(O, authn, orgScope('admin'), wrap((req, res) => {
    const b = req.body, o = req.org;
    const next = {
      name: b.name !== undefined ? str(b.name, 'name', { max: 80 }) : o.name,
      currency: b.currency !== undefined ? str(b.currency, 'currency', { max: 3 }).toUpperCase() : o.currency,
      tax_rate_bp: b.tax_rate_bp !== undefined ? int(b.tax_rate_bp, 'tax_rate_bp', { max: 10000 }) : o.tax_rate_bp,
      invoice_prefix: b.invoice_prefix !== undefined ? str(b.invoice_prefix, 'invoice_prefix', { max: 8 }).toUpperCase() : o.invoice_prefix,
      payment_terms_days: b.payment_terms_days !== undefined ? int(b.payment_terms_days, 'payment_terms_days', { max: 365 }) : o.payment_terms_days,
    };
    run('UPDATE orgs SET name=?, currency=?, tax_rate_bp=?, invoice_prefix=?, payment_terms_days=? WHERE id=?', next.name, next.currency, next.tax_rate_bp, next.invoice_prefix, next.payment_terms_days, o.id);
    audit(req, 'org.update', 'org', o.id, b);
    res.json(one('SELECT * FROM orgs WHERE id = ?', o.id));
  }));
  app.get(`${O}/members`, authn, orgScope(), wrap((req, res) =>
    res.json(q('SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? ORDER BY u.id', req.org.id))));
  app.post(`${O}/members`, authn, noKeys, orgScope('admin'), wrap((req, res) => {
    const role = oneOf(req.body.role, ['admin', 'accountant', 'viewer'], 'role');
    const u = one('SELECT id FROM users WHERE email = ?', String(req.body.email || '').toLowerCase());
    if (!u) throw new HttpError(404, 'no user with that email');
    if (one('SELECT 1 FROM memberships WHERE org_id = ? AND user_id = ?', req.org.id, u.id)) throw new HttpError(409, 'already a member');
    if (role === 'admin' && req.role !== 'owner') throw new HttpError(403, 'only the owner can add admins');
    run('INSERT INTO memberships (org_id, user_id, role) VALUES (?,?,?)', req.org.id, u.id, role);
    audit(req, 'member.add', 'user', u.id, { role });
    res.status(201).json({ id: u.id, role });
  }));
  app.patch(`${O}/members/:uid`, authn, noKeys, orgScope('owner'), wrap((req, res) => {
    const uid = Number(req.params.uid);
    const role = oneOf(req.body.role, ['admin', 'accountant', 'viewer'], 'role');
    const m = one('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', req.org.id, uid);
    if (!m) throw new HttpError(404, 'member not found');
    if (m.role === 'owner') throw new HttpError(400, 'the owner role cannot be changed');
    run('UPDATE memberships SET role = ? WHERE org_id = ? AND user_id = ?', role, req.org.id, uid);
    audit(req, 'member.role', 'user', uid, { role });
    res.json({ id: uid, role });
  }));
  app.delete(`${O}/members/:uid`, authn, noKeys, orgScope('admin'), wrap((req, res) => {
    const uid = Number(req.params.uid);
    const m = one('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?', req.org.id, uid);
    if (!m) throw new HttpError(404, 'member not found');
    if (m.role === 'owner') throw new HttpError(400, 'the owner cannot be removed');
    if (m.role === 'admin' && req.role !== 'owner') throw new HttpError(403, 'only the owner can remove admins');
    run('DELETE FROM memberships WHERE org_id = ? AND user_id = ?', req.org.id, uid);
    audit(req, 'member.remove', 'user', uid);
    res.status(204).end();
  }));

  // ---- API keys (the secret is shown once; only a hash is stored)
  app.get(`${O}/api-keys`, authn, noKeys, orgScope('admin'), wrap((req, res) =>
    res.json(q('SELECT id, name, prefix, scope, created_at, last_used_at, revoked_at FROM api_keys WHERE org_id = ? ORDER BY id', req.org.id))));
  app.post(`${O}/api-keys`, authn, noKeys, orgScope('admin'), wrap((req, res) => {
    const name = str(req.body.name, 'name', { max: 60 });
    const scope = oneOf(req.body.scope ?? 'read', ['read', 'write'], 'scope');
    const key = 'bd_' + randomBytes(24).toString('base64url');
    const id = Number(run('INSERT INTO api_keys (org_id, name, prefix, key_hash, scope, created_by) VALUES (?,?,?,?,?,?)', req.org.id, name, key.slice(0, 8), sha(key), scope, req.auth.userId).lastInsertRowid);
    audit(req, 'apikey.create', 'api_key', id, { scope });
    res.status(201).json({ id, name, scope, key });
  }));
  app.delete(`${O}/api-keys/:id`, authn, noKeys, orgScope('admin'), wrap((req, res) => {
    const r = run("UPDATE api_keys SET revoked_at = datetime('now') WHERE id = ? AND org_id = ? AND revoked_at IS NULL", Number(req.params.id), req.org.id);
    if (!r.changes) throw new HttpError(404, 'key not found');
    audit(req, 'apikey.revoke', 'api_key', Number(req.params.id));
    res.status(204).end();
  }));

  // ---- customers
  const customerBody = (b) => ({ name: str(b.name, 'name', { max: 120 }), email: str(b.email ?? '', 'email', { max: 120, required: false }) || null, address: str(b.address ?? '', 'address', { max: 300, required: false }) || null });
  app.get(`${O}/customers`, authn, orgScope(), wrap((req, res) => {
    const term = `%${String(req.query.q || '').trim()}%`;
    res.json(q(`SELECT c.*, COALESCE((SELECT SUM(i.total - i.paid) FROM invoices i WHERE i.customer_id = c.id AND i.status = 'sent'), 0) AS balance
                FROM customers c WHERE c.org_id = ? AND c.archived = 0 AND (c.name LIKE ? OR c.email LIKE ?) ORDER BY c.name`, req.org.id, term, term));
  }));
  app.post(`${O}/customers`, authn, orgScope('accountant'), wrap((req, res) => {
    const c = customerBody(req.body);
    const id = Number(run('INSERT INTO customers (org_id, name, email, address) VALUES (?,?,?,?)', req.org.id, c.name, c.email, c.address).lastInsertRowid);
    audit(req, 'customer.create', 'customer', id);
    res.status(201).json(one('SELECT * FROM customers WHERE id = ?', id));
  }));
  const customerOf = (req) => { const c = one('SELECT * FROM customers WHERE id = ? AND org_id = ?', Number(req.params.id), req.org.id); if (!c) throw new HttpError(404, 'customer not found'); return c; };
  app.get(`${O}/customers/:id`, authn, orgScope(), wrap((req, res) => res.json(customerOf(req))));
  app.patch(`${O}/customers/:id`, authn, orgScope('accountant'), wrap((req, res) => {
    const c = customerOf(req); const n = customerBody({ ...c, ...req.body });
    run('UPDATE customers SET name=?, email=?, address=? WHERE id=?', n.name, n.email, n.address, c.id);
    audit(req, 'customer.update', 'customer', c.id);
    res.json(one('SELECT * FROM customers WHERE id = ?', c.id));
  }));
  app.delete(`${O}/customers/:id`, authn, orgScope('accountant'), wrap((req, res) => {
    const c = customerOf(req);
    run('UPDATE customers SET archived = 1 WHERE id = ?', c.id); // kept for invoice history
    audit(req, 'customer.archive', 'customer', c.id);
    res.status(204).end();
  }));

  // ---- invoices
  const readItems = (items) => {
    if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'at least one line item is required');
    if (items.length > 100) throw new HttpError(400, 'too many line items');
    return items.map((i, n) => ({ position: n, description: str(i.description, 'description', { max: 200 }), qty: int(i.qty ?? 1, 'qty', { min: 1, max: 1e6 }), unit_price: int(i.unit_price, 'unit_price', { min: 0, max: 1e11 }) }));
  };
  const withDisplay = (inv) => ({ ...inv, balance: inv.total - inv.paid, display_status: inv.status === 'sent' && inv.due_date < now() ? 'overdue' : inv.status });
  const loadInvoice = (req, id = req.params.id) => {
    const inv = one('SELECT i.*, c.name AS customer_name, c.email AS customer_email FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.id = ? AND i.org_id = ?', Number(id), req.org.id);
    if (!inv) throw new HttpError(404, 'invoice not found');
    return { ...withDisplay(inv), items: q('SELECT description, qty, unit_price, qty * unit_price AS line_total FROM invoice_items WHERE invoice_id = ? ORDER BY position', inv.id), payments: q('SELECT id, amount, method, paid_on, note FROM payments WHERE invoice_id = ? ORDER BY id', inv.id) };
  };
  const checkCustomer = (req, id) => { const c = one('SELECT id FROM customers WHERE id = ? AND org_id = ? AND archived = 0', Number(id), req.org.id); if (!c) throw new HttpError(400, 'customer not found'); return c.id; };
  const createInvoice = (req, { customer_id, items, issue_date, due_date, discount_bp = 0, notes = '', recurring_id = null }) => {
    const lines = readItems(items);
    const issue = date(issue_date, 'issue_date') ?? now();
    const due = date(due_date, 'due_date') ?? addDays(issue, req.org.payment_terms_days);
    if (due < issue) throw new HttpError(400, 'due_date is before issue_date');
    const dbp = int(discount_bp, 'discount_bp', { max: 10000 });
    const t = computeTotals(lines, dbp, req.org.tax_rate_bp);
    return tx(() => {
      const id = Number(run('INSERT INTO invoices (org_id, customer_id, issue_date, due_date, notes, discount_bp, tax_rate_bp, subtotal, discount, tax, total, recurring_id, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
        req.org.id, checkCustomer(req, customer_id), issue, due, str(notes, 'notes', { max: 1000, required: false }), dbp, req.org.tax_rate_bp, t.subtotal, t.discount, t.tax, t.total, recurring_id, req.auth.userId ?? null).lastInsertRowid);
      lines.forEach((l) => run('INSERT INTO invoice_items (invoice_id, position, description, qty, unit_price) VALUES (?,?,?,?,?)', id, l.position, l.description, l.qty, l.unit_price));
      audit(req, 'invoice.create', 'invoice', id, { total: t.total });
      return id;
    });
  };
  app.get(`${O}/invoices`, authn, orgScope(), wrap((req, res) => {
    const where = ['i.org_id = ?']; const args = [req.org.id];
    if (req.query.customer_id) { where.push('i.customer_id = ?'); args.push(Number(req.query.customer_id)); }
    if (req.query.q) { where.push('(i.number LIKE ? OR c.name LIKE ?)'); args.push(`%${req.query.q}%`, `%${req.query.q}%`); }
    const rows = q(`SELECT i.*, c.name AS customer_name FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE ${where.join(' AND ')} ORDER BY i.id DESC LIMIT 500`, ...args).map(withDisplay);
    const st = req.query.status;
    res.json(st ? rows.filter((r) => r.display_status === st) : rows);
  }));
  app.post(`${O}/invoices`, authn, orgScope('accountant'), wrap((req, res) => res.status(201).json(loadInvoice(req, createInvoice(req, req.body)))));
  app.get(`${O}/invoices/:id`, authn, orgScope(), wrap((req, res) => res.json(loadInvoice(req))));
  app.patch(`${O}/invoices/:id`, authn, orgScope('accountant'), wrap((req, res) => {
    const inv = loadInvoice(req);
    if (inv.status !== 'draft') throw new HttpError(409, 'only draft invoices can be edited');
    const b = { customer_id: inv.customer_id, items: inv.items, issue_date: inv.issue_date, due_date: inv.due_date, discount_bp: inv.discount_bp, notes: inv.notes, ...req.body };
    const lines = readItems(b.items); const dbp = int(b.discount_bp, 'discount_bp', { max: 10000 });
    const issue = date(b.issue_date, 'issue_date'), due = date(b.due_date, 'due_date');
    if (due < issue) throw new HttpError(400, 'due_date is before issue_date');
    const t = computeTotals(lines, dbp, req.org.tax_rate_bp);
    tx(() => {
      run('UPDATE invoices SET customer_id=?, issue_date=?, due_date=?, notes=?, discount_bp=?, tax_rate_bp=?, subtotal=?, discount=?, tax=?, total=? WHERE id=?', checkCustomer(req, b.customer_id), issue, due, str(b.notes, 'notes', { max: 1000, required: false }), dbp, req.org.tax_rate_bp, t.subtotal, t.discount, t.tax, t.total, inv.id);
      run('DELETE FROM invoice_items WHERE invoice_id = ?', inv.id);
      lines.forEach((l) => run('INSERT INTO invoice_items (invoice_id, position, description, qty, unit_price) VALUES (?,?,?,?,?)', inv.id, l.position, l.description, l.qty, l.unit_price));
      audit(req, 'invoice.update', 'invoice', inv.id);
    });
    res.json(loadInvoice(req));
  }));
  app.delete(`${O}/invoices/:id`, authn, orgScope('accountant'), wrap((req, res) => {
    const inv = loadInvoice(req);
    if (inv.status !== 'draft') throw new HttpError(409, 'only draft invoices can be deleted; void it instead');
    run('DELETE FROM invoices WHERE id = ?', inv.id);
    audit(req, 'invoice.delete', 'invoice', inv.id);
    res.status(204).end();
  }));
  app.post(`${O}/invoices/:id/send`, authn, orgScope('accountant'), wrap((req, res) => {
    const inv = loadInvoice(req);
    if (inv.status !== 'draft') throw new HttpError(409, 'invoice was already sent');
    if (inv.total <= 0) throw new HttpError(400, 'invoice total must be greater than zero');
    tx(() => { // numbers are gapless per organization and assigned only when sent
      const org = one('SELECT next_number, invoice_prefix FROM orgs WHERE id = ?', req.org.id);
      const number = `${org.invoice_prefix}-${String(org.next_number).padStart(4, '0')}`;
      run('UPDATE orgs SET next_number = next_number + 1 WHERE id = ?', req.org.id);
      run("UPDATE invoices SET status = 'sent', number = ? WHERE id = ?", number, inv.id);
      audit(req, 'invoice.send', 'invoice', inv.id, { number });
    });
    res.json(loadInvoice(req));
  }));
  app.post(`${O}/invoices/:id/payments`, authn, orgScope('accountant'), wrap((req, res) => {
    const inv = loadInvoice(req);
    if (inv.status !== 'sent') throw new HttpError(409, 'payments can only be recorded on sent invoices');
    const amount = int(req.body.amount, 'amount', { min: 1, max: 1e11 });
    if (amount > inv.balance) throw new HttpError(400, 'payment is larger than the balance');
    tx(() => {
      run('INSERT INTO payments (org_id, invoice_id, amount, method, paid_on, note) VALUES (?,?,?,?,?,?)', req.org.id, inv.id, amount, oneOf(req.body.method ?? 'bank_transfer', ['cash', 'bank_transfer', 'card', 'other'], 'method'), date(req.body.paid_on, 'paid_on') ?? now(), str(req.body.note ?? '', 'note', { max: 200, required: false }));
      const paid = inv.paid + amount;
      run('UPDATE invoices SET paid = ?, status = ? WHERE id = ?', paid, paid === inv.total ? 'paid' : 'sent', inv.id);
      audit(req, 'payment.add', 'invoice', inv.id, { amount });
    });
    res.status(201).json(loadInvoice(req));
  }));
  app.post(`${O}/invoices/:id/void`, authn, orgScope('admin'), wrap((req, res) => {
    const inv = loadInvoice(req);
    if (inv.status === 'void') throw new HttpError(409, 'already void');
    if (inv.paid > 0) throw new HttpError(409, 'invoices with payments cannot be voided');
    run("UPDATE invoices SET status = 'void' WHERE id = ?", inv.id);
    audit(req, 'invoice.void', 'invoice', inv.id);
    res.json(loadInvoice(req));
  }));
  app.get(`${O}/invoices/:id/print`, authn, orgScope(), wrap((req, res) => {
    const inv = loadInvoice(req); const cur = req.org.currency;
    const rows = inv.items.map((i) => `<tr><td>${esc(i.description)}</td><td class=n>${i.qty}</td><td class=n>${fmt(i.unit_price, cur)}</td><td class=n>${fmt(i.line_total, cur)}</td></tr>`).join('');
    res.type('html').send(`<!doctype html><meta charset=utf-8><title>${esc(inv.number || 'Draft')}</title><style>body{font:14px system-ui;max-width:720px;margin:40px auto;color:#111}table{width:100%;border-collapse:collapse}td,th{padding:8px;border-bottom:1px solid #ddd;text-align:left}.n{text-align:right}h1{margin:0}.tot td{border:0}</style>
<h1>${esc(req.org.name)}</h1><p>Invoice <b>${esc(inv.number || 'DRAFT')}</b> &middot; ${esc(inv.display_status)}<br>Issued ${inv.issue_date} &middot; Due ${inv.due_date}</p><p>Bill to: <b>${esc(inv.customer_name)}</b></p>
<table><tr><th>Description</th><th class=n>Qty</th><th class=n>Unit</th><th class=n>Amount</th></tr>${rows}
<tr class=tot><td colspan=3 class=n>Subtotal</td><td class=n>${fmt(inv.subtotal, cur)}</td></tr><tr class=tot><td colspan=3 class=n>Discount</td><td class=n>-${fmt(inv.discount, cur)}</td></tr>
<tr class=tot><td colspan=3 class=n>Tax (${inv.tax_rate_bp / 100}%)</td><td class=n>${fmt(inv.tax, cur)}</td></tr><tr class=tot><td colspan=3 class=n><b>Total</b></td><td class=n><b>${fmt(inv.total, cur)}</b></td></tr>
<tr class=tot><td colspan=3 class=n>Paid</td><td class=n>${fmt(inv.paid, cur)}</td></tr><tr class=tot><td colspan=3 class=n><b>Balance due</b></td><td class=n><b>${fmt(inv.balance, cur)}</b></td></tr></table><p>${esc(inv.notes)}</p>`);
  }));

  // ---- reports
  app.get(`${O}/reports/summary`, authn, orgScope(), wrap((req, res) => {
    const rows = q("SELECT * FROM invoices WHERE org_id = ? AND status IN ('sent','paid')", req.org.id).map(withDisplay);
    const open = rows.filter((r) => r.status === 'sent');
    const byMonth = {};
    q('SELECT substr(paid_on,1,7) AS month, SUM(amount) AS amount FROM payments WHERE org_id = ? GROUP BY 1 ORDER BY 1', req.org.id).forEach((r) => { byMonth[r.month] = r.amount; });
    res.json({
      currency: req.org.currency,
      outstanding: open.reduce((s, r) => s + r.balance, 0),
      overdue: open.filter((r) => r.display_status === 'overdue').reduce((s, r) => s + r.balance, 0),
      collected: rows.reduce((s, r) => s + r.paid, 0),
      invoiced: rows.reduce((s, r) => s + r.total, 0),
      counts: { draft: one("SELECT COUNT(*) n FROM invoices WHERE org_id = ? AND status = 'draft'", req.org.id).n, open: open.length, paid: rows.filter((r) => r.status === 'paid').length },
      collected_by_month: byMonth,
    });
  }));
  app.get(`${O}/reports/aging`, authn, orgScope(), wrap((req, res) => {
    const buckets = { current: 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };
    const t = new Date(now() + 'T00:00:00Z').getTime();
    for (const r of q("SELECT due_date, total - paid AS bal FROM invoices WHERE org_id = ? AND status = 'sent'", req.org.id)) {
      const days = Math.floor((t - new Date(r.due_date + 'T00:00:00Z').getTime()) / 86400000);
      buckets[days <= 0 ? 'current' : days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+'] += r.bal;
    }
    res.json({ currency: req.org.currency, buckets });
  }));
  app.get(`${O}/reports/invoices.csv`, authn, orgScope('accountant'), wrap((req, res) => {
    const safe = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = q('SELECT i.number, i.status, c.name AS customer, i.issue_date, i.due_date, i.subtotal, i.discount, i.tax, i.total, i.paid FROM invoices i JOIN customers c ON c.id = i.customer_id WHERE i.org_id = ? ORDER BY i.id', req.org.id);
    const head = ['number', 'status', 'customer', 'issue_date', 'due_date', 'subtotal', 'discount', 'tax', 'total', 'paid'];
    res.type('text/csv').send([head.join(','), ...rows.map((r) => head.map((h) => safe(r[h])).join(','))].join('\n'));
  }));

  // ---- recurring invoices
  app.get(`${O}/recurring`, authn, orgScope(), wrap((req, res) => res.json(q('SELECT * FROM recurring WHERE org_id = ? ORDER BY id', req.org.id).map((r) => ({ ...r, items: JSON.parse(r.items) })))));
  app.post(`${O}/recurring`, authn, orgScope('accountant'), wrap((req, res) => {
    const items = readItems(req.body.items);
    const id = Number(run('INSERT INTO recurring (org_id, customer_id, frequency, next_run, items) VALUES (?,?,?,?,?)', req.org.id, checkCustomer(req, req.body.customer_id), oneOf(req.body.frequency, ['weekly', 'monthly'], 'frequency'), date(req.body.start_date, 'start_date') ?? now(), JSON.stringify(items)).lastInsertRowid);
    audit(req, 'recurring.create', 'recurring', id);
    res.status(201).json(one('SELECT * FROM recurring WHERE id = ?', id));
  }));
  // Creates one draft per missed period, then advances next_run. Safe to call repeatedly.
  app.post(`${O}/recurring/run`, authn, orgScope('accountant'), wrap((req, res) => {
    const asOf = date(req.body.as_of, 'as_of') ?? now();
    const created = [];
    for (const r of q('SELECT * FROM recurring WHERE org_id = ? AND active = 1', req.org.id)) {
      let next = r.next_run;
      while (next <= asOf && created.length < 200) {
        created.push(createInvoice(req, { customer_id: r.customer_id, items: JSON.parse(r.items), issue_date: next, recurring_id: r.id }));
        next = r.frequency === 'weekly' ? addDays(next, 7) : addMonths(next, 1);
      }
      run('UPDATE recurring SET next_run = ? WHERE id = ?', next, r.id);
    }
    res.json({ created });
  }));
  app.delete(`${O}/recurring/:id`, authn, orgScope('accountant'), wrap((req, res) => {
    const r = run('UPDATE recurring SET active = 0 WHERE id = ? AND org_id = ?', Number(req.params.id), req.org.id);
    if (!r.changes) throw new HttpError(404, 'schedule not found');
    res.status(204).end();
  }));

  app.get(`${O}/audit`, authn, noKeys, orgScope('admin'), wrap((req, res) =>
    res.json(q('SELECT id, actor, action, entity, entity_id, meta, created_at FROM audit_log WHERE org_id = ? ORDER BY id DESC LIMIT 200', req.org.id))));

  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'not found')));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
