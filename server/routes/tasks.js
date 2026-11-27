import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { taskBody, taskPatch, paramsId } from '../schemas.js';
import { z } from 'zod';
import { ensureProfile, resetDefaultTasks } from '../services/seed.js';
import { syncDayTotal } from '../services/days.js';
import { dateSchema } from '../schemas.js';
import { evaluateBadges } from '../services/badges.js';

const router = Router();

function view(row) {
  return {
    id: row.id,
    clientId: row.client_id,
    title: row.title,
    startTime: row.start_time,
    durationMin: row.duration_min,
    category: row.category,
    art: row.art,
    description: row.description,
    details: JSON.parse(row.details || '[]'),
    position: row.position,
    archived: Boolean(row.archived),
  };
}

const resetBody = z.object({ date: dateSchema.optional() }).default({});

router.get('/tasks', (req, res) => {
  ensureProfile();
  const tasks = db.prepare(`
    SELECT * FROM tasks WHERE user_id = 1 AND archived = 0 ORDER BY position, id
  `).all().map(view);
  res.json(tasks);
});

router.post('/tasks', validate(taskBody), (req, res) => {
  ensureProfile();
  const input = req.body;
  const position = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM tasks WHERE user_id = 1').get().next;
  const result = db.prepare(`
    INSERT INTO tasks
      (user_id, client_id, title, start_time, duration_min, category, art, description, details, position)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    input.clientId ?? null, input.title, input.startTime, input.durationMin,
    input.category, input.art, input.description, JSON.stringify(input.details), position,
  );
  if (input.date) syncDayTotal(input.date);
  const task = view(db.prepare('SELECT * FROM tasks WHERE id = ?').get(result.lastInsertRowid));
  res.status(201).json(task);
});

router.post('/tasks/reset-default', validate(resetBody), (req, res) => {
  resetDefaultTasks();
  if (req.body.date) syncDayTotal(req.body.date);
  res.json({
    tasks: db.prepare('SELECT * FROM tasks WHERE user_id = 1 AND archived = 0 ORDER BY position').all().map(view),
    badges: evaluateBadges(req.body.date || new Date().toISOString().slice(0, 10)),
  });
});

router.patch('/tasks/:id', validate(taskPatch), validate(paramsId, 'params'), (req, res) => {
  ensureProfile();
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = 1').get(id);
  if (!existing) {
    return res.status(404).json({ error: { code: 'not_found', message: 'That block is gone.' } });
  }

  const input = req.body;
  const columns = {
    title: 'title', startTime: 'start_time', durationMin: 'duration_min',
    category: 'category', art: 'art', description: 'description',
  };
  const updates = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (input[key] === undefined) continue;
    updates.push(`${column} = ?`);
    values.push(input[key]);
  }
  if (input.details !== undefined) {
    updates.push('details = ?');
    values.push(JSON.stringify(input.details));
  }
  if (updates.length) {
    db.prepare(`UPDATE tasks SET ${updates.join(', ')} WHERE id = ? AND user_id = 1`).run(...values, id);
  }

  res.json(view(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)));
});

router.delete('/tasks/:id', validate(paramsId, 'params'), (req, res) => {
  const result = db.prepare('UPDATE tasks SET archived = 1 WHERE id = ? AND user_id = 1').run(Number(req.params.id));
  if (!result.changes) {
    return res.status(404).json({ error: { code: 'not_found', message: 'That block is gone.' } });
  }
  res.json({ ok: true });
});

export default router;
