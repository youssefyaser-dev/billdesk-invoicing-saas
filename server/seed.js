import { hashPassword } from './auth.js';
import { computeTotals, addDays, today } from './money.js';

// Sample data for local use only. Names are fictional.
export function seedDemo(db) {
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get('laila@papyrusstudio.test')) return;
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  const uid = Number(run('INSERT INTO users (name, email, password_hash) VALUES (?,?,?)', 'Laila Hassan', 'laila@papyrusstudio.test', hashPassword('welcome123')).lastInsertRowid);
  const org = Number(run("INSERT INTO orgs (name, currency, tax_rate_bp, invoice_prefix, next_number) VALUES ('Papyrus Studio', 'EGP', 1400, 'INV', 1)").lastInsertRowid);
  run("INSERT INTO memberships (org_id, user_id, role) VALUES (?,?,'owner')", org, uid);
  const customers = ['Cairo Bakery', 'Delta Logistics', 'Giza Clinic', 'Nile Hardware', 'Alex Travel'].map((n, i) =>
    Number(run('INSERT INTO customers (org_id, name, email) VALUES (?,?,?)', org, n, `billing${i}@example.test`).lastInsertRowid));
  const plan = [ // [customerIdx, daysAgoIssued, status, paidFraction, items]
    [3, 172, 'paid', 1, [['Store setup', 1, 650000]]], [0, 150, 'paid', 1, [['Monthly maintenance', 2, 250000]]], [4, 131, 'paid', 1, [['Brand pages', 3, 180000]]],
    [1, 112, 'paid', 1, [['Dashboard build', 1, 1450000]]], [2, 96, 'paid', 1, [['Monthly maintenance', 2, 250000], ['Hosting setup', 1, 150000]]], [0, 84, 'paid', 1, [['SEO audit', 1, 320000]]],
    [0, 70, 'paid', 1, [['Website redesign', 1, 1200000]]], [1, 55, 'sent', 0, [['Monthly maintenance', 3, 250000]]],
    [2, 40, 'paid', 1, [['Booking system', 1, 900000], ['Hosting setup', 1, 150000]]], [3, 33, 'sent', 0.5, [['Catalog import', 40, 12000]]],
    [4, 20, 'sent', 0, [['Landing page', 2, 400000]]], [0, 12, 'sent', 0, [['Monthly maintenance', 1, 250000]]],
    [1, 5, 'sent', 0, [['API integration', 1, 800000]]], [2, 2, 'draft', 0, [['Training session', 2, 150000]]],
  ];
  let n = 1;
  for (const [ci, ago, status, frac, items] of plan) {
    const issue = addDays(today(), -ago), due = addDays(issue, 14);
    const lines = items.map(([description, qty, unit_price]) => ({ description, qty, unit_price }));
    const t = computeTotals(lines, 0, 1400);
    const number = status === 'draft' ? null : `INV-${String(n++).padStart(4, '0')}`;
    const paid = Math.round(t.total * frac);
    const id = Number(run('INSERT INTO invoices (org_id, customer_id, number, status, issue_date, due_date, tax_rate_bp, subtotal, discount, tax, total, paid, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
      org, customers[ci], number, status, issue, due, 1400, t.subtotal, t.discount, t.tax, t.total, paid, uid).lastInsertRowid);
    lines.forEach((l, p) => run('INSERT INTO invoice_items (invoice_id, position, description, qty, unit_price) VALUES (?,?,?,?,?)', id, p, l.description, l.qty, l.unit_price));
    if (paid) run('INSERT INTO payments (org_id, invoice_id, amount, method, paid_on) VALUES (?,?,?,?,?)', org, id, paid, 'bank_transfer', addDays(issue, 9));
  }
  run('UPDATE orgs SET next_number = ? WHERE id = ?', n, org);
}
