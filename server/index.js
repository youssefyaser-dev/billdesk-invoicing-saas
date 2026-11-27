import { openDb } from './db.js';
import { createApp } from './app.js';
import { seedDemo } from './seed.js';

const db = openDb(process.env.DB_FILE || 'billdesk.db');
if (process.env.SEED_DEMO) seedDemo(db);
const app = createApp(db, { secret: process.env.SECRET || 'dev-secret-change-me' });
const port = Number(process.env.PORT || 3200);
app.listen(port, () => console.log(`BillDesk on http://localhost:${port}`));
