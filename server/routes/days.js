import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { dateSchema, dayOverridePut, monthSchema, paramsDate, paramsTask } from '../schemas.js';
import { z } from 'zod';
import { ensureDay, getDay, getMonth, getOverride, syncDayTotal } from '../services/days.js';
import { evaluateBadges } from '../services/badges.js';

const router = Router();

const monthQuery = z.object({ month: monthSchema });
const dayTask = z.object({ date: dateSchema, taskId: paramsTask.shape.taskId });

router.get('/days', validate(monthQuery, 'query'), (req, res) => {
  res.json(getMonth(req.query.month));
});

router.get('/days/:date', validate(paramsDate, 'params'), (req, res) => {
  ensureDay(req.params.date);
  res.json(getDay(req.params.date));
});

router.get('/days/:date/override', validate(paramsDate, 'params'), (req, res) => {
  res.json(getOverride(req.params.date));
});

router.put('/days/:date/override', validate(paramsDate, 'params'), validate(dayOverridePut), (req, res) => {
  const { date } = req.params;
  const now = new Date().toISOString();
  const blocks = req.body.blocks;
  db.prepare(`
    INSERT INTO day_overrides (user_id, date, blocks, plan_id, created_at, updated_at)
    VALUES (1, ?, ?, NULL, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET
      blocks = excluded.blocks, plan_id = NULL, updated_at = excluded.updated_at
  `).run(date, JSON.stringify(blocks), now, now);
  syncDayTotal(date);
  res.json(blocks);
});

router.put('/days/:date/completions/:taskId', validate(dayTask, 'params'), (req, res) => {
  const { date, taskId } = req.params;
  const id = Number(taskId);
  const task = db.prepare('SELECT title, duration_min, category FROM tasks WHERE id = ? AND user_id = 1').get(id);
  const block = task || (getOverride(date) || []).find((row) => Number(row.id) === id);
  if (!block) {
    return res.status(404).json({ error: { code: 'not_found', message: 'That block is gone.' } });
  }
  const meta = {
    title: block.title || block.name,
    duration_min: block.durationMin ?? block.duration_min,
    category: block.category,
  };

  ensureDay(date);
  db.prepare(`
    INSERT OR IGNORE INTO completions
      (user_id, task_id, date, completed_at, task_title, duration_min, category)
    VALUES (1, ?, ?, ?, ?, ?, ?)
  `).run(
    id, date, new Date().toISOString(),
    meta.title, meta.duration_min, meta.category,
  );

  const day = getDay(date);
  res.json({ day, badges: evaluateBadges(date) });
});

router.delete('/days/:date/completions/:taskId', validate(dayTask, 'params'), (req, res) => {
  const { date, taskId } = req.params;
  ensureDay(date);
  db.prepare('DELETE FROM completions WHERE user_id = 1 AND date = ? AND task_id = ?').run(date, Number(taskId));
  res.json({ day: getDay(date) });
});

export default router;
