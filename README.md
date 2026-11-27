# BillDesk

Multi-tenant invoicing and billing service: a REST API and a web UI. One deployment serves many organizations; each organization's data is isolated, and users can belong to several organizations with a different role in each.

![Dashboard](docs/screenshots/2-dashboard.png)
![Dark mode](docs/screenshots/7-dashboard-dark.png)

## Features

- **Tenancy**: every resource lives under `/api/orgs/:orgId/...`. Another organization's resources answer 404, never 403, so ids cannot be probed.
- **Roles**: `viewer`, `accountant`, `admin`, `owner`. Accountants create and send invoices and record payments. Admins manage settings, members, API keys, voids and the audit log.
- **API keys**: bound to one organization, `read` or `write` scope, sent in `x-api-key`. Stored as SHA-256 hashes and shown once.
- **Invoices**: draft, edit, send, partial payments, void. Gapless per-organization numbers (configurable prefix) are assigned when an invoice is sent. Money is stored as integer minor units; discount applies before tax; rounding is half up.
- **Overdue** is derived from the due date and balance, so it is never stale.
- **Recurring invoices**: weekly, monthly and yearly schedules. The run endpoint creates one draft per missed period, is idempotent, and clamps month ends (Jan 31 gives Feb 28).
- **Reports**: summary, receivables aging buckets, formula-safe CSV export.
- **Audit log** of every change, with the acting user or API key.
- Printable HTML invoice with escaped customer text.

## Run

Requires Node 22 or newer.

```bash
npm install
npm run seed      # starts on http://localhost:3200 with sample data
npm start         # empty database
npm test
```

Sample login: `laila@papyrusstudio.test` / `welcome123` (sample data only exists when started with `npm run seed`).
Environment: `PORT`, `DB_FILE` (default `billdesk.db`), `SECRET` (session signing key, set it in production).

## API overview

| Method and path | Role |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/me` | public / user |
| `GET, PATCH /api/orgs/:id` | viewer / admin |
| `GET, POST /api/orgs/:id/members`, `PATCH, DELETE .../members/:userId` | viewer / admin |
| `GET, POST, DELETE /api/orgs/:id/api-keys` | admin |
| `GET, POST /api/orgs/:id/customers`, `GET, PATCH, DELETE .../customers/:id` | viewer / accountant |
| `GET, POST /api/orgs/:id/invoices` (`?status=draft\|sent\|overdue\|paid\|void`) | viewer / accountant |
| `GET, PATCH, DELETE .../invoices/:id` | draft-only edits and deletes |
| `POST .../invoices/:id/send`, `.../payments`, `.../void` | accountant / accountant / admin |
| `GET .../invoices/:id/print` | viewer |
| `GET .../reports/summary`, `.../reports/aging`, `.../reports/invoices.csv` | viewer / viewer / accountant |
| `GET, POST .../recurring`, `POST .../recurring/run`, `DELETE .../recurring/:id` | viewer / accountant |
| `GET .../audit` | admin |

Example:

```bash
curl -H 'x-api-key: bd_...' http://localhost:3200/api/orgs/1/invoices?status=overdue
```

## Layout

```
server/   Express app, SQLite schema, money and date helpers, auth
public/   dependency-free single page UI
test/     node:test suites (money, tenancy and roles, invoices, reports)
```

## Screenshots

| | |
| --- | --- |
| ![Invoices](docs/screenshots/3-invoices.png) | ![Invoice](docs/screenshots/4-invoice.png) |
| ![Customers](docs/screenshots/5-customers.png) | ![Settings](docs/screenshots/6-settings.png) |

## Limits

SQLite single-node storage, no email delivery, no payment processor integration. Payments are recorded by hand. This is a portfolio project, not a production service.
