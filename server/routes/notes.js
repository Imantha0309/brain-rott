import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { dateSchema, goalBody, goalPatch, idSchema, noteBody } from '../schemas.js';
import { z } from 'zod';

const router = Router();

const goalQuery = z.object({ date: dateSchema });
const goalId = z.object({ id: idSchema });
const noteId = z.object({ id: idSchema });

function goalView(row) {
  return { id: row.id, clientId: row.client_id, date: row.date, text: row.text, done: Boolean(row.done) };
}

function noteView(row) {
  return { id: row.id, clientId: row.client_id, text: row.text, createdAt: row.created_at };
}

router.get('/goals', validate(goalQuery, 'query'), (req, res) => {
  const rows = db.prepare('SELECT * FROM goals WHERE user_id = 1 AND date = ? ORDER BY id').all(req.query.date);
  res.json(rows.map(goalView));
});

router.post('/goals', validate(goalBody), (req, res) => {
  const { date, text, clientId } = req.body;
  const result = db.prepare('INSERT INTO goals (user_id, client_id, date, text, done) VALUES (1, ?, ?, ?, 0)')
    .run(clientId ?? null, date, text);
  const row = db.prepare('SELECT * FROM goals WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(goalView(row));
});

router.patch('/goals/:id', validate(goalPatch), validate(goalId, 'params'), (req, res) => {
  const id = Number(req.params.id);
  const updates = [];
  const values = [];
  if (req.body.text !== undefined) { updates.push('text = ?'); values.push(req.body.text); }
  if (req.body.done !== undefined) { updates.push('done = ?'); values.push(Number(req.body.done)); }
  if (updates.length) db.prepare(`UPDATE goals SET ${updates.join(', ')} WHERE id = ? AND user_id = 1`).run(...values, id);
  const row = db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = 1').get(id);
  if (!row) return res.status(404).json({ error: { code: 'not_found', message: 'That goal is gone.' } });
  res.json(goalView(row));
});

router.delete('/goals/:id', validate(goalId, 'params'), (req, res) => {
  const result = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = 1').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: { code: 'not_found', message: 'That goal is gone.' } });
  res.json({ ok: true });
});

router.get('/notes', (req, res) => {
  const rows = db.prepare('SELECT * FROM notes WHERE user_id = 1 ORDER BY created_at DESC, id DESC LIMIT 200').all();
  res.json(rows.map(noteView));
});

router.post('/notes', validate(noteBody), (req, res) => {
  const { text, createdAt, clientId } = req.body;
  const result = db.prepare('INSERT INTO notes (user_id, client_id, text, created_at) VALUES (1, ?, ?, ?)')
    .run(clientId ?? null, text, createdAt || new Date().toISOString());
  const row = db.prepare('SELECT * FROM notes WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(noteView(row));
});

router.delete('/notes/:id', validate(noteId, 'params'), (req, res) => {
  const result = db.prepare('DELETE FROM notes WHERE id = ? AND user_id = 1').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: { code: 'not_found', message: 'That note is gone.' } });
  res.json({ ok: true });
});

export default router;
