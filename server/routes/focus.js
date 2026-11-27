import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { focusBody } from '../schemas.js';
import { evaluateBadges } from '../services/badges.js';

const router = Router();

router.post('/focus-sessions', validate(focusBody), (req, res) => {
  const { date, minutes, clientId } = req.body;
  const completedAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT OR IGNORE INTO focus_sessions (user_id, client_id, date, minutes, completed_at)
    VALUES (1, ?, ?, ?, ?)
  `).run(clientId ?? null, date, minutes, completedAt);

  const find = db.prepare(`
    SELECT id, client_id AS clientId, date, minutes, completed_at AS completedAt
    FROM focus_sessions WHERE user_id = 1 AND id = ?
  `);
  const session = result.changes
    ? find.get(result.lastInsertRowid)
    : clientId
      ? db.prepare(`SELECT id, client_id AS clientId, date, minutes, completed_at AS completedAt FROM focus_sessions WHERE user_id = 1 AND client_id = ?`).get(clientId)
      : null;

  res.status(201).json({ session, badges: evaluateBadges(date) });
});

export default router;
