import { Hono } from 'hono';
import { serveStatic } from 'hono/bun';
import Database from 'bun:sqlite';

// --- Database setup ---
const db = new Database(process.env.DATABASE_URL || 'cakes.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS cakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slices INTEGER NOT NULL DEFAULT 1,
    rating INTEGER NOT NULL DEFAULT 5,
    notes TEXT DEFAULT '',
    eaten_on TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const app = new Hono();

// Local date (YYYY-MM-DD) helper based on server time
const todayStr = () => new Date().toISOString().slice(0, 10);

// --- API ---

// List all cake entries, newest first
app.get('/api/cakes', (c) => {
  const rows = db.query('SELECT * FROM cakes ORDER BY eaten_on DESC, id DESC').all();
  return c.json(rows);
});

// Aggregate stats: totals, streak, per-day breakdown
app.get('/api/stats', (c) => {
  const rows = db.query('SELECT eaten_on, SUM(slices) AS slices, COUNT(*) AS cakes FROM cakes GROUP BY eaten_on ORDER BY eaten_on DESC').all();
  const totals = db.query('SELECT COUNT(*) AS entries, COALESCE(SUM(slices),0) AS slices, COALESCE(ROUND(AVG(rating),1),0) AS avg_rating FROM cakes').get();

  // Current streak of consecutive days ending today (or yesterday)
  const days = new Set(rows.map((r) => r.eaten_on));
  let streak = 0;
  const cursor = new Date();
  // allow streak to still count if nothing logged yet today but yesterday was
  if (!days.has(todayStr()) && days.size > 0) cursor.setDate(cursor.getDate() - 1);
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return c.json({ ...totals, streak, byDay: rows });
});

// Add a cake eaten today (or a chosen date)
app.post('/api/cakes', async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const name = (body.name || '').toString().trim();
  if (!name) return c.json({ error: 'Cake name is required' }, 400);

  const slices = Math.max(1, parseInt(body.slices) || 1);
  const rating = Math.min(5, Math.max(1, parseInt(body.rating) || 5));
  const notes = (body.notes || '').toString().trim().slice(0, 500);
  const eaten_on = /^\d{4}-\d{2}-\d{2}$/.test(body.eaten_on) ? body.eaten_on : todayStr();

  const info = db.query(
    'INSERT INTO cakes (name, slices, rating, notes, eaten_on) VALUES (?, ?, ?, ?, ?)'
  ).run(name, slices, rating, notes, eaten_on);

  const row = db.query('SELECT * FROM cakes WHERE id = ?').get(info.lastInsertRowid);
  return c.json(row, 201);
});

// Delete an entry
app.delete('/api/cakes/:id', (c) => {
  const id = parseInt(c.req.param('id'));
  const info = db.query('DELETE FROM cakes WHERE id = ?').run(id);
  if (info.changes === 0) return c.json({ error: 'Not found' }, 404);
  return c.json({ ok: true });
});

// --- Static frontend ---
app.get('/', serveStatic({ path: './public/index.html' }));
app.get('*', serveStatic({ root: './public' }));

export default { port: process.env.PORT || 3000, fetch: app.fetch };
