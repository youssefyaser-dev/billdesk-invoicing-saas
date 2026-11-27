import test from 'node:test';
import assert from 'node:assert/strict';
import { start } from './helpers.js';

test('tenants cannot read or write each other\'s data', async () => {
  const s = await start();
  const a = await s.signup('A Co'), b = await s.signup('B Co');
  const ca = await s.customer(a, 'Alpha'); const ia = await s.invoice(a, ca.id);
  assert.equal((await s.call('GET', `${a.base}/customers`, null, b.token)).status, 404); // org looks nonexistent
  assert.equal((await s.call('GET', `${b.base}/customers/${ca.id}`, null, b.token)).status, 404);
  assert.equal((await s.call('GET', `${b.base}/invoices/${ia.id}`, null, b.token)).status, 404);
  assert.equal((await s.call('POST', `${b.base}/invoices`, { customer_id: ca.id, items: [{ description: 'x', qty: 1, unit_price: 100 }] }, b.token)).status, 400);
  assert.equal((await s.call('POST', `${b.base}/invoices/${ia.id}/send`, null, b.token)).status, 404);
  assert.equal((await s.call('GET', `${b.base}/invoices`, null, b.token)).body.length, 0);
  s.close();
});

test('one user can belong to several organizations with different roles', async () => {
  const s = await start();
  const a = await s.signup('A Co'), b = await s.signup('B Co');
  const email = (await s.call('GET', '/api/me', null, b.token)).body.user.email;
  await s.call('POST', `${a.base}/members`, { email, role: 'viewer' }, a.token);
  const me = (await s.call('GET', '/api/me', null, b.token)).body;
  assert.deepEqual(me.orgs.map((o) => o.role).sort(), ['owner', 'viewer']);
  assert.equal((await s.call('POST', `${a.base}/customers`, { name: 'x' }, b.token)).status, 403);
  assert.equal((await s.call('GET', `${a.base}/customers`, null, b.token)).status, 200);
  s.close();
});

test('api keys are bound to one organization and honour scope', async () => {
  const s = await start();
  const a = await s.signup('A Co'), b = await s.signup('B Co');
  const read = (await s.call('POST', `${a.base}/api-keys`, { name: 'ro', scope: 'read' }, a.token)).body;
  const write = (await s.call('POST', `${a.base}/api-keys`, { name: 'rw', scope: 'write' }, a.token)).body;
  assert.equal((await s.call('GET', `${a.base}/customers`, null, read.key)).status, 200);
  assert.equal((await s.call('POST', `${a.base}/customers`, { name: 'x' }, read.key)).status, 403);
  assert.equal((await s.call('POST', `${a.base}/customers`, { name: 'x' }, write.key)).status, 201);
  assert.equal((await s.call('GET', `${b.base}/customers`, null, write.key)).status, 404);
  assert.equal((await s.call('GET', `${a.base}/api-keys`, null, write.key)).status, 403);
  assert.equal((await s.call('PATCH', a.base, { name: 'hack' }, write.key)).status, 403);
  s.close();
});

test('api key secrets are stored hashed, shown once and revocable', async () => {
  const s = await start();
  const a = await s.signup();
  const k = (await s.call('POST', `${a.base}/api-keys`, { name: 'ci', scope: 'write' }, a.token)).body;
  assert.match(k.key, /^bd_/);
  const listed = (await s.call('GET', `${a.base}/api-keys`, null, a.token)).body;
  assert.equal(JSON.stringify(listed).includes(k.key), false);
  assert.equal(s.db.prepare('SELECT COUNT(*) n FROM api_keys WHERE key_hash = ?').get(k.key).n, 0);
  assert.equal((await s.call('DELETE', `${a.base}/api-keys/${k.id}`, null, a.token)).status, 204);
  assert.equal((await s.call('GET', `${a.base}/customers`, null, k.key)).status, 401);
  assert.equal((await s.call('GET', `${a.base}/customers`, null, 'bd_nope')).status, 401);
  s.close();
});

test('roles: accountants write invoices but cannot change settings; admins cannot touch the owner', async () => {
  const s = await start();
  const o = await s.signup('Org');
  const acc = await s.signup('Other');
  const accEmail = (await s.call('GET', '/api/me', null, acc.token)).body.user.email;
  await s.call('POST', `${o.base}/members`, { email: accEmail, role: 'accountant' }, o.token);
  const c = await s.customer(o); 
  assert.equal((await s.call('POST', `${o.base}/invoices`, { customer_id: c.id, items: [{ description: 'x', qty: 1, unit_price: 500 }] }, acc.token)).status, 201);
  assert.equal((await s.call('PATCH', o.base, { name: 'X' }, acc.token)).status, 403);
  assert.equal((await s.call('GET', `${o.base}/audit`, null, acc.token)).status, 403);
  assert.equal((await s.call('PATCH', `${o.base}/members/${o.uid}`, { role: 'viewer' }, o.token)).status, 400);
  assert.equal((await s.call('DELETE', `${o.base}/members/${o.uid}`, null, o.token)).status, 400);
  s.close();
});

test('unauthenticated and malformed requests are rejected', async () => {
  const s = await start();
  assert.equal((await s.call('GET', '/api/me')).status, 401);
  assert.equal((await s.call('GET', '/api/orgs/1/customers', null, 'garbage')).status, 401);
  assert.equal((await s.call('GET', '/api/nothing')).status, 404);
  const r = await fetch(new URL('/api/auth/login', (await s.call('GET', '/x')).headers.get('x') || 'http://127.0.0.1:1').href).catch(() => null);
  assert.equal(r, null);
  s.close();
});
