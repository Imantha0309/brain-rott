import { Router } from 'express';
import { db } from '../db.js';
import { ApiError } from '../middleware/errors.js';
import { validate } from '../middleware/validate.js';
import {
  planApplyBody,
  planBody,
  planUndoBody,
  paramsPlanId,
  plannerAnswersSchema,
} from '../schemas.js';
import { ensureProfile } from '../services/seed.js';
import { getOverride, syncDayTotal } from '../services/days.js';
import { evaluateBadges } from '../services/badges.js';
import {
  buildPlan,
  CHRONOTYPES,
  clockFromOffset,
  dayLength,
  toMinutes,
  validateDayWindow,
} from '../../src/planner/engine.js';
import { TASK_LIBRARY } from '../../src/data/taskLibrary.js';
import { CAREER_ANSWERS } from '../../src/data/careerProfiles.js';

const router = Router();
const UNDO_MS = 30_000;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function settingsRow() {
  return db.prepare('SELECT * FROM settings WHERE user_id = 1').get();
}

export function guardDayWindow(req, res, next) {
  const start = String(req.body?.dayStart || '06:00');
  const end = String(req.body?.dayEnd || '22:00');
  const check = validateDayWindow(start, end);
  if (!check.ok) {
    return next(new ApiError(422, 'day_window', check.message, { dayEnd: check.message }));
  }
  return next();
}

function defaultAnswers(row = settingsRow()) {
  return {
    career: CAREER_ANSWERS[0],
    chronotype: CHRONOTYPES[0],
    dayStart: row?.day_start || '06:00',
    dayEnd: row?.day_end || '22:00',
    focusHours: 3,
    obstacle: '',
    goals: [],
    seed: 1,
  };
}

function storedAnswers() {
  const row = db.prepare('SELECT answers FROM planner_answers WHERE user_id = 1').get();
  if (!row) return null;
  try {
    return JSON.parse(row.answers || '{}');
  } catch {
    return null;
  }
}

function readAnswers() {
  const base = defaultAnswers();
  const parsed = plannerAnswersSchema.safeParse({ ...base, ...(storedAnswers() || {}) });
  return parsed.success ? parsed.data : base;
}

function readJson(value, fallback) {
  try {
    return JSON.parse(value || fallback);
  } catch {
    return JSON.parse(fallback);
  }
}

function planView(row) {
  return {
    id: row.id,
    date: row.date,
    answers: readJson(row.answers, '{}'),
    blocks: readJson(row.blocks, '[]'),
    reasons: readJson(row.reasons, '[]'),
    warnings: readJson(row.warnings, '[]'),
    createdAt: row.created_at,
    appliedAt: row.applied_at,
  };
}

function prunePlans() {
  db.prepare(`
    DELETE FROM plans WHERE user_id = 1 AND id NOT IN (
      SELECT id FROM plans WHERE user_id = 1 ORDER BY created_at DESC, id DESC LIMIT 10
    )
  `).run();
}

function taskView(row) {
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

function snapshotView(row) {
  return {
    id: row.id,
    clientId: row.client_id,
    title: row.title,
    startTime: row.start_time,
    durationMin: row.duration_min,
    category: row.category,
    art: row.art,
    description: row.description,
    details: row.details,
    position: row.position,
  };
}

function completionRows(date) {
  return db.prepare(`
    SELECT task_id, date, completed_at, task_title, duration_min, category
    FROM completions WHERE user_id = 1 AND date = ? ORDER BY completed_at, id
  `).all(date).map((row) => ({
    taskId: row.task_id,
    date: row.date,
    completedAt: row.completed_at,
    taskTitle: row.task_title,
    durationMin: row.duration_min,
    category: row.category,
  }));
}

function clipped(value, max) {
  return String(value ?? '').slice(0, max);
}

function matchKey(title, startTime) {
  return `${String(title || '').trim().toLowerCase()}|${String(startTime || '').trim()}`;
}

function completionByKey(date, base) {
  const rows = completionRows(date);
  const map = new Map();
  rows.forEach((row) => {
    const task = (base || []).find((item) => Number(item.id) === Number(row.taskId));
    if (task) map.set(matchKey(task.title, task.startTime), row);
  });
  return map;
}

function taskFromBlock(block, index, prefix) {
  const details = [block.why, block.where]
    .filter(Boolean)
    .map((line) => clipped(line, 300))
    .slice(0, 5);
  return {
    clientId: `${prefix}-${index + 1}`,
    title: clipped(block.title, 120),
    startTime: block.startTime,
    durationMin: Math.max(1, Math.min(600, Math.round(block.durationMin))),
    category: clipped(block.category, 60),
    art: clipped(block.art, 60),
    description: clipped(block.description || block.reason || block.why, 600),
    details,
    position: index + 1,
  };
}

function overrideFromBlock(block, index, planId) {
  const task = taskFromBlock(block, index, `today-${planId}`);
  return {
    ...task,
    id: -(planId * 10000 + index + 1),
    offset: block.offset,
    kind: block.kind,
    essential: Boolean(block.essential),
    minimumDay: Boolean(block.minimumDay),
    why: block.why || '',
    reason: block.reason || '',
    art: block.art,
  };
}

const insertTask = db.prepare(`
  INSERT INTO tasks
    (user_id, client_id, title, start_time, duration_min, category, art, description, details, position)
  VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

const restoreTask = db.prepare(`
  UPDATE tasks SET
    client_id = ?, title = ?, start_time = ?, duration_min = ?, category = ?, art = ?,
    description = ?, details = ?, position = ?, archived = 0
  WHERE id = ? AND user_id = 1
`);

const insertCompletion = db.prepare(`
  INSERT OR IGNORE INTO completions
    (user_id, task_id, date, completed_at, task_title, duration_min, category)
  VALUES (1, ?, ?, ?, ?, ?, ?)
`);

const upsertOverride = db.prepare(`
  INSERT INTO day_overrides (user_id, date, blocks, plan_id, created_at, updated_at)
  VALUES (1, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id, date) DO UPDATE SET
    blocks = excluded.blocks, plan_id = excluded.plan_id,
    created_at = excluded.created_at, updated_at = excluded.updated_at
`);

const saveSnapshot = db.prepare(`
  INSERT INTO plan_snapshots
    (plan_id, user_id, date, prefix, tasks, completions, override_before, mode, keep_ticks, created_at)
  VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(plan_id) DO UPDATE SET
    user_id = excluded.user_id, date = excluded.date, prefix = excluded.prefix,
    tasks = excluded.tasks, completions = excluded.completions,
    override_before = excluded.override_before, mode = excluded.mode,
    keep_ticks = excluded.keep_ticks, created_at = excluded.created_at
`);

function activeTasks() {
  return db.prepare(`
    SELECT * FROM tasks WHERE user_id = 1 AND archived = 0 ORDER BY position, id
  `).all().map(taskView);
}

function offsetFor(time, startMin) {
  return ((toMinutes(time) - startMin) % 1440 + 1440) % 1440;
}

function freeGaps(tasks, answers) {
  const startMin = toMinutes(answers.dayStart);
  const length = dayLength(answers.dayStart, answers.dayEnd);
  const usableEnd = Math.max(480, length - 60);
  const busy = tasks
    .filter((task) => !/sleep/i.test(String(task.title || '')))
    .map((task) => {
      const start = offsetFor(task.startTime, startMin);
      const end = Math.min(length, start + Math.max(1, Number(task.durationMin) || 0));
      return { start: clamp(start, 0, length), end: clamp(end, 0, length) };
    })
    .filter((range) => range.end > range.start)
    .sort((a, b) => a.start - b.start);

  const merged = [];
  busy.forEach((range) => {
    const last = merged.at(-1);
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({ ...range });
  });

  const gaps = [];
  let cursor = 0;
  merged.forEach((range) => {
    if (range.start - cursor >= 15) gaps.push({ start: cursor, end: range.start });
    cursor = Math.max(cursor, range.end);
  });
  if (usableEnd - cursor >= 15) gaps.push({ start: cursor, end: usableEnd });
  return { gaps, startMin, length };
}

function candidatesForGaps(plan, base, answers) {
  const existing = new Set((base || []).map((task) => matchKey(task.title, task.startTime)));
  return (plan.blocks || [])
    .filter((block) => block.kind !== 'sleep' && block.kind !== 'close' && !block.essential)
    .filter((block) => !existing.has(matchKey(block.title, block.startTime)))
    .map((block, order) => ({ block, order }))
    .sort((a, b) => b.block.durationMin - a.block.durationMin || a.order - b.order);
}

function fillBlocks(plan, base, answers) {
  const { gaps, startMin, length } = freeGaps(base || [], answers);
  const candidates = candidatesForGaps(plan, base, answers);
  const used = new Set();
  const added = [];

  gaps.forEach((gap) => {
    const fit = candidates.find((entry) => {
      if (used.has(entry.order)) return false;
      const block = entry.block;
      const highExercise = block.category === 'Health' && block.energy === 'high';
      if (highExercise && gap.start + block.durationMin > length - 180) return false;
      return block.durationMin <= gap.end - gap.start;
    });
    if (!fit) return;
    used.add(fit.order);
    const block = {
      ...fit.block,
      offset: gap.start,
      startTime: clockFromOffset(gap.start, startMin),
      endTime: clockFromOffset(gap.start + fit.block.durationMin, startMin),
      reason: `At ${clockFromOffset(gap.start, startMin)}, there was a free slot, so ${fit.block.title.toLowerCase()} fits without moving anything.`,
    };
    added.push(block);
  });

  return added.sort((a, b) => a.offset - b.offset);
}

function sleepTime(plan, answers) {
  return (plan.blocks || []).find((block) => block.kind === 'sleep')?.startTime
    || answers.dayEnd
    || '22:00';
}

function restoreCompletions(date, rows) {
  db.prepare('DELETE FROM completions WHERE user_id = 1 AND date = ?').run(date);
  rows.forEach((row) => {
    insertCompletion.run(
      row.taskId, row.date || date, row.completedAt,
      row.taskTitle, row.durationMin, row.category,
    );
  });
}

function saveApplySnapshot(id, date, prefix, mode, keepTicks, saved, completions, overrideBefore, now) {
  saveSnapshot.run(
    id, date, prefix, JSON.stringify(saved), JSON.stringify(completions),
    overrideBefore ? JSON.stringify(overrideBefore) : null, mode, Number(keepTicks), now,
  );
}

function updatePlansApplied(id, now) {
  db.prepare('UPDATE plans SET applied_at = ? WHERE id = ? AND user_id = 1').run(now, id);
}

function resultFor(date, override) {
  return override || activeTasks();
}

router.get('/library', (req, res) => {
  res.json(TASK_LIBRARY);
});

router.get('/planner/answers', (req, res) => {
  ensureProfile();
  res.json(readAnswers());
});

router.put('/planner/answers', guardDayWindow, validate(plannerAnswersSchema), (req, res) => {
  ensureProfile();
  const answers = req.body;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO planner_answers (user_id, answers, updated_at) VALUES (1, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET answers = excluded.answers, updated_at = excluded.updated_at
  `).run(JSON.stringify(answers), now);
  res.json(answers);
});

router.post('/plans', guardDayWindow, validate(planBody), (req, res) => {
  ensureProfile();
  const { date, ...answers } = req.body;
  const plan = buildPlan(answers, TASK_LIBRARY);
  const now = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO plans
      (user_id, date, answers, blocks, reasons, warnings, created_at, applied_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    date,
    JSON.stringify(answers),
    JSON.stringify(plan.blocks),
    JSON.stringify(plan.reasons),
    JSON.stringify(plan.warnings),
    now,
  );
  prunePlans();
  const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(planView(row));
});

router.get('/plans', (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM plans WHERE user_id = 1 ORDER BY created_at DESC, id DESC LIMIT 10
  `).all();
  res.json(rows.map(planView));
});

router.post('/plans/:id/apply', validate(planApplyBody), validate(paramsPlanId, 'params'), (req, res) => {
  ensureProfile();
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM plans WHERE id = ? AND user_id = 1').get(id);
  if (!row) {
    return res.status(404).json({ error: { code: 'not_found', message: 'That plan is gone.' } });
  }

  const plan = planView(row);
  const { mode, keepTicks } = req.body;
  const date = req.body.date || row.date;
  const now = new Date().toISOString();
  const prefix = `plan-${id}-${Date.now()}-${db.prepare('SELECT COUNT(*) AS count FROM tasks WHERE user_id = 1').get().count}`;
  const saved = db.prepare(`
    SELECT * FROM tasks WHERE user_id = 1 AND archived = 0 ORDER BY position, id
  `).all().map(snapshotView);
  const completions = completionRows(date);
  const overrideBefore = getOverride(date);
  const ticks = completionByKey(date, overrideBefore || saved);

  let appliedCount = plan.blocks.length;
  let override = null;

  if (mode === 'today') {
    const blocks = plan.blocks.map((block, index) => overrideFromBlock(block, index, id));
    appliedCount = blocks.length;
    override = blocks;
    const apply = db.transaction(() => {
      restoreCompletions(date, []);
      if (keepTicks) {
        blocks.forEach((block) => {
          const completion = ticks.get(matchKey(block.title, block.startTime));
          if (completion) {
            insertCompletion.run(
              block.id, date, completion.completedAt,
              block.title, block.durationMin, block.category,
            );
          }
        });
      }
      upsertOverride.run(date, JSON.stringify(blocks), id, now, now);
      saveApplySnapshot(id, date, prefix, mode, keepTicks, saved, completions, overrideBefore, now);
      updatePlansApplied(id, now);
      syncDayTotal(date);
    });
    apply();
  } else if (mode === 'fill') {
    const base = overrideBefore || activeTasks();
    const added = fillBlocks(plan, base, plan.answers);
    appliedCount = added.length;
    if (overrideBefore) {
      const blocks = [...base, ...added.map((block, index) => overrideFromBlock(block, index, id + added.length + base.length))]
        .sort((a, b) => offsetFor(a.startTime, toMinutes(plan.answers.dayStart)) - offsetFor(b.startTime, toMinutes(plan.answers.dayStart)));
      blocks.forEach((block, index) => {
        block.position = index + 1;
        block.offset = offsetFor(block.startTime, toMinutes(plan.answers.dayStart));
      });
      override = blocks;
    }
    const apply = db.transaction(() => {
      if (overrideBefore) {
        const previous = db.prepare('SELECT plan_id, created_at FROM day_overrides WHERE user_id = 1 AND date = ?').get(date);
        upsertOverride.run(
          date, JSON.stringify(override), previous?.plan_id ?? id,
          previous?.created_at || now, now,
        );
      } else {
        added.forEach((block, index) => {
          const task = taskFromBlock(block, index, prefix);
          insertTask.run(
            task.clientId, task.title, task.startTime, task.durationMin,
            task.category, task.art, task.description, JSON.stringify(task.details), task.position,
          );
        });
      }
      saveApplySnapshot(id, date, prefix, mode, keepTicks, saved, completions, overrideBefore, now);
      updatePlansApplied(id, now);
      syncDayTotal(date);
    });
    apply();
  } else {
    const apply = db.transaction(() => {
      db.prepare('UPDATE tasks SET archived = 1 WHERE user_id = 1 AND archived = 0').run();
      plan.blocks.forEach((block, index) => {
        const task = taskFromBlock(block, index, prefix);
        insertTask.run(
          task.clientId, task.title, task.startTime, task.durationMin,
          task.category, task.art, task.description, JSON.stringify(task.details), task.position,
        );
      });
      restoreCompletions(date, []);
      if (keepTicks) {
        plan.blocks.forEach((block, index) => {
          const completion = ticks.get(matchKey(block.title, block.startTime));
          if (!completion) return;
          const task = db.prepare(`
            SELECT id, duration_min, category FROM tasks
            WHERE user_id = 1 AND client_id = ? ORDER BY id DESC LIMIT 1
          `).get(`${prefix}-${index + 1}`);
          if (task) {
            insertCompletion.run(task.id, date, completion.completedAt, block.title, task.duration_min, task.category);
          }
        });
      }
      db.prepare('DELETE FROM day_overrides WHERE user_id = 1 AND date = ?').run(date);
      saveApplySnapshot(id, date, prefix, mode, keepTicks, saved, completions, overrideBefore, now);
      updatePlansApplied(id, now);
      syncDayTotal(date);
    });
    apply();
  }

  res.json({
    ok: true,
    mode,
    appliedCount,
    sleepAt: sleepTime(plan, plan.answers),
    tasks: resultFor(date, override),
    override,
    badges: evaluateBadges(date),
    appliedAt: now,
  });
});

router.post('/plans/:id/undo', validate(planUndoBody), validate(paramsPlanId, 'params'), (req, res) => {
  ensureProfile();
  const id = Number(req.params.id);
  const snapshot = db.prepare('SELECT * FROM plan_snapshots WHERE plan_id = ? AND user_id = 1').get(id);
  if (!snapshot) {
    return res.status(404).json({ error: { code: 'not_found', message: 'There is nothing to undo.' } });
  }
  if (Date.now() - Date.parse(snapshot.created_at) > UNDO_MS) {
    db.prepare('DELETE FROM plan_snapshots WHERE plan_id = ?').run(id);
    return res.status(410).json({ error: { code: 'undo_expired', message: 'That undo window has passed.' } });
  }

  const mode = snapshot.mode || 'full';
  const plan = db.prepare('SELECT * FROM plans WHERE id = ? AND user_id = 1').get(id);
  const date = req.body?.date || plan?.date || snapshot.date;
  const saved = readJson(snapshot.tasks, '[]');
  const completions = readJson(snapshot.completions, '[]');
  const overrideBefore = snapshot.override_before ? readJson(snapshot.override_before, 'null') : null;

  const undo = db.transaction(() => {
    if (mode !== 'today') {
      db.prepare('DELETE FROM tasks WHERE user_id = 1 AND client_id LIKE ?').run(`${snapshot.prefix}-%`);
    }
    if (mode === 'full') {
      saved.forEach((task) => {
        restoreTask.run(
          task.clientId ?? null, task.title, task.startTime, task.durationMin,
          task.category, task.art, task.description,
          JSON.stringify(task.details || []), task.position, task.id,
        );
      });
    }
    restoreCompletions(date, completions);
    if (overrideBefore) {
      upsertOverride.run(
        date, JSON.stringify(overrideBefore), overrideBefore.planId ?? null,
        overrideBefore.createdAt || snapshot.created_at, snapshot.created_at,
      );
    } else {
      db.prepare('DELETE FROM day_overrides WHERE user_id = 1 AND date = ?').run(date);
    }
    db.prepare('UPDATE plans SET applied_at = NULL WHERE id = ? AND user_id = 1').run(id);
    db.prepare('DELETE FROM plan_snapshots WHERE plan_id = ?').run(id);
    syncDayTotal(date);
  });
  undo();

  res.json({
    ok: true,
    undone: true,
    mode,
    tasks: resultFor(date, overrideBefore),
    override: overrideBefore,
    badges: evaluateBadges(date),
  });
});

export default router;
