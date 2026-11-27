import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import request from 'supertest';

let app;
let db;
let ensureProfile;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.DB_PATH = ':memory:';
  process.env.APP_ORIGIN = 'http://localhost:3000';
  ({ app } = await import('../server/index.js'));
  ({ db } = await import('../server/db.js'));
  ({ ensureProfile } = await import('../server/services/seed.js'));
});

beforeEach(() => {
  db.exec(`
    DELETE FROM badges; DELETE FROM goals; DELETE FROM notes; DELETE FROM train_entries;
    DELETE FROM focus_sessions; DELETE FROM completions; DELETE FROM day_totals;
    DELETE FROM day_overrides; DELETE FROM plan_snapshots; DELETE FROM plans; DELETE FROM planner_answers;
    DELETE FROM tasks; DELETE FROM settings; DELETE FROM users;
  `);
  ensureProfile();
});

describe('first boot', () => {
  it('creates an empty profile and the 17-block schedule', async () => {
    const settings = await request(app).get('/api/settings').expect(200);
    expect(settings.body.name).toBeNull();
    expect(settings.body.focusMin).toBe(25);
    expect(settings.body.dayStart).toBe('06:00');
    expect(settings.body.dayEnd).toBe('22:00');

    const tasks = await request(app).get('/api/tasks').expect(200);
    expect(tasks.body).toHaveLength(17);
    expect(tasks.body[0].startTime).toBe('06:00');
    expect(tasks.body[16].startTime).toBe('22:00');
  });

  it('saves a name and keeps it in the database', async () => {
    await request(app).patch('/api/settings').send({ name: 'Dilan Perera' }).expect(200);
    const settings = await request(app).get('/api/settings').expect(200);
    expect(settings.body.name).toBe('Dilan Perera');
    expect(db.prepare('SELECT name FROM users WHERE id = 1').get().name).toBe('Dilan Perera');
  });
});

describe('completions', () => {
  it('ticking twice is idempotent', async () => {
    const tasks = await request(app).get('/api/tasks').expect(200);
    const id = tasks.body[0].id;
    const date = '2024-01-15';

    await request(app).put(`/api/days/${date}/completions/${id}`).expect(200);
    await request(app).put(`/api/days/${date}/completions/${id}`).expect(200);

    const day = await request(app).get(`/api/days/${date}`).expect(200);
    expect(day.body.completed).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS count FROM completions').get().count).toBe(1);
  });

  it('keeps a past total when a task is deleted', async () => {
    const tasks = await request(app).get('/api/tasks').expect(200);
    const date = '2024-01-31';
    for (const task of tasks.body.slice(0, 9)) {
      await request(app).put(`/api/days/${date}/completions/${task.id}`).expect(200);
    }
    await request(app).delete(`/api/tasks/${tasks.body[0].id}`).expect(200);

    const day = await request(app).get(`/api/days/${date}`).expect(200);
    expect(day.body.total).toBe(17);
    expect(day.body.completed).toBe(9);
    expect(day.body.progress).toBe(53);
    expect(day.body.productive).toBe(true);
  });
});

describe('calendar maths', () => {
  it('carries a streak across a month boundary', async () => {
    const tasks = await request(app).get('/api/tasks').expect(200);
    for (const date of ['2024-01-31', '2024-02-01', '2024-02-02']) {
      for (const task of tasks.body.slice(0, 9)) {
        await request(app).put(`/api/days/${date}/completions/${task.id}`).expect(200);
      }
    }
    const stats = await request(app).get('/api/stats?date=2024-02-02').expect(200);
    expect(stats.body.streak).toBe(3);
    expect(stats.body.bestStreak).toBe(3);
  });

  it('builds February 2024 with 29 days and the right first weekday', async () => {
    const month = await request(app).get('/api/days?month=2024-02').expect(200);
    expect(month.body).toHaveLength(29);
    expect(month.body[0].date).toBe('2024-02-01');
    expect(month.body[0].weekday).toBe(3); // Thursday, with Monday as 0
    expect(month.body[28].date).toBe('2024-02-29');
  });
});

describe('backup and validation', () => {
  it('rejects malformed JSON on import', async () => {
    const result = await request(app)
      .post('/api/import')
      .set('Content-Type', 'application/json')
      .send('{bad json')
      .expect(422);
    expect(result.body.error.code).toBe('parse_error');
  });

  it('returns field errors for invalid bodies', async () => {
    const result = await request(app).post('/api/goals').send({ date: '2024-01-15', text: '' }).expect(422);
    expect(result.body.error.code).toBe('validation_error');
    expect(result.body.error.fields.text).toBeTruthy();
  });
});

const plannerAnswers = {
  career: 'Software developer',
  chronotype: 'Right after waking',
  dayStart: '06:00',
  dayEnd: '22:00',
  focusHours: 3,
  obstacle: '',
  goals: [],
  seed: 1,
};

describe('planner settings and answers', () => {
  it('saves the day window and rejects a short day with the exact message', async () => {
    const changed = await request(app).patch('/api/settings').send({ dayStart: '07:00', dayEnd: '23:00' }).expect(200);
    expect(changed.body.dayStart).toBe('07:00');
    expect(changed.body.dayEnd).toBe('23:00');

    const short = await request(app).patch('/api/settings').send({ dayEnd: '13:00' }).expect(422);
    expect(short.body.error.message).toBe("That's a very short day. Give yourself at least 8 hours.");
    const settings = await request(app).get('/api/settings').expect(200);
    expect(settings.body.dayEnd).toBe('23:00');
  });

  it('requires 15-minute steps and stores saved answers', async () => {
    const step = await request(app).put('/api/planner/answers').send({ ...plannerAnswers, dayStart: '06:07' }).expect(422);
    expect(step.body.error.fields.dayStart).toBeTruthy();

    const short = await request(app).put('/api/planner/answers').send({ ...plannerAnswers, dayEnd: '13:00' }).expect(422);
    expect(short.body.error.message).toBe("That's a very short day. Give yourself at least 8 hours.");

    await request(app).put('/api/planner/answers').send(plannerAnswers).expect(200);
    const saved = await request(app).get('/api/planner/answers').expect(200);
    expect(saved.body).toEqual(plannerAnswers);
  });

  it('serves the exact 50-task library', async () => {
    const library = await request(app).get('/api/library').expect(200);
    expect(library.body).toHaveLength(50);
    expect(library.body[0].id).toBe(1);
    expect(library.body.at(-1).id).toBe(50);
    expect(library.body[0].why).toBeTruthy();
  });
});

describe('planner plans', () => {
  it('builds a plan, keeps the last ten, and applies then undoes it', async () => {
    for (let seed = 1; seed <= 11; seed += 1) {
      await request(app).post('/api/plans').send({ ...plannerAnswers, seed, date: '2026-11-27' }).expect(201);
    }
    const plans = await request(app).get('/api/plans').expect(200);
    expect(plans.body).toHaveLength(10);
    expect(plans.body[0].blocks.length).toBeGreaterThanOrEqual(10);
    expect(plans.body[0].warnings).toBeInstanceOf(Array);

    const planId = plans.body[0].id;
    const applied = await request(app).post(`/api/plans/${planId}/apply`).send({ date: '2026-11-27' }).expect(200);
    expect(applied.body.ok).toBe(true);
    expect(applied.body.tasks.length).toBeGreaterThanOrEqual(10);
    expect(applied.body.tasks[0].startTime).toBe('06:00');
    expect(db.prepare('SELECT applied_at FROM plans WHERE id = ?').get(planId).applied_at).toBeTruthy();

    const undone = await request(app).post(`/api/plans/${planId}/undo`).send({ date: '2026-11-27' }).expect(200);
    expect(undone.body.undone).toBe(true);
    expect(undone.body.tasks).toHaveLength(17);
    expect(undone.body.tasks[0].title).toBe('Wake Up');
    expect(db.prepare('SELECT applied_at FROM plans WHERE id = ?').get(planId).applied_at).toBeNull();
    await request(app).post(`/api/plans/${planId}/undo`).expect(404);
  });

  it('expires the undo snapshot after 30 seconds', async () => {
    const created = await request(app).post('/api/plans').send({ ...plannerAnswers, date: '2026-11-27' }).expect(201);
    await request(app).post(`/api/plans/${created.body.id}/apply`).send({ date: '2026-11-27' }).expect(200);
    db.prepare('UPDATE plan_snapshots SET created_at = ? WHERE plan_id = ?')
      .run(new Date(Date.now() - 31_000).toISOString(), created.body.id);

    const expired = await request(app).post(`/api/plans/${created.body.id}/undo`).expect(410);
    expect(expired.body.error.code).toBe('undo_expired');
  });

  it('includes planner data in backup and restore', async () => {
    await request(app).put('/api/planner/answers').send(plannerAnswers).expect(200);
    await request(app).post('/api/plans').send({ ...plannerAnswers, date: '2026-11-27' }).expect(201);
    const backup = await request(app).get('/api/export').expect(200);
    expect(backup.body.profile.dayStart).toBe('06:00');
    expect(backup.body.plannerAnswers).toEqual(plannerAnswers);
    expect(backup.body.plans).toHaveLength(1);

    await request(app).post('/api/import').send(backup.body).expect(200);
    const answers = await request(app).get('/api/planner/answers').expect(200);
    const plans = await request(app).get('/api/plans').expect(200);
    expect(answers.body).toEqual(plannerAnswers);
    expect(plans.body).toHaveLength(1);
  });
});

function overlaps(tasks) {
  const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const rows = [...tasks]
    .filter((task) => !/sleep/i.test(task.title))
    .map((task) => ({ start: minutes(task.startTime), end: minutes(task.startTime) + task.durationMin }))
    .sort((a, b) => a.start - b.start);
  return rows.some((row, index) => index > 0 && row.start < rows[index - 1].end);
}

async function createPlan(seed = 1, date = '2026-11-27') {
  const created = await request(app)
    .post('/api/plans')
    .send({ ...plannerAnswers, seed, date })
    .expect(201);
  return created.body;
}

describe('planner generation modes', () => {
  it('validates mode and keeps matching ticks on a full replace', async () => {
    const plan = await createPlan();
    const invalid = await request(app)
      .post(`/api/plans/${plan.id}/apply`)
      .send({ mode: 'everything' })
      .expect(422);
    expect(invalid.body.error.code).toBe('validation_error');

    const target = plan.blocks.find((block) => block.kind !== 'sleep' && block.kind !== 'close');
    const created = await request(app).post('/api/tasks').send({
      title: target.title,
      startTime: target.startTime,
      durationMin: target.durationMin,
      category: target.category,
      art: target.art,
      description: 'A block with a tick to keep.',
    }).expect(201);
    await request(app).put(`/api/days/2026-11-27/completions/${created.body.id}`).expect(200);

    const applied = await request(app)
      .post(`/api/plans/${plan.id}/apply`)
      .send({ mode: 'full', keepTicks: true, date: '2026-11-27' })
      .expect(200);
    expect(applied.body.mode).toBe('full');
    expect(applied.body.tasks).toHaveLength(plan.blocks.length);
    expect(overlaps(applied.body.tasks)).toBe(false);

    const stillTicked = applied.body.tasks.find(
      (task) => task.title === target.title && task.startTime === target.startTime,
    );
    expect(stillTicked).toBeTruthy();
    const day = await request(app).get('/api/days/2026-11-27').expect(200);
    expect(day.body.completed).toBe(1);

    const undone = await request(app).post(`/api/plans/${plan.id}/undo`).expect(200);
    expect(undone.body.tasks).toHaveLength(18);
    const restored = await request(app).get('/api/days/2026-11-27').expect(200);
    expect(restored.body.completed).toBe(1);
  });

  it('fills gaps without moving or deleting existing blocks', async () => {
    const before = await request(app).get('/api/tasks').expect(200);
    for (const task of before.body.slice(3)) {
      await request(app).delete(`/api/tasks/${task.id}`).expect(200);
    }
    const original = before.body.slice(0, 3)
      .map((task) => ({ id: task.id, title: task.title, startTime: task.startTime }));
    const plan = await createPlan(2);

    const applied = await request(app)
      .post(`/api/plans/${plan.id}/apply`)
      .send({ mode: 'fill', date: '2026-11-27' })
      .expect(200);
    expect(applied.body.mode).toBe('fill');
    expect(applied.body.appliedCount).toBeGreaterThan(0);
    original.forEach((task) => {
      const after = applied.body.tasks.find((row) => row.id === task.id);
      expect(after).toMatchObject({ title: task.title, startTime: task.startTime });
    });
    expect(overlaps(applied.body.tasks)).toBe(false);

    const undone = await request(app).post(`/api/plans/${plan.id}/undo`).expect(200);
    expect(undone.body.tasks).toHaveLength(3);
  });

  it('applies today only as a date override and leaves other days alone', async () => {
    const before = await request(app).get('/api/tasks').expect(200);
    const past = await request(app).get('/api/days/2026-11-26').expect(200);
    expect(past.body.total).toBe(17);

    const plan = await createPlan(3);
    const applied = await request(app)
      .post(`/api/plans/${plan.id}/apply`)
      .send({ mode: 'today', date: '2026-11-27' })
      .expect(200);
    expect(applied.body.mode).toBe('today');
    expect(applied.body.override).toHaveLength(plan.blocks.length);
    expect(applied.body.tasks.some((task) => task.id < 0)).toBe(true);
    expect(overlaps(applied.body.tasks)).toBe(false);

    const globalAfter = await request(app).get('/api/tasks').expect(200);
    expect(globalAfter.body).toHaveLength(before.body.length);
    const override = await request(app).get('/api/days/2026-11-27/override').expect(200);
    expect(override.body).toHaveLength(plan.blocks.length);
    const today = await request(app).get('/api/days/2026-11-27').expect(200);
    expect(today.body.total).toBe(plan.blocks.length);
    const pastAfter = await request(app).get('/api/days/2026-11-26').expect(200);
    expect(pastAfter.body.total).toBe(17);

    const first = applied.body.tasks[0];
    await request(app).put(`/api/days/2026-11-27/completions/${first.id}`).expect(200);
    const ticked = await request(app).get('/api/days/2026-11-27').expect(200);
    expect(ticked.body.completed).toBe(1);

    const undone = await request(app).post(`/api/plans/${plan.id}/undo`).expect(200);
    expect(undone.body.override).toBeNull();
    const emptyOverride = await request(app).get('/api/days/2026-11-27/override').expect(200);
    expect(emptyOverride.body).toBeNull();
    const cleared = await request(app).get('/api/days/2026-11-27').expect(200);
    expect(cleared.body.completed).toBe(0);
  });

  it('includes day overrides in backup and restore', async () => {
    const plan = await createPlan(4);
    await request(app)
      .post(`/api/plans/${plan.id}/apply`)
      .send({ mode: 'today', date: '2026-11-27' })
      .expect(200);
    const backup = await request(app).get('/api/export').expect(200);
    expect(backup.body.dayOverrides).toHaveLength(1);

    await request(app).post('/api/import').send(backup.body).expect(200);
    const override = await request(app).get('/api/days/2026-11-27/override').expect(200);
    expect(override.body).toHaveLength(plan.blocks.length);
  });
});
