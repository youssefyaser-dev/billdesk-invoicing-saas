import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

async function seed(s, t) {
  const c = await s.customer(t);
  const mk = async (extra, pay) => {
    const i = await s.invoice(t, c.id, extra);
    await s.call('POST', `${t.base}/invoices/${i.id}/send`, null, t.token);
    if (pay) await s.call('POST', `${t.base}/invoices/${i.id}/payments`, { amount: pay, paid_on: '2026-05-20' }, t.token);
    return i;
  };
  await mk({ issue_date: '2026-06-10', due_date: '2026-06-25' });            // current, 22800
  await mk({ issue_date: '2026-05-01', due_date: '2026-06-05' }, 10000);     // 10 days late, 12800 due
  await mk({ issue_date: '2026-03-01', due_date: '2026-04-01' });            // 75 days late
  await mk({ issue_date: '2026-01-01', due_date: '2026-02-01' }, 22800);     // paid
  await s.invoice(t, c.id);                                                   // draft
}

test('summary and aging add up', async () => {
  const s = await start(); const t = await s.signup(); await seed(s, t);
  const sum = (await s.call('GET', `${t.base}/reports/summary`, null, t.token)).body;
  assert.equal(sum.outstanding, 22800 + 12800 + 22800);
  assert.equal(sum.overdue, 12800 + 22800);
  assert.equal(sum.collected, 10000 + 22800);
  assert.equal(sum.invoiced, 4 * 22800);
  assert.deepEqual(sum.counts, { draft: 1, open: 3, paid: 1 });
  assert.equal(sum.collected_by_month['2026-05'], 32800);
  const ag = (await s.call('GET', `${t.base}/reports/aging`, null, t.token)).body.buckets;
  assert.deepEqual(ag, { current: 22800, '1-30': 12800, '31-60': 0, '61-90': 22800, '90+': 0 });
  s.close();
});

test('csv export is formula-safe and restricted to accountants and up', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t, '=HYPERLINK("x")');
  await s.invoice(t, c.id);
  const r = await s.call('GET', `${t.base}/reports/invoices.csv`, null, t.token);
  assert.match(r.headers.get('content-type'), /csv/);
  assert.ok(r.body.split('\n')[0].startsWith('number,status,customer'));
  assert.ok(r.body.includes(`"'=HYPERLINK(""x"")"`));
  const ro = (await s.call('POST', `${t.base}/api-keys`, { name: 'r', scope: 'read' }, t.token)).body;
  assert.equal((await s.call('GET', `${t.base}/reports/invoices.csv`, null, ro.key)).status, 403);
  s.close();
});

test('recurring schedules create one draft per missed period and are idempotent', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const r = await s.call('POST', `${t.base}/recurring`, { customer_id: c.id, frequency: 'monthly', start_date: '2026-01-31', items: [{ description: 'Retainer', qty: 1, unit_price: 100000 }] }, t.token);
  assert.equal(r.status, 201);
  const run1 = (await s.call('POST', `${t.base}/recurring/run`, { as_of: '2026-04-30' }, t.token)).body;
  assert.equal(run1.created.length, 4); // Jan 31, Feb 28, Mar 28, Apr 28
  const dates = (await s.call('GET', `${t.base}/invoices`, null, t.token)).body.map((i) => i.issue_date).sort();
  assert.deepEqual(dates, ['2026-01-31', '2026-02-28', '2026-03-28', '2026-04-28']);
  assert.equal((await s.call('POST', `${t.base}/recurring/run`, { as_of: '2026-04-30' }, t.token)).body.created.length, 0);
  assert.equal((await s.call('POST', `${t.base}/recurring/run`, { as_of: '2026-05-28' }, t.token)).body.created.length, 1);
  await s.call('DELETE', `${t.base}/recurring/${r.body.id}`, null, t.token);
  assert.equal((await s.call('POST', `${t.base}/recurring/run`, { as_of: '2027-01-01' }, t.token)).body.created.length, 0);
  s.close();
});

test('audit log records who did what, for admins only', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const i = await s.invoice(t, c.id);
  await s.call('POST', `${t.base}/invoices/${i.id}/send`, null, t.token);
  const log = (await s.call('GET', `${t.base}/audit`, null, t.token)).body;
  assert.deepEqual(log.map((l) => l.action).slice(0, 3), ['invoice.send', 'invoice.create', 'customer.create']);
  assert.ok(log.every((l) => l.actor === `user:${t.uid}`));
  const key = (await s.call('POST', `${t.base}/api-keys`, { name: 'k', scope: 'write' }, t.token)).body;
  await s.call('POST', `${t.base}/customers`, { name: 'via key' }, key.key);
  assert.match((await s.call('GET', `${t.base}/audit`, null, t.token)).body[0].actor, /^key:/);
  s.close();
});

test('registration and login validation', async () => {
  const s = await start();
  const reg = (b) => s.call('POST', '/api/auth/register', b);
  assert.equal((await reg({ name: 'A', email: 'bad', password: 'password123' })).status, 400);
  assert.equal((await reg({ name: 'A', email: 'a@b.co', password: 'short' })).status, 400);
  assert.equal((await reg({ name: 'A', email: 'a@b.co', password: 'password123' })).status, 201);
  assert.equal((await reg({ name: 'A', email: 'A@b.co', password: 'password123' })).status, 409);
  assert.equal((await s.call('POST', '/api/auth/login', { email: 'a@b.co', password: 'nope' })).status, 401);
  assert.equal((await s.call('POST', '/api/auth/login', { email: 'A@B.co', password: 'password123' })).status, 200);
  assert.equal(s.db.prepare('SELECT password_hash h FROM users').get().h.includes('password123'), false);
  s.close();
});
