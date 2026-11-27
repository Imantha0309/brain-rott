import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../middleware/errors.js';
import { validate } from '../middleware/validate.js';
import { settingsPatch, importBody } from '../schemas.js';
import { validateDayWindow } from '../../src/planner/engine.js';
import { ensureProfile } from '../services/seed.js';
import { earnedBadges } from '../services/badges.js';

const router = Router();

function assertWindow(start, end) {
  const check = validateDayWindow(start, end);
  if (!check.ok) {
    throw new ApiError(422, 'day_window', check.message, { dayEnd: check.message });
  }
}

function settingsView() {
  const row = db.prepare(`
    SELECT u.name, s.* FROM users u JOIN settings s ON s.user_id = u.id WHERE u.id = 1
  `).get();
  return {
    name: row.name,
    theme: row.theme,
    taskSound: Boolean(row.task_sound),
    timerSound: Boolean(row.timer_sound),
    focusMin: row.focus_min,
    shortMin: row.short_min,
    longMin: row.long_min,
    timezone: row.timezone,
    dayStart: row.day_start,
    dayEnd: row.day_end,
  };
}

function exportData() {
  const camel = (row) => ({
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
  });

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: settingsView(),
    tasks: db.prepare('SELECT * FROM tasks WHERE user_id = 1 ORDER BY position').all().map(camel),
    completions: db.prepare('SELECT * FROM completions WHERE user_id = 1').all().map((row) => ({
      taskId: row.task_id, date: row.date, completedAt: row.completed_at,
      taskTitle: row.task_title, durationMin: row.duration_min, category: row.category,
    })),
    dayTotals: db.prepare('SELECT * FROM day_totals WHERE user_id = 1').all().map((row) => ({
      date: row.date, totalTasks: row.total_tasks,
    })),
    focusSessions: db.prepare('SELECT * FROM focus_sessions WHERE user_id = 1').all().map((row) => ({
      clientId: row.client_id, date: row.date, minutes: row.minutes, completedAt: row.completed_at,
    })),
    trainEntries: db.prepare('SELECT * FROM train_entries WHERE user_id = 1').all().map((row) => ({
      date: row.date, kind: row.kind, payload: JSON.parse(row.payload), passed: Boolean(row.passed),
    })),
    goals: db.prepare('SELECT * FROM goals WHERE user_id = 1').all().map((row) => ({
      clientId: row.client_id, date: row.date, text: row.text, done: Boolean(row.done),
    })),
    notes: db.prepare('SELECT * FROM notes WHERE user_id = 1').all().map((row) => ({
      clientId: row.client_id, text: row.text, createdAt: row.created_at,
    })),
    badges: db.prepare('SELECT * FROM badges WHERE user_id = 1').all().map((row) => ({
      badgeId: row.badge_id, earnedOn: row.unlocked_on,
    })),
    plannerAnswers: (() => {
      const row = db.prepare('SELECT answers FROM planner_answers WHERE user_id = 1').get();
      if (!row) return null;
      try { return JSON.parse(row.answers || '{}'); } catch { return null; }
    })(),
    plans: db.prepare('SELECT * FROM plans WHERE user_id = 1 ORDER BY created_at DESC, id DESC LIMIT 10').all().map((row) => ({
      id: row.id,
      date: row.date,
      answers: JSON.parse(row.answers || '{}'),
      blocks: JSON.parse(row.blocks || '[]'),
      reasons: JSON.parse(row.reasons || '[]'),
      warnings: JSON.parse(row.warnings || '[]'),
      createdAt: row.created_at,
      appliedAt: row.applied_at,
    })),
    dayOverrides: db.prepare('SELECT * FROM day_overrides WHERE user_id = 1 ORDER BY date').all().map((row) => ({
      date: row.date,
      blocks: JSON.parse(row.blocks || '[]'),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
  };
}

const replaceData = db.transaction((data) => {
  const tables = [
    'badges', 'goals', 'notes', 'train_entries', 'focus_sessions', 'completions',
    'day_totals', 'day_overrides', 'plan_snapshots', 'plans', 'planner_answers', 'tasks', 'settings', 'users',
  ];
  for (const table of tables) db.prepare(`DELETE FROM ${table}`).run();

  const now = new Date().toISOString();
  const profile = data.profile;
  db.prepare('INSERT INTO users (id, name, seeded, created_at) VALUES (1, ?, 1, ?)').run(profile.name, now);
  db.prepare(`
    INSERT INTO settings
      (user_id, theme, task_sound, timer_sound, focus_min, short_min, long_min, timezone, day_start, day_end)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    profile.theme, Number(profile.taskSound), Number(profile.timerSound),
    profile.focusMin, profile.shortMin, profile.longMin, profile.timezone,
    profile.dayStart, profile.dayEnd,
  );

  const insertTask = db.prepare(`
    INSERT INTO tasks (user_id, client_id, title, start_time, duration_min, category, art, description, details, position, archived)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const task of data.tasks) {
    insertTask.run(
      task.clientId ?? null, String(task.title), String(task.startTime), Number(task.durationMin),
      String(task.category), String(task.art), String(task.description ?? ''),
      JSON.stringify(task.details ?? []), Number(task.position ?? 0), Number(Boolean(task.archived)),
    );
  }

  const insertCompletion = db.prepare(`
    INSERT OR IGNORE INTO completions (user_id, task_id, date, completed_at, task_title, duration_min, category)
    VALUES (1, ?, ?, ?, ?, ?, ?)
  `);
  for (const row of data.completions) {
    insertCompletion.run(
      Number(row.taskId), String(row.date), String(row.completedAt ?? now),
      String(row.taskTitle ?? ''), Number(row.durationMin ?? 0), String(row.category ?? ''),
    );
  }

  const insertTotal = db.prepare('INSERT OR REPLACE INTO day_totals (user_id, date, total_tasks) VALUES (1, ?, ?)');
  for (const row of data.dayTotals) insertTotal.run(String(row.date), Number(row.totalTasks));

  const insertFocus = db.prepare(`
    INSERT OR IGNORE INTO focus_sessions (user_id, client_id, date, minutes, completed_at)
    VALUES (1, ?, ?, ?, ?)
  `);
  for (const row of data.focusSessions) {
    insertFocus.run(row.clientId ?? null, String(row.date), Number(row.minutes), String(row.completedAt ?? now));
  }

  const insertTrain = db.prepare(`
    INSERT OR REPLACE INTO train_entries (user_id, date, kind, payload, passed) VALUES (1, ?, ?, ?, ?)
  `);
  for (const row of data.trainEntries) {
    insertTrain.run(
      String(row.date), String(row.kind),
      typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload ?? {}),
      Number(Boolean(row.passed)),
    );
  }

  const insertGoal = db.prepare('INSERT OR IGNORE INTO goals (user_id, client_id, date, text, done) VALUES (1, ?, ?, ?, ?)');
  for (const row of data.goals) {
    insertGoal.run(row.clientId ?? null, String(row.date), String(row.text), Number(Boolean(row.done)));
  }

  const insertNote = db.prepare('INSERT OR IGNORE INTO notes (user_id, client_id, text, created_at) VALUES (1, ?, ?, ?)');
  for (const row of data.notes) {
    insertNote.run(row.clientId ?? null, String(row.text), String(row.createdAt ?? now));
  }

  const insertBadge = db.prepare('INSERT OR IGNORE INTO badges (user_id, badge_id, unlocked_on) VALUES (1, ?, ?)');
  for (const row of data.badges) {
    insertBadge.run(String(row.badgeId), String(row.earnedOn ?? now));
  }

  if (data.plannerAnswers) {
    db.prepare(`
      INSERT INTO planner_answers (user_id, answers, updated_at) VALUES (1, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET answers = excluded.answers, updated_at = excluded.updated_at
    `).run(JSON.stringify(data.plannerAnswers), now);
  }

  const insertPlan = db.prepare(`
    INSERT INTO plans
      (id, user_id, date, answers, blocks, reasons, warnings, created_at, applied_at)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const plan of data.plans) {
    insertPlan.run(
      plan.id ?? null, String(plan.date),
      JSON.stringify(plan.answers || {}), JSON.stringify(plan.blocks || []),
      JSON.stringify(plan.reasons || []), JSON.stringify(plan.warnings || []),
      String(plan.createdAt ?? now), plan.appliedAt ?? null,
    );
  }

  const insertOverride = db.prepare(`
    INSERT INTO day_overrides (user_id, date, blocks, created_at, updated_at)
    VALUES (1, ?, ?, ?, ?)
  `);
  for (const override of data.dayOverrides) {
    insertOverride.run(
      String(override.date), JSON.stringify(override.blocks || []),
      String(override.createdAt ?? now), String(override.updatedAt ?? now),
    );
  }
});

router.get('/settings', (req, res) => {
  ensureProfile();
  res.json(settingsView());
});

router.patch('/settings', validate(settingsPatch), (req, res) => {
  ensureProfile();
  const input = req.body;
  if (input.name !== undefined) {
    db.prepare('UPDATE users SET name = ? WHERE id = 1').run(input.name);
  }

  const columns = {
    theme: 'theme', taskSound: 'task_sound', timerSound: 'timer_sound',
    focusMin: 'focus_min', shortMin: 'short_min', longMin: 'long_min', timezone: 'timezone',
    dayStart: 'day_start', dayEnd: 'day_end',
  };
  const current = db.prepare('SELECT day_start, day_end FROM settings WHERE user_id = 1').get();
  assertWindow(input.dayStart ?? current.day_start, input.dayEnd ?? current.day_end);
  const updates = [];
  const values = [];
  for (const [key, column] of Object.entries(columns)) {
    if (input[key] === undefined) continue;
    updates.push(`${column} = ?`);
    values.push(typeof input[key] === 'boolean' ? Number(input[key]) : input[key]);
  }
  if (updates.length) {
    db.prepare(`UPDATE settings SET ${updates.join(', ')} WHERE user_id = 1`).run(...values);
  }

  res.json(settingsView());
});

router.get('/badges', (req, res) => {
  res.json(earnedBadges());
});

router.get('/export', (req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="brain-upgrade-backup.json"');
  res.json(exportData());
});

router.post('/import', validate(importBody), (req, res) => {
  replaceData(req.body);
  res.json({ ok: true, settings: settingsView(), badges: earnedBadges() });
});

router.delete('/account', (req, res) => {
  db.exec(`
    DELETE FROM badges; DELETE FROM goals; DELETE FROM notes; DELETE FROM train_entries;
    DELETE FROM focus_sessions; DELETE FROM completions; DELETE FROM day_totals;
    DELETE FROM day_overrides; DELETE FROM plan_snapshots; DELETE FROM plans; DELETE FROM planner_answers;
    DELETE FROM tasks; DELETE FROM settings; DELETE FROM users;
  `);
  ensureProfile();
  res.json({ ok: true });
});

export default router;
