import test from 'node:test';
import assert from 'node:assert/strict';
import { computeTotals, mulBp, addMonths, addDays, fmt } from '../server/money.js';

test('totals: discount first, then tax on the discounted amount', () => {
  const t = computeTotals([{ qty: 2, unit_price: 50000 }, { qty: 1, unit_price: 25000 }], 1000, 1400);
  assert.deepEqual(t, { subtotal: 125000, discount: 12500, tax: 15750, total: 128250 });
});
test('rounding is half up and stays integer', () => {
  assert.equal(mulBp(1, 5000), 1);
  assert.equal(mulBp(3, 1666), 0);
  assert.equal(Number.isInteger(computeTotals([{ qty: 3, unit_price: 3333 }], 333, 1400).total), true);
});
test('zero discount and zero tax leave the subtotal alone', () => {
  assert.equal(computeTotals([{ qty: 1, unit_price: 999 }], 0, 0).total, 999);
});
test('addMonths clamps to the end of shorter months', () => {
  assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonths('2026-11-15', 3), '2027-02-15');
  assert.equal(addMonths('2026-12-31', 2), '2027-02-28');
});
test('addDays crosses month and year', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});
test('fmt formats minor units', () => assert.equal(fmt(123456, 'EGP'), '1,234.56 EGP'));
