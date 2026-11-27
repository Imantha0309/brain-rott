import * as api from './api.js';
import { localDate } from './util.js';

const KEY = 'brain-upgrade:v1';
export const STORAGE_WARNING = "Couldn't save. Your browser is blocking storage, so this won't survive a refresh.";

const TRAIN_KINDS = ['memory', 'focus', 'reading', 'learn', 'reflect'];

const defaultPlannerAnswers = () => ({
  career: 'Software developer',
  chronotype: 'Right after waking',
  dayStart: '06:00',
  dayEnd: '22:00',
  focusHours: 3,
  obstacle: '',
  goals: [],
  seed: 1,
});

const defaultSettings = () => ({
  name: null, theme: 'light', taskSound: true, timerSound: true,
  focusMin: 25, shortMin: 5, longMin: 15, timezone: 'local',
});

const emptyDay = (date) => ({
  date, total: 0, completed: 0, progress: 0, level: 'none', productive: false, tasks: [],
});

export function createState() {
  const today = localDate();
  return {
    today,
    settings: defaultSettings(),
    tasks: [],
    day: emptyDay(today),
    stats: null,
    notes: [],
    goals: [],
    plannerAnswers: defaultPlannerAnswers(),
    plans: [],
    override: null,
    train: {},
    month: {},
    focusSessions: [],
    calendarMonth: today.slice(0, 7),
    calendarSelected: today,
    selectedDay: null,
    selectedTaskId: null,
    timer: { phase: 'focus', remaining: 25 * 60, running: false, round: 0 },
    online: api.isOnline(),
    storageError: false,
    warnedAboutStorage: false,
    queue: [],
  };
}

export function loadCache(state) {
  let raw = null;
  try {
    raw = localStorage.getItem(KEY);
  } catch {
    state.storageError = true;
    return;
  }
  if (!raw) return;

  try {
    const cached = JSON.parse(raw);
    const current = localDate();
    state.settings = { ...defaultSettings(), ...(cached.settings || {}) };
    state.tasks = Array.isArray(cached.tasks) ? cached.tasks : [];
    state.queue = Array.isArray(cached.queue) ? cached.queue : [];
    state.notes = Array.isArray(cached.notes) ? cached.notes : [];
    state.month = cached.month && typeof cached.month === 'object' ? cached.month : {};
    state.focusSessions = Array.isArray(cached.focusSessions) ? cached.focusSessions : [];
    state.day = cached.day?.date === current ? cached.day : emptyDay(current);
    state.goals = cached.goals?.date === current ? cached.goals.items || [] : [];
    state.plannerAnswers = { ...defaultPlannerAnswers(), ...(cached.plannerAnswers || {}) };
    state.plans = Array.isArray(cached.plans) ? cached.plans : [];
    state.override = cached.override?.date === current ? cached.override.blocks : null;
    state.train = cached.train?.date === current ? cached.train.items || {} : {};
    state.stats = cached.stats?.date === current ? cached.stats.data : null;
    state.today = current;
    if (state.timer?.phase === 'focus' && !state.timer.running) {
      state.timer.remaining = (state.settings.focusMin || 25) * 60;
    }
  } catch {
    // A broken cache should not stop the app. The server copy wins.
  }
}

export function saveCache(state) {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      savedAt: Date.now(),
      settings: state.settings,
      tasks: state.tasks,
      day: state.day,
      stats: state.stats ? { date: state.stats.date, data: state.stats } : null,
      notes: state.notes,
      goals: { date: state.today, items: state.goals },
      plannerAnswers: state.plannerAnswers,
      plans: state.plans,
      override: { date: state.today, blocks: state.override },
      train: { date: state.today, items: state.train },
      month: state.month,
      focusSessions: state.focusSessions,
      queue: state.queue,
    }));
    state.storageError = false;
    return true;
  } catch {
    state.storageError = true;
    return false;
  }
}

const dedupeKeys = {
  settings: () => 'settings',
  tick: (p) => `tick:${p.date}:${p.taskId}`,
  untick: (p) => `tick:${p.date}:${p.taskId}`,
  train: (p) => `train:${p.date}:${p.kind}`,
  planAnswers: () => 'plannerAnswers',
  planCreate: (p) => `planCreate:${p.clientId}`,
  planApply: (p) => `planApply:${p.planId}:${p.date}:${p.mode}`,
  planUndo: (p) => `planUndo:${p.planId}:${p.date}`,
  dayFit: (p) => `dayFit:${p.date}`,
};

export function queueWrite(state, type, payload) {
  const key = dedupeKeys[type]?.(payload);
  if (key) state.queue = state.queue.filter((op) => dedupeKeys[op.type]?.(op.payload) !== key);
  state.queue.push({ id: `${type}:${payload.clientId || payload.taskId || Date.now()}`, type, payload });
  saveCache(state);
}

async function runOp(op) {
  const p = op.payload;
  switch (op.type) {
    case 'settings': return api.patch('/settings', p);
    case 'tick': return api.put(`/days/${p.date}/completions/${p.taskId}`);
    case 'untick': return api.del(`/days/${p.date}/completions/${p.taskId}`);
    case 'train': return api.put(`/train/${p.date}/${p.kind}`, { payload: p.payload, passed: p.passed });
    case 'focus': return api.post('/focus-sessions', p);
    case 'goalCreate': return api.post('/goals', p);
    case 'goalUpdate': return api.patch(`/goals/${p.id}`, p);
    case 'goalDelete': return api.del(`/goals/${p.id}`);
    case 'noteCreate': return api.post('/notes', p);
    case 'noteDelete': return api.del(`/notes/${p.id}`);
    case 'taskCreate': return api.post('/tasks', p);
    case 'taskUpdate': return api.patch(`/tasks/${p.id}`, p);
    case 'taskDelete': return api.del(`/tasks/${p.id}`);
    case 'taskReset': return api.post('/tasks/reset-default', { date: p.date });
    case 'planAnswers': return api.put('/planner/answers', p.answers);
    case 'planCreate': return api.post('/plans', p);
    case 'planApply': return api.post(`/plans/${p.planId}/apply`, p.body);
    case 'planUndo': return api.post(`/plans/${p.planId}/undo`, p.body || {});
    case 'dayFit': return api.put(`/days/${p.date}/override`, { blocks: p.blocks });
    default: return null;
  }
}

function remapTempIds(state, from, to) {
  const change = (value) => (value === from ? to : value);
  state.queue = state.queue.map((op) => ({
    ...op,
    payload: {
      ...op.payload,
      taskId: change(op.payload.taskId),
      id: change(op.payload.id),
      planId: change(op.payload.planId),
    },
  }));
  state.day.tasks = state.day.tasks.map((row) => ({ ...row, task_id: change(row.task_id) }));
  state.plans = state.plans.map((plan) => (plan.id === from ? { ...plan, id: to } : plan));
}

export async function replayQueue(state) {
  if (!state.online || !state.queue.length) return [];
  const pending = [...state.queue];
  const remaining = [];
  const badges = [];

  for (const op of pending) {
    try {
      const result = await runOp(op);
      if (op.type === 'taskCreate' && result?.id && op.payload.tempId) {
        remapTempIds(state, op.payload.tempId, result.id);
        state.tasks = state.tasks.map((task) => (task.id === op.payload.tempId ? { ...task, id: result.id } : task));
      }
      if (op.type === 'planCreate' && result?.id && op.payload.tempId) {
        remapTempIds(state, op.payload.tempId, result.id);
      }
      if (Array.isArray(result?.badges)) badges.push(...result.badges);
    } catch (error) {
      const retryable = !error.status || error.status === 429 || error.status >= 500;
      if (retryable) remaining.push(op);
    }
  }

  state.queue = remaining;
  saveCache(state);
  return badges;
}

async function fetchAll(state) {
  const trainResults = await Promise.all(TRAIN_KINDS.map((kind) => api.get(`/train/${state.today}/${kind}`)));
  const [settings, tasks, day, stats, notes, goals, backup, answers, plans, override] = await Promise.all([
    api.get('/settings'),
    api.get('/tasks'),
    api.get(`/days/${state.today}`),
    api.get(`/stats?date=${state.today}`),
    api.get('/notes'),
    api.get(`/goals?date=${state.today}`),
    api.get('/export'),
    api.get('/planner/answers'),
    api.get('/plans'),
    api.get(`/days/${state.today}/override`),
  ]);

  state.settings = settings;
  state.tasks = tasks;
  state.day = day;
  state.stats = stats;
  state.notes = notes;
  state.goals = goals;
  state.plannerAnswers = { ...defaultPlannerAnswers(), ...(answers || {}) };
  state.plans = Array.isArray(plans) ? plans : [];
  state.override = override || null;
  state.train = Object.fromEntries(TRAIN_KINDS.map((kind, index) => [kind, trainResults[index]]));
  state.focusSessions = Array.isArray(backup.focusSessions) ? backup.focusSessions : [];
  state.today = localDate();
  state.online = true;
  saveCache(state);
}

export async function syncFromServer(state) {
  if (!api.isOnline()) {
    state.online = false;
    return [];
  }
  try {
    await fetchAll(state);
    const badges = await replayQueue(state);
    if (state.queue.length === 0 && badges.length === 0) return badges;
    await fetchAll(state);
    return badges;
  } catch (error) {
    state.online = false;
    throw error;
  }
}

export async function fetchMonth(state, month) {
  const rows = await api.get(`/days?month=${month}`);
  state.month[month] = rows;
  saveCache(state);
  return rows;
}

export function applyTheme(state) {
  document.documentElement.dataset.theme = state.settings.theme === 'dark' ? 'dark' : 'light';
}
