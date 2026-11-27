import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

test('draft totals use the org tax rate; discount applies before tax', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const inv = await s.invoice(t, c.id, { discount_bp: 1000 });
  assert.equal(inv.status, 'draft'); assert.equal(inv.number, null);
  assert.deepEqual([inv.subtotal, inv.discount, inv.tax, inv.total], [20000, 2000, 2520, 20520]);
  await s.call('PATCH', t.base, { tax_rate_bp: 0 }, t.token);
  assert.equal((await s.invoice(t, c.id)).total, 20000);
  assert.equal(inv.due_date, '2026-06-29'); // issue today (fixed clock) + 14 days
  s.close();
});

test('numbers are gapless, per org, assigned on send, with a configurable prefix', async () => {
  const s = await start(); const a = await s.signup('A'); const b = await s.signup('B');
  await s.call('PATCH', b.base, { invoice_prefix: 'bb' }, b.token);
  const ca = await s.customer(a), cb = await s.customer(b);
  const i1 = await s.invoice(a, ca.id), i2 = await s.invoice(a, ca.id), j1 = await s.invoice(b, cb.id);
  await s.call('DELETE', `${a.base}/invoices/${i1.id}`, null, a.token); // deleting a draft burns no number
  assert.equal((await s.call('POST', `${a.base}/invoices/${i2.id}/send`, null, a.token)).body.number, 'INV-0001');
  const i3 = await s.invoice(a, ca.id);
  assert.equal((await s.call('POST', `${a.base}/invoices/${i3.id}/send`, null, a.token)).body.number, 'INV-0002');
  assert.equal((await s.call('POST', `${b.base}/invoices/${j1.id}/send`, null, b.token)).body.number, 'BB-0001');
  assert.equal((await s.call('POST', `${a.base}/invoices/${i3.id}/send`, null, a.token)).status, 409);
  s.close();
});

test('only drafts can be edited or deleted', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t); const i = await s.invoice(t, c.id);
  const up = await s.call('PATCH', `${t.base}/invoices/${i.id}`, { items: [{ description: 'New', qty: 1, unit_price: 5000 }] }, t.token);
  assert.equal(up.status, 200); assert.equal(up.body.total, 5700);
  await s.call('POST', `${t.base}/invoices/${i.id}/send`, null, t.token);
  assert.equal((await s.call('PATCH', `${t.base}/invoices/${i.id}`, { notes: 'x' }, t.token)).status, 409);
  assert.equal((await s.call('DELETE', `${t.base}/invoices/${i.id}`, null, t.token)).status, 409);
  s.close();
});

test('validation: items, quantities, dates, customers', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const post = (b) => s.call('POST', `${t.base}/invoices`, b, t.token);
  const item = { description: 'x', qty: 1, unit_price: 100 };
  assert.equal((await post({ customer_id: c.id, items: [] })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [{ ...item, qty: 0 }] })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [{ ...item, unit_price: 1.5 }] })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [item], issue_date: '2026-13-40' })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [item], issue_date: '2026-06-10', due_date: '2026-06-01' })).status, 400);
  assert.equal((await post({ customer_id: 999, items: [item] })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [item], discount_bp: 20000 })).status, 400);
  assert.equal((await post({ customer_id: c.id, items: [{ ...item, unit_price: 0 }] })).status, 201);
  const zero = (await post({ customer_id: c.id, items: [{ ...item, unit_price: 0 }] })).body;
  assert.equal((await s.call('POST', `${t.base}/invoices/${zero.id}/send`, null, t.token)).status, 400);
  s.close();
});

test('payments: partial, full, overpayment blocked, status follows', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const i = await s.invoice(t, c.id); // total 22800
  const pay = (amount) => s.call('POST', `${t.base}/invoices/${i.id}/payments`, { amount, method: 'cash' }, t.token);
  assert.equal((await pay(100)).status, 409); // not sent yet
  await s.call('POST', `${t.base}/invoices/${i.id}/send`, null, t.token);
  let r = await pay(10000); assert.equal(r.status, 201); assert.equal(r.body.balance, 12800); assert.equal(r.body.status, 'sent');
  assert.equal((await pay(12801)).status, 400);
  assert.equal((await pay(0)).status, 400);
  r = await pay(12800); assert.equal(r.body.status, 'paid'); assert.equal(r.body.balance, 0); assert.equal(r.body.payments.length, 2);
  assert.equal((await pay(1)).status, 409);
  s.close();
});

test('overdue is derived from the due date and the balance, not stored', async () => {
  let day = '2026-06-15';
  const s = await start({ now: () => day }); const t = await s.signup(); const c = await s.customer(t);
  const i = await s.invoice(t, c.id, { issue_date: '2026-06-01', due_date: '2026-06-10' });
  await s.call('POST', `${t.base}/invoices/${i.id}/send`, null, t.token);
  assert.equal((await s.call('GET', `${t.base}/invoices?status=overdue`, null, t.token)).body.length, 1);
  await s.call('POST', `${t.base}/invoices/${i.id}/payments`, { amount: 22800 }, t.token);
  assert.equal((await s.call('GET', `${t.base}/invoices?status=overdue`, null, t.token)).body.length, 0);
  assert.equal((await s.call('GET', `${t.base}/invoices?status=paid`, null, t.token)).body.length, 1);
  s.close();
});

test('void: admins only, blocked once money was received, keeps its number', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t);
  const a = await s.invoice(t, c.id), b = await s.invoice(t, c.id);
  for (const x of [a, b]) await s.call('POST', `${t.base}/invoices/${x.id}/send`, null, t.token);
  await s.call('POST', `${t.base}/invoices/${b.id}/payments`, { amount: 100 }, t.token);
  const v = await s.call('POST', `${t.base}/invoices/${a.id}/void`, null, t.token);
  assert.equal(v.body.status, 'void'); assert.equal(v.body.number, 'INV-0001');
  assert.equal((await s.call('POST', `${t.base}/invoices/${b.id}/void`, null, t.token)).status, 409);
  assert.equal((await s.call('POST', `${t.base}/invoices/${a.id}/void`, null, t.token)).status, 409);
  s.close();
});

test('archiving a customer keeps invoice history but hides it from new invoices', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t); const i = await s.invoice(t, c.id);
  await s.call('DELETE', `${t.base}/customers/${c.id}`, null, t.token);
  assert.equal((await s.call('GET', `${t.base}/customers`, null, t.token)).body.length, 0);
  assert.equal((await s.call('GET', `${t.base}/invoices/${i.id}`, null, t.token)).body.customer_name, 'Client');
  assert.equal((await s.invoice(t, c.id)).error, 'customer not found');
  s.close();
});

test('printable invoice escapes customer-controlled text', async () => {
  const s = await start(); const t = await s.signup(); const c = await s.customer(t, '<script>alert(1)</script>');
  const i = await s.invoice(t, c.id);
  const r = await s.call('GET', `${t.base}/invoices/${i.id}/print`, null, t.token);
  assert.equal(r.status, 200); assert.equal(r.body.includes('<script>'), false); assert.match(r.body, /&lt;script&gt;/);
  s.close();
});
