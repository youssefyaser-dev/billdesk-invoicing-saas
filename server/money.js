// All amounts are integers in the smallest currency unit (piasters/cents).
export const mulBp = (amount, bp) => Math.floor((amount * bp + 5000) / 10000); // round half up

export function computeTotals(items, discountBp, taxRateBp) {
  const subtotal = items.reduce((s, i) => s + i.qty * i.unit_price, 0);
  const discount = mulBp(subtotal, discountBp);
  const tax = mulBp(subtotal - discount, taxRateBp);
  return { subtotal, discount, tax, total: subtotal - discount + tax };
}

export function addMonths(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last)); // Jan 31 + 1 month = Feb 28/29
  return target.toISOString().slice(0, 10);
}
export function addDays(dateStr, n) {
  const t = new Date(dateStr + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10);
}
export const today = () => new Date().toISOString().slice(0, 10);
export const fmt = (cents, cur) => `${(cents / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
