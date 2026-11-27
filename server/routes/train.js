import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { paramsKind, trainBody } from '../schemas.js';
import { evaluateBadges } from '../services/badges.js';

const router = Router();

function view(row) {
  if (!row) return null;
  return { date: row.date, kind: row.kind, payload: JSON.parse(row.payload), passed: Boolean(row.passed) };
}

router.get('/train/:date/:kind', validate(paramsKind, 'params'), (req, res) => {
  const { date, kind } = req.params;
  const row = db.prepare('SELECT * FROM train_entries WHERE user_id = 1 AND date = ? AND kind = ?').get(date, kind);
  res.json(view(row) || { date, kind, payload: {}, passed: false });
});

router.put('/train/:date/:kind', validate(paramsKind, 'params'), validate(trainBody), (req, res) => {
  const { date, kind } = req.params;
  const payload = typeof req.body.payload === 'string'
    ? req.body.payload
    : JSON.stringify(req.body.payload);
  db.prepare(`
    INSERT INTO train_entries (user_id, date, kind, payload, passed)
    VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(user_id, date, kind)
    DO UPDATE SET payload = excluded.payload, passed = excluded.passed
  `).run(date, kind, payload, Number(req.body.passed));

  const entry = view(db.prepare('SELECT * FROM train_entries WHERE user_id = 1 AND date = ? AND kind = ?').get(date, kind));
  res.json({ entry, badges: evaluateBadges(date) });
});

export default router;
