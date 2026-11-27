import * as api from './api.js';
import {
  createState, loadCache, saveCache, syncFromServer, queueWrite,
  applyTheme, fetchMonth, STORAGE_WARNING,
} from './state.js';
import {
  escapeHtml, dateLabel, durationLabel, timeLabel,
  greeting, progressOf, levelFor, uid, reducedMotion,
} from './util.js';
import { ART, taskArt, heroArt } from './illustrations.js';
import { icon, taskIcon } from './icons.js';
import { renderCalendar } from './calendar.js';
import { renderFocus } from './timer.js';
import { renderTrain } from './train.js';
import {
  animateProgress, animateScaleProgress, burstConfetti, flashClass, flipDigit,
  playViewEnter, tweenNumber,
} from './motion.js';
import { getAmbientState, initAmbient, setAmbientMotion, setCalmFocus } from './ambient.js';
import * as sound from './sound-manager.js';
import { initSoundMixer, openSoundMixer, closeSoundMixer, isSoundMixerOpen } from './sound/mixer.js';
import { SCENE_SUGGESTIONS } from '/src/config/sounds.js';
import { SCENES } from './sound/scenes.js';
import { initBubbles, getBubbleSettings, setBubbleSetting } from './bubbles.js';
import {
  initBackgroundMusic, getBackgroundMusicState, setBackgroundMusicEnabled,
} from './background-music.js';
import { startLoading, finishLoading } from './loading.js';
import { dropdownMarkup, timeOptions } from './dropdown.js';
import {
  buildPlan as buildLocalPlan,
  CHRONOTYPES,
  FOCUS_HOURS,
  GOALS,
  OBSTACLES,
  clockFromOffset,
  dayLength,
  sleepMinutes,
  toMinutes as plannerToMinutes,
  validateDayWindow,
} from '/src/planner/engine.js';
import { TASK_LIBRARY } from '/src/data/taskLibrary.js';
import { CAREER_ANSWERS, careerProfileFor } from '/src/data/careerProfiles.js';

const state = createState();
const el = {
  main: document.querySelector('#main'),
  sidebar: document.querySelector('#sidebar'),
  bottom: document.querySelector('#bottom-nav'),
  topbar: document.querySelector('#topbar'),
  gate: document.querySelector('#name-gate'),
  toast: document.querySelector('#toast'),
};

const NAV = [
  { path: '/home', label: 'Home', icon: 'home' },
  { path: '/timetable', label: 'Timetable', icon: 'list' },
  { path: '/calendar', label: 'Calendar', icon: 'calendar' },
  { path: '/focus', label: 'Focus', icon: 'clock' },
  { path: '/train', label: 'Train', icon: 'brain' },
];

let searchTerm = '';
let editingTaskId = null;
let addingTask = false;
let deleteAskId = null;
let resetAsk = false;
let lastRenderedPath = null;
let flashTickId = null;
let flashTrainId = null;
let celebrateProgress = false;
let removingTaskId = null;
let calendarSlideDir = '';
let longPressTimer = null;
let longPressOpened = false;
let plannerSeen = false;
let plannerOverlay = null;
let libraryOverlay = null;
let generateFab = null;
const planner = {
  view: 'none',
  step: 0,
  draft: null,
  plan: null,
  mode: 'full',
  keepTicks: false,
  history: [],
  historyIndex: -1,
  swapIndex: -1,
  conflict: null,
  error: '',
  warning: '',
  tickCount: 0,
  keepTicks: false,
  lastApply: null,
};
const library = {
  query: '',
  category: 'All',
  energy: 'all',
  sort: 'time',
  time: '06:00',
  times: {},
  pending: null,
};
try { plannerSeen = localStorage.getItem('brain-upgrade:plan-seen') === '1'; } catch { plannerSeen = false; }
const PLANNER_UNDO_KEY = 'brain-upgrade:plan-undo';

function currentRoute() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const [path, query = ''] = raw.split('?');
  return { path, params: new URLSearchParams(query) };
}

function toast(message, kind = '', options = {}) {
  const { duration = 4200, actions = [] } = options && typeof options === 'object' ? options : {};
  const item = document.createElement('div');
  item.className = `toast ${kind} ${actions.length ? 'undo-toast' : ''}`.trim();
  item.append(document.createTextNode(message));
  el.toast.append(item);
  while (el.toast.children.length > 3) el.toast.firstElementChild.remove();
  requestAnimationFrame(() => item.classList.add('show'));
  sound.play(kind === 'error' ? 'error' : 'toast');
  actions.forEach(({ label, onClick }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await onClick(); } finally {
        item.classList.remove('show');
        setTimeout(() => item.remove(), 220);
      }
    });
    item.append(button);
  });
  setTimeout(() => {
    item.classList.remove('show');
    setTimeout(() => item.remove(), 220);
  }, duration);
}

function announceBadges(badges = []) {
  badges.forEach((badge, index) => {
    setTimeout(() => {
      toast(`${badge.label}. ${badge.note}`, 'badge');
      sound.play(/streak/i.test(badge.label || '') ? 'streak' : 'badge');
    }, index * 1100);
  });
}

function friendly(error) {
  if (error.code === 'offline' || error.code === 'network' || error.code === 'timeout') {
    toast('Server is away. Today still works from this browser.');
  } else {
    toast(error.message || 'That did not work. Try again.', 'error');
  }
}

function retryable(error) {
  return !error.status || error.status === 429 || error.status >= 500;
}

function queuedKey(type, payload) {
  if (type === 'settings') return 'settings';
  if (type === 'tick' || type === 'untick') return `tick:${payload.date}:${payload.taskId}`;
  if (type === 'train') return `train:${payload.date}:${payload.kind}`;
  return null;
}

function dropQueued(type, payload) {
  const key = queuedKey(type, payload);
  if (key) state.queue = state.queue.filter((op) => queuedKey(op.type, op.payload) !== key);
}

async function refreshToday() {
  if (!state.online || !api.isOnline()) return;
  try {
    const [day, stats] = await Promise.all([
      api.get(`/days/${state.today}`),
      api.get(`/stats?date=${state.today}`),
    ]);
    state.day = day;
    state.stats = stats;
    saveCache(state);
  } catch (error) {
    // The visible page stays usable. The next sync will pick this up.
  }
}

async function doWrite({ type, payload, call, optimistic, refresh = false }) {
  optimistic?.();
  saveCache(state);
  render();

  if (state.online && api.isOnline()) {
    try {
      const result = await call();
      dropQueued(type, payload);
      announceBadges(result?.badges);
      if (refresh) await refreshToday();
    } catch (error) {
      if (retryable(error)) {
        queueWrite(state, type, payload);
        toast('Saved here. It will sync when the server is back.');
      } else {
        toast(error.message || 'That did not work.');
      }
    }
  } else {
    queueWrite(state, type, payload);
    toast('Saved here. It will sync when the server is back.');
  }

  saveCache(state);
  render();
}

function renderNav() {
  const { path } = currentRoute();
  const activeIndex = NAV.findIndex((item) => path === item.path);
  const links = NAV.map((item) => `
    <a class="nav-icon ${path === item.path ? 'active' : ''}" href="#${item.path}"
      data-nav-icon="${item.icon}" data-tooltip="${item.label}"
      aria-label="${item.label}" title="${item.label}" ${path === item.path ? 'aria-current="page"' : ''}>
      ${icon(item.icon, 20)}
    </a>`).join('');
  const avatar = `<a class="nav-avatar" href="#/settings" data-tooltip="Settings" aria-label="Settings" title="Settings">${icon('settings', 20)}</a>`;
  const label = sound.isEnabled() ? 'Mute sound' : 'Unmute sound';
  const speaker = `
    <button class="nav-icon nav-sound" type="button" data-action="sound-toggle" data-tooltip="${label}"
      aria-label="${label}" title="${label}" aria-haspopup="dialog" aria-expanded="false">
      ${icon(sound.isEnabled() ? 'volume-2' : 'volume-x', 20)}
      <span class="equaliser" aria-hidden="true"><i></i><i></i><i></i></span>
    </button>`;

  [el.sidebar, el.bottom].forEach((container) => {
    if (!container.querySelector('.nav-links')) {
      container.insertAdjacentHTML('afterbegin', '<span class="nav-indicator" aria-hidden="true"></span><span class="nav-links"></span>');
    }
    const footer = container === el.sidebar ? `<div class="nav-footer">${speaker}${avatar}</div>` : avatar;
    container.querySelector('.nav-links').innerHTML = links + footer;
    const indicator = container.querySelector('.nav-indicator');
    indicator.hidden = activeIndex < 0;
    if (activeIndex >= 0) indicator.style.setProperty('--active-index', String(activeIndex));
  });
}

function syncMusicUi() {
  const input = el.main.querySelector('[data-music-setting="enabled"]');
  if (input && document.activeElement !== input) input.checked = getBackgroundMusicState().enabled;
}

function syncSoundUi() {
  const current = sound.getState();
  const label = current.enabled ? 'Mute sound' : 'Unmute sound';
  document.querySelectorAll('[data-action="sound-toggle"]').forEach((button) => {
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    button.setAttribute('data-tooltip', label);
    const currentIcon = button.querySelector('.icon');
    if (currentIcon) currentIcon.outerHTML = icon(current.enabled ? 'volume-2' : 'volume-x', 20);
    if (button.classList.contains('nav-sound')) {
      button.classList.toggle('is-playing', current.playing);
      button.setAttribute('aria-expanded', String(isSoundMixerOpen()));
    }
  });
  const soundInput = el.main.querySelector('[name="soundEnabled"]');
  if (soundInput && document.activeElement !== soundInput) soundInput.checked = current.enabled;
  const themeDropdown = el.main.querySelector('#sound-theme');
  if (themeDropdown && document.activeElement !== themeDropdown) themeDropdown.value = current.theme;
  const sfxInput = el.main.querySelector('[name="sfxEnabled"]');
  const ambientInput = el.main.querySelector('[name="ambientEnabled"]');
  const volumeInput = el.main.querySelector('#sound-volume');
  const volumeValue = el.main.querySelector('#sound-volume-value');
  const ambientVolumeInput = el.main.querySelector('#ambient-volume');
  const ambientVolumeValue = el.main.querySelector('#ambient-volume-value');
  if (sfxInput) sfxInput.checked = current.sfx;
  if (ambientInput) ambientInput.checked = current.ambient;
  if (volumeInput && document.activeElement !== volumeInput) volumeInput.value = String(current.volume);
  if (volumeValue) volumeValue.textContent = `${current.volume}%`;
  if (ambientVolumeInput && document.activeElement !== ambientVolumeInput) ambientVolumeInput.value = String(current.ambientVolume);
  if (ambientVolumeValue) ambientVolumeValue.textContent = `${current.ambientVolume}%`;
}

function sceneLabel(id) {
  return SCENES.find((scene) => scene.id === id)?.label || id;
}

function suggestedScene(category = '') {
  const key = String(category).toLowerCase();
  const match = Object.keys(SCENE_SUGGESTIONS).find((name) => key.includes(name));
  return match ? SCENE_SUGGESTIONS[match] : '';
}

function initInteractionFeedback() {
  const interactive = 'button, a[href], [role="button"], input, select, textarea';
  let hovered = null;
  document.addEventListener('pointerover', (event) => {
    const target = event.target.closest?.(interactive);
    if (!target || target === hovered) return;
    hovered = target;
    sound.play('hover');
  }, { passive: true });
  document.addEventListener('pointerout', (event) => {
    if (event.target === hovered && !event.relatedTarget?.closest?.(interactive)) hovered = null;
  }, { passive: true });
  document.addEventListener('pointerdown', (event) => {
    const target = event.target.closest?.('button, a[href], [role="button"]');
    if (!target) return;
    sound.play('click');
    flashClass(target, 'is-key-active', 120);
  }, { passive: true });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target.closest?.('button, a[href], [role="button"]');
    if (!target || event.repeat) return;
    sound.play('click');
    flashClass(target, 'is-key-active', 120);
  });
}

function searchResults() {
  const term = searchTerm.trim().toLowerCase();
  if (!term) return '';
  const tasks = state.tasks.filter((task) => task.title.toLowerCase().includes(term)).slice(0, 5)
    .map((task) => ({ kind: 'task', id: task.id, label: task.title, sub: `${timeLabel(task.startTime)} · task` }));
  const notes = state.notes.filter((note) => note.text.toLowerCase().includes(term)).slice(0, 4)
    .map((note) => ({ kind: 'note', id: note.id, label: note.text.slice(0, 70), sub: 'note' }));
  const goals = state.goals.filter((goal) => goal.text.toLowerCase().includes(term)).slice(0, 3)
    .map((goal) => ({ kind: 'goal', id: goal.id, label: goal.text.slice(0, 70), sub: 'goal' }));
  const found = [...tasks, ...notes, ...goals];
  if (!found.length) return '<p class="search-empty">Nothing here. Try another word.</p>';
  return found.map((item) => `
    <button type="button" data-search-kind="${item.kind}" data-search-id="${item.id}">
      ${escapeHtml(item.label)}<small>${escapeHtml(item.sub)}</small>
    </button>`).join('');
}

function renderTopbar() {
  const { path } = currentRoute();
  el.topbar.className = `topbar${path === '/home' ? '' : ' topbar--plain'}`;
  el.topbar.innerHTML = `
    <div class="search-wrap">
      <label class="search-pill">
        ${icon('search', 20)}
        <span class="visually-hidden">Search tasks and notes</span>
        <input id="global-search" type="search" autocomplete="off" placeholder="Search tasks and notes" value="${escapeHtml(searchTerm)}">
      </label>
      <div class="search-results" id="search-results" hidden>${searchResults()}</div>
    </div>
    <div class="menu-wrap">
      <button class="menu-button sound-toggle" type="button" data-action="sound-toggle" aria-label="${sound.isEnabled() ? 'Mute sound' : 'Unmute sound'}" title="${sound.isEnabled() ? 'Mute sound' : 'Unmute sound'}">${icon(sound.isEnabled() ? 'volume-2' : 'volume-x', 20)}</button>
      <button class="menu-button" type="button" data-action="menu-toggle" aria-label="Open menu" aria-expanded="false">${icon('menu', 24)}</button>
      <div class="menu-popover" id="menu-popover" hidden>
        ${NAV.map((item) => `<a href="#${item.path}">${item.label}</a>`).join('')}
        <a href="#/stats">Stats</a>
        <a href="#/notes">Notes & goals</a>
        <a href="#/settings">Settings</a>
        <button type="button" data-action="resync">Try sync now</button>
      </div>
    </div>`;

  const input = el.topbar.querySelector('#global-search');
  const results = el.topbar.querySelector('#search-results');
  input.addEventListener('input', () => {
    searchTerm = input.value;
    results.innerHTML = searchResults();
    results.hidden = !searchTerm.trim();
  });
  input.addEventListener('blur', () => setTimeout(() => { results.hidden = true; }, 140));

  const menuButton = el.topbar.querySelector('[data-action="menu-toggle"]');
  const popover = el.topbar.querySelector('#menu-popover');
  menuButton.addEventListener('click', () => {
    popover.hidden = !popover.hidden;
    menuButton.setAttribute('aria-expanded', String(!popover.hidden));
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.menu-wrap') && !popover.hidden) {
      popover.hidden = true;
      menuButton.setAttribute('aria-expanded', 'false');
    }
  }, { once: true });
}

function letters(word) {
  return [...word].map((char) => `<span class="glyph">${char === ' ' ? '&nbsp;' : char}</span>`).join('');
}

function toMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

function nextTask() {
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  const sorted = [...visibleTasks()].sort((a, b) => a.startTime.localeCompare(b.startTime));
  return sorted.find((task) => toMinutes(task.startTime) > now) || sorted[0] || null;
}

function isDone(id) {
  return state.day.tasks.some((row) => String(row.task_id) === String(id));
}

function visibleTasks() {
  return state.override || state.tasks;
}

function taskKey(title, startTime) {
  return `${String(title || '').trim().toLowerCase()}|${String(startTime || '').slice(0, 5)}`;
}

function offsetOf(time, start) {
  return ((plannerToMinutes(time) - plannerToMinutes(start)) % 1440 + 1440) % 1440;
}

function normalizeAnswers(raw = {}) {
  const career = CAREER_ANSWERS.includes(raw.career) ? raw.career : CAREER_ANSWERS[0];
  const chronotype = CHRONOTYPES.includes(raw.chronotype) ? raw.chronotype : CHRONOTYPES[0];
  const obstacle = raw.obstacle === '' || OBSTACLES.includes(raw.obstacle) ? raw.obstacle : '';
  const focusHours = FOCUS_HOURS.includes(Number(raw.focusHours)) ? Number(raw.focusHours) : 3;
  const goals = Array.isArray(raw.goals) ? raw.goals.filter((goal) => GOALS.includes(goal)).slice(0, 2) : [];
  const seed = Number.isFinite(Number(raw.seed)) && Number(raw.seed) > 0
    ? Math.floor(Number(raw.seed))
    : 1;
  return {
    career,
    chronotype,
    dayStart: /^\d{2}:\d{2}$/.test(raw.dayStart || '') ? raw.dayStart : '06:00',
    dayEnd: /^\d{2}:\d{2}$/.test(raw.dayEnd || '') ? raw.dayEnd : '22:00',
    focusHours,
    obstacle,
    goals,
    seed,
  };
}

function nextSeed() {
  const raw = Number(Date.now() % 2147483646) + 1;
  return Math.max(1, raw);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function withCoachNote(plan, answers = plan?.answers) {
  if (!plan) return plan;
  return { ...plan, coachNote: careerProfileFor(answers?.career).note };
}

function variationLabel(plan) {
  const seed = Number(plan?.answers?.seed || 1);
  return `Variation ${(seed % 8) + 1} of 8`;
}

function buildPlanFor(rawAnswers, seed = nextSeed()) {
  const answers = normalizeAnswers({ ...(rawAnswers || {}), seed });
  const built = buildLocalPlan(answers, TASK_LIBRARY);
  return withCoachNote({
    id: -Math.floor(Date.now() % 100000000),
    clientId: uid('plan'),
    date: state.today,
    answers,
    blocks: built.blocks,
    reasons: built.reasons,
    warnings: built.warnings,
    createdAt: new Date().toISOString(),
  }, answers);
}

function markPlannerSeen() {
  plannerSeen = true;
  try { localStorage.setItem('brain-upgrade:plan-seen', '1'); } catch { /* local store is optional */ }
}

async function savePlannerAnswers(answers) {
  state.plannerAnswers = normalizeAnswers(answers);
  saveCache(state);
  if (!validateDayWindow(state.plannerAnswers.dayStart, state.plannerAnswers.dayEnd).ok) return;
  if (state.online && api.isOnline()) {
    try {
      await api.put('/planner/answers', state.plannerAnswers);
      return;
    } catch (error) {
      if (retryable(error)) queueWrite(state, 'planAnswers', { answers: state.plannerAnswers });
      return;
    }
  }
  queueWrite(state, 'planAnswers', { answers: state.plannerAnswers });
}

async function persistPlan(plan) {
  if (!validateDayWindow(plan.answers.dayStart, plan.answers.dayEnd).ok) return;
  const payload = { ...plan.answers, date: plan.date, clientId: plan.clientId };
  if (!state.online || !api.isOnline()) {
    queueWrite(state, 'planCreate', { ...payload, tempId: plan.id });
    return;
  }
  try {
    const saved = await api.post('/plans', payload);
    const oldId = plan.id;
    plan.id = saved.id;
    planner.history.forEach((item) => { if (item.id === oldId) item.id = saved.id; });
    state.plans = [withCoachNote(saved), ...state.plans.filter((item) => item.id !== saved.id)].slice(0, 10);
    saveCache(state);
  } catch (error) {
    if (retryable(error)) queueWrite(state, 'planCreate', { ...payload, tempId: plan.id });
  }
}

function pushPlanHistory(plan) {
  planner.history = [plan, ...planner.history.filter((item) => String(item.id) !== String(plan.id))].slice(0, 5);
  planner.historyIndex = 0;
}

function loadPlanHistory() {
  if (planner.history.length) return;
  planner.history = state.plans.slice(0, 5).map((plan) => withCoachNote(plan));
  planner.historyIndex = planner.history.length ? 0 : -1;
}

function blockToTask(block, index, prefix, id = null) {
  return {
    id,
    clientId: `${prefix}-${index + 1}`,
    title: String(block.title || '').slice(0, 120),
    startTime: block.startTime,
    endTime: block.endTime,
    durationMin: Math.max(1, Math.round(block.durationMin)),
    category: block.category || 'Rest',
    art: block.art || 'personal-rest',
    description: block.description || block.why || '',
    details: [block.why, block.where].filter(Boolean).slice(0, 5),
    position: index + 1,
  };
}

function fillPlanBlocks(plan, base) {
  const answers = plan.answers;
  const startMin = plannerToMinutes(answers.dayStart);
  const length = dayLength(answers.dayStart, answers.dayEnd);
  const usableEnd = Math.max(480, length - 60);
  const busy = base.filter((task) => !/sleep/i.test(task.title || '')).map((task) => {
    const start = offsetOf(task.startTime, answers.dayStart);
    return { start, end: Math.min(length, start + Number(task.durationMin || 0)) };
  }).filter((range) => range.end > range.start).sort((a, b) => a.start - b.start);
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

  const existing = new Set(base.map((task) => taskKey(task.title, task.startTime)));
  const candidates = (plan.blocks || [])
    .filter((block) => !['sleep', 'close'].includes(block.kind) && !block.essential)
    .filter((block) => !existing.has(taskKey(block.title, block.startTime)))
    .sort((a, b) => b.durationMin - a.durationMin);
  const used = new Set();
  const added = [];
  gaps.forEach((gap) => {
    const fit = candidates.find((block, order) => !used.has(`${block.title}:${order}`)
      && block.durationMin <= gap.end - gap.start
      && !(block.category === 'Health' && block.energy === 'high' && gap.start + block.durationMin > length - 180));
    if (!fit) return;
    used.add(`${fit.title}:${candidates.indexOf(fit)}`);
    added.push({
      ...fit,
      offset: gap.start,
      startTime: clockFromOffset(gap.start, startMin),
      endTime: clockFromOffset(gap.start + fit.durationMin, startMin),
      reason: `At ${clockFromOffset(gap.start, startMin)}, there was a free slot, so ${fit.title.toLowerCase()} fits without moving anything.`,
    });
  });
  return added.sort((a, b) => a.offset - b.offset);
}

async function fitDay(start, end) {
  const base = visibleTasks();
  const oldStart = state.plannerAnswers.dayStart || '06:00';
  const startMin = plannerToMinutes(start);
  const length = dayLength(start, end);
  const ordered = [...base].sort((a, b) => offsetOf(a.startTime, oldStart) - offsetOf(b.startTime, oldStart));
  const sleep = ordered.find((task) => /sleep/i.test(task.title || ''));
  const blocks = [];
  const trimmed = [];
  let cursor = 0;
  ordered.forEach((task) => {
    if (/sleep/i.test(task.title || '')) return;
    const minutes = Math.max(1, Number(task.durationMin) || 0);
    if (cursor + minutes > length - 60) {
      trimmed.push(task.title);
      return;
    }
    const block = {
      ...clone(task),
      offset: cursor,
      startTime: clockFromOffset(cursor, startMin),
      endTime: clockFromOffset(cursor + minutes, startMin),
      durationMin: minutes,
      position: blocks.length + 1,
      id: task.id < 0 || state.override ? task.id : -(9900000 + blocks.length + 1),
    };
    blocks.push(block);
    cursor += minutes;
  });
  if (sleep) {
    blocks.push({
      ...clone(sleep),
      offset: length,
      startTime: end,
      durationMin: Math.max(60, sleepMinutes(start, end)),
      position: blocks.length + 1,
      id: state.override ? sleep.id : -(9900000 + blocks.length + 1),
    });
  }
  state.override = blocks;
  saveCache(state);
  if (state.online && api.isOnline()) {
    try {
      await api.put(`/days/${state.today}/override`, { blocks });
    } catch {
      queueWrite(state, 'dayFit', { date: state.today, blocks });
    }
  } else {
    queueWrite(state, 'dayFit', { date: state.today, blocks });
  }
  await refreshToday();
  render();
  if (trimmed.length) toast(`I trimmed ${trimmed[0].toLowerCase()} to fit your day.`);
}

function hasWindowConflict(start, end) {
  const length = dayLength(start, end);
  return visibleTasks().some((task) => {
    if (/sleep/i.test(task.title || '')) return false;
    const offset = offsetOf(task.startTime, start);
    return offset < 0 || offset + Number(task.durationMin || 0) > length;
  });
}

function updateClock() {
  const clock = document.querySelector('#hero-clock');
  if (!clock) return;
  const now = new Date();
  const parts = [
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ];
  clock.querySelectorAll('[data-clock-part]').forEach((node, index) => {
    if (node.textContent === parts[index]) return;
    node.textContent = parts[index];
    if (index === 2) flipDigit(node, 'flip', 190);
  });
}

function renderHome() {
  const upcoming = nextTask();
  const progress = state.day.progress || progressOf(state.day.completed, state.day.total);
  const circumference = 2 * Math.PI * 46;
  const offset = circumference * (1 - Math.min(100, progress) / 100);
  const celebrating = celebrateProgress;
  celebrateProgress = false;
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  const active = visibleTasks().find((task) => toMinutes(task.startTime) <= now && toMinutes(task.startTime) + task.durationMin > now);
  const isNow = Boolean(upcoming && active && String(upcoming.id) === String(active.id));

  el.main.innerHTML = `
    <div class="bento home-grid">
      <section class="panel panel--teal hero panel--notch-tr" aria-label="Today">
        <div class="hero-meta"><span>${dateLabel(state.today, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><span id="hero-clock" class="live-clock"><span data-clock-part>--</span>:<span data-clock-part>--</span>:<span data-clock-part class="clock-seconds">--</span></span></div>
        <div class="hero-copy">
          <h1 class="display"><span class="hero-line" data-text="SHOW">${letters('SHOW')}</span><span class="hero-line" data-text="EVERY DAY">${letters('EVERY DAY')}</span></h1>
          <p class="hero-sub">${greeting(state.settings.name || 'there')}</p>
          <p class="hero-sub">Seventeen blocks. One day at a time.</p>
        </div>
        <div class="hero-art-wrap">${heroArt()}</div>
        <div class="hero-bottom">
          <div class="progress-block ${celebrating ? 'is-complete' : ''}">
            <svg class="progress-ring" viewBox="0 0 108 108" aria-hidden="true">
              <circle class="track" cx="54" cy="54" r="46"></circle>
              <circle class="fill" cx="54" cy="54" r="46" data-progress-property="strokeDashoffset" data-progress-start="${circumference}" data-progress-value="${offset}" data-progress-unit="" style="stroke-dasharray:${circumference};stroke-dashoffset:${circumference}"></circle>
            </svg>
            <div class="ring-label"><span data-count="${progress}">0</span>%</div>
          </div>
          <div class="today-label"><span class="eyebrow">Today</span><strong><b class="count-value" data-count="${state.day.completed}">0</b> of ${state.day.total} blocks</strong></div>
        </div>
      </section>

      <section class="panel up-next ${isNow ? 'is-now' : ''} panel--notch-bl" aria-label="Up next">
        <p class="eyebrow">Up next</p>
        <div class="up-next-icon ${upcoming ? '' : 'is-sleeping'}">${upcoming ? taskIcon(upcoming.art) : taskIcon('sleep')}</div>
        <h2>${escapeHtml(upcoming?.title || 'Nothing left')}</h2>
        <p>${upcoming ? `${timeLabel(upcoming.startTime)} · ${durationLabel(upcoming.durationMin)}` : 'The day is yours.'}</p>
        <button class="pill pill--dark" type="button" data-action="start-next" data-task-id="${upcoming?.id || ''}">${icon('arrow-right', 20)} Start</button>
      </section>

      <section class="panel panel--dark today-card" aria-label="Today's plan">
        <span class="clock-orbit" aria-hidden="true"></span>
        <div>
          <p class="eyebrow">Today's plan</p>
          <div class="today-count"><b class="count-value" data-count="${state.day.completed}">0</b><span>/${state.day.total}</span> done</div>
          <p class="today-next">Next: ${escapeHtml(upcoming?.title || 'nothing')}, ${upcoming ? timeLabel(upcoming.startTime) : '—'}</p>
        </div>
        <div class="today-actions">
          <button class="pill pill--accent" type="button" data-action="generate-tasks">${icon('wand', 20)} Build my day</button>
          <button class="pill" type="button" data-action="open-plan">${icon('arrow-right', 20)} Open plan</button>
        </div>
      </section>
    </div>`;

  updateClock();
}

function taskForm(task, mode) {
  const value = (key) => escapeHtml(task?.[key] ?? '');
  const artOptions = Object.keys(ART).map((key) => ({ value: key, label: key.replaceAll('-', ' ') }));
  return `
    <form class="inline-form" id="${mode}-form">
      <div class="field"><label for="${mode}-title">Title</label><input id="${mode}-title" name="title" required maxlength="120" value="${value('title')}"></div>
      <div class="row">
        <div class="field"><label for="${mode}-time">Start</label><input id="${mode}-time" name="startTime" type="time" required value="${value('startTime')}"></div>
        <div class="field"><label for="${mode}-duration">Minutes</label><input id="${mode}-duration" name="durationMin" type="number" min="1" max="600" required value="${value('durationMin') || 30}"></div>
      </div>
      <div class="row">
        <div class="field"><label for="${mode}-category">Category</label><input id="${mode}-category" name="category" required maxlength="60" value="${value('category') || 'Study'}"></div>
        <div class="field"><label for="${mode}-art">Art</label>${dropdownMarkup({ id: `${mode}-art`, name: 'art', value: task?.art || 'personal-rest', options: artOptions, label: 'Art' })}</div>
      </div>
      <div class="field"><label for="${mode}-description">Description</label><textarea id="${mode}-description" name="description" rows="2" maxlength="600">${value('description')}</textarea></div>
      <div class="field"><label for="${mode}-details">Tips, one per line</label><textarea id="${mode}-details" name="details" rows="2">${escapeHtml((task?.details || []).join('\n'))}</textarea></div>
      <div class="control-row"><button class="pill pill--accent" type="submit">${mode === 'edit' ? 'Save changes' : 'Add block'}</button><button class="pill" type="button" data-action="cancel-form">Cancel</button></div>
    </form>`;
}

function renderTimetable(params) {
  const flashedTaskId = flashTickId;
  flashTickId = null;
  if (params.has('task')) state.selectedTaskId = params.get('task');
  const tasks = [...visibleTasks()].sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (!tasks.some((task) => String(task.id) === String(state.selectedTaskId))) {
    state.selectedTaskId = tasks[0]?.id ?? null;
  }
  const selected = tasks.find((task) => String(task.id) === String(state.selectedTaskId));
  const now = new Date().getHours() * 60 + new Date().getMinutes();
  const current = tasks.find((task) => toMinutes(task.startTime) <= now && toMinutes(task.startTime) + task.durationMin > now);

  el.main.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Timetable</p>
      <h1>Seventeen blocks, 06:00 to 22:00.</h1>
      <p>Tick what you did. Delete what you did not need. Past days keep their own totals.</p>
    </div>
    <div class="page-grid">
      <section class="panel" aria-label="Daily timeline">
        <div class="panel-head">
          <div>
            <p class="eyebrow">Schedule</p>
            <h2 class="section-title">All blocks</h2>
          </div>
          <div class="head-actions">
            <button class="pill pill--accent" type="button" data-action="generate-tasks">${icon('wand', 20)} Generate tasks</button>
            <button class="pill" type="button" data-action="task-add">${icon('plus', 20)} Add block</button>
            <button class="pill" type="button" data-action="task-reset">${icon('rotate-ccw', 20)} ${resetAsk ? 'Yes, reset' : 'Reset default'}</button>
            ${resetAsk ? '<button class="pill pill--small" type="button" data-action="reset-cancel">Cancel</button>' : ''}
          </div>
        </div>
        <div class="timeline">
          ${tasks.map((task, index) => `
            <div class="timeline-row ${String(task.id) === String(state.selectedTaskId) ? 'selected' : ''} ${String(current?.id) === String(task.id) ? 'now' : ''} ${isDone(task.id) ? 'done' : ''} ${String(removingTaskId) === String(task.id) ? 'is-removing' : ''}"
              role="button" tabindex="0" data-action="task-select" data-task-id="${task.id}">
              <button class="tick ${String(task.id) === String(flashedTaskId) ? 'just-toggled' : ''}" type="button" data-action="tick" data-task-id="${task.id}" aria-pressed="${isDone(task.id)}" aria-label="Mark ${escapeHtml(task.title)} as done">
                ${icon('check', 20)}
              </button>
              <span class="list-icon">${taskIcon(task.art)}</span>
              <span class="timeline-title">${escapeHtml(task.title)}</span>
              <span>${String(current?.id) === String(task.id) ? '<span class="now-tag">Now</span>' : `<span class="timeline-time">${timeLabel(task.startTime)}</span>`}</span>
            </div>`).join('') || `<div class="empty-state empty-plan"><div class="empty-illustration is-scribbling" aria-hidden="true">${icon('wand', 30)}</div><p class="muted">Nothing planned. Answer five questions and get a day.</p><button class="pill pill--accent pill--large" type="button" data-action="generate-tasks">${icon('wand', 20)} Generate tasks</button></div>`}
        </div>
        ${addingTask ? `<div class="row-reveal"><div>${taskForm(null, 'add')}</div></div>` : ''}
      </section>

      <aside class="panel detail" aria-label="Selected activity">
        ${selected ? `
          <div class="detail-art">${taskArt(selected.art)}</div>
          <p class="detail-meta">${timeLabel(selected.startTime)} · ${durationLabel(selected.durationMin)} · ${escapeHtml(selected.category)}</p>
          ${suggestedScene(selected.category) ? `<button class="scene-chip" type="button" data-action="suggest-scene" data-suggest-scene="${suggestedScene(selected.category)}">${icon('headphones', 14)} Suggested sound: ${sceneLabel(suggestedScene(selected.category))}</button>` : ''}
          <h2>${escapeHtml(selected.title)}</h2>
          <p class="muted">${escapeHtml(selected.description)}</p>
          <ol class="tips">${(selected.details || []).map((tip) => `<li>${escapeHtml(tip)}</li>`).join('')}</ol>
          <div class="detail-actions">
            <div class="control-row">
              <button class="pill ${isDone(selected.id) ? '' : 'pill--accent'} ${String(selected.id) === String(flashedTaskId) ? 'just-toggled' : ''}" type="button" data-action="tick" data-task-id="${selected.id}">${icon('check', 20)} ${isDone(selected.id) ? 'Undo tick' : 'Tick it off'}</button>
              <button class="pill" type="button" data-action="task-edit">${icon('pencil', 20)} Edit</button>
              <button class="pill" type="button" data-action="task-delete">${icon('trash-2', 20)} Delete</button>
            </div>
          </div>
          ${editingTaskId === selected.id ? taskForm(selected, 'edit') : ''}
          ${deleteAskId === selected.id ? `
            <div class="danger-zone">
              <p>Delete <strong>${escapeHtml(selected.title)}</strong>? Past days keep their totals.</p>
              <div class="control-row"><button class="pill pill--dark" type="button" data-action="task-delete-confirm" data-task-id="${selected.id}">Delete</button><button class="pill" type="button" data-action="task-delete-cancel">Keep it</button></div>
            </div>` : ''}
        ` : '<p class="muted">Nothing selected.</p>'}
      </aside>
    </div>`;
}

function animateNumbers(root) {
  root.querySelectorAll('[data-count]').forEach((node) => tweenNumber(node, node.dataset.count));
}

function renderStats() {
  const stats = state.stats || {};
  const weekly = stats.weekly || [];
  const maxCompletion = Math.max(1, ...weekly.map((day) => day.progress));
  const maxHours = Math.max(0.1, ...weekly.map((day) => day.studyHours));
  const metrics = [
    ['Tasks today', stats.tasksToday ?? 0],
    ['Total study hours', stats.totalStudyHours ?? 0],
    ['Weekly study hours', stats.weeklyStudyHours ?? 0],
    ['Streak', stats.streak ?? 0],
    ['Monthly productivity', `${stats.monthlyProductivity ?? 0}%`],
    ['Learning sessions', stats.learningSessions ?? 0],
  ];

  el.main.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Stats</p>
      <h1>The numbers, plain.</h1>
      <p>Study time counts Study, Coding, Language, Memory and Project blocks.</p>
    </div>
    <section class="panel">
      <table class="metric-table">
        <thead><tr><th>Number</th><th>Today / all time</th></tr></thead>
        <tbody>${metrics.map(([label, value]) => `<tr><td>${label}</td><td>${typeof value === 'number' ? `<span data-count="${value}">0</span>` : value}</td></tr>`).join('')}</tbody>
      </table>
    </section>
    <div class="page-grid page-grid--stats" style="margin-top:var(--gutter)">
      <section class="panel">
        <h2 class="section-title">Weekly completion</h2>
        <div class="chart">${weekly.map((day) => `<div class="bar ${day.date === state.today ? 'accent' : ''}" title="${dateLabel(day.date)}: ${day.progress}%"><span data-progress-scale="${Math.max(0.04, day.progress / maxCompletion)}"></span><small>${dateLabel(day.date, { weekday: 'short' })}</small></div>`).join('')}</div>
      </section>
      <section class="panel">
        <h2 class="section-title">Weekly study hours</h2>
        <div class="chart">${weekly.map((day) => `<div class="bar ${day.date === state.today ? 'accent' : ''}" title="${dateLabel(day.date)}: ${day.studyHours}h"><span data-progress-scale="${Math.max(0.04, day.studyHours / maxHours)}"></span><small>${dateLabel(day.date, { weekday: 'short' })}</small></div>`).join('')}</div>
      </section>
    </div>`;
}

function renderNotes() {
  el.main.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Notes & goals</p>
      <h1>Put it somewhere.</h1>
      <p class="editorial-aside">A goal is a promise you can tick. A note is just a note.</p>
    </div>
    <div class="page-grid page-grid--notes">
      <section class="panel">
        <h2 class="section-title">Today's goals</h2>
        <div>${state.goals.map((goal) => `
          <div class="goal-row ${goal.done ? 'done' : ''}">
            <button class="tick" type="button" data-action="goal-toggle" data-id="${goal.id}" aria-pressed="${goal.done}" aria-label="Toggle goal">${icon('check', 20)}</button>
            <span>${escapeHtml(goal.text)}</span>
            <button class="link-button" type="button" data-action="goal-delete" data-id="${goal.id}" aria-label="Delete goal">${icon('trash-2', 20)}</button>
          </div>`).join('') || `<div class="empty-state"><div class="empty-illustration is-scribbling" aria-hidden="true">${icon('pencil', 26)}</div><p class="muted">No goals yet. Write one.</p></div>`}</div>
        <form class="inline-form" id="goal-form">
          <div class="field"><label class="visually-hidden" for="goal-text">New goal</label><input id="goal-text" name="text" maxlength="300" placeholder="Finish the DB worksheet" required></div>
          <button class="pill pill--accent" type="submit">Add goal</button>
        </form>
        <div class="empty-guide">
          <p class="eyebrow">A good goal</p>
          <p>Small enough to finish today. Clear enough to know when it is done.</p>
          <ul><li>Finish the database worksheet</li><li>Revise chapter four</li><li>Send the course form</li></ul>
        </div>
      </section>
      <section class="panel">
        <h2 class="section-title">Notes</h2>
        <div>${state.notes.map((note) => `
          <article class="note-entry">
            <time datetime="${escapeHtml(note.createdAt)}">${new Date(note.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</time>
            <p>${escapeHtml(note.text)}</p>
            <button class="link-button" type="button" data-action="note-delete" data-id="${note.id}">Delete</button>
          </article>`).join('') || `<div class="empty-state"><div class="empty-illustration is-sleeping" aria-hidden="true">${icon('moon', 26)}</div><p class="muted">No notes yet.</p></div>`}</div>
        <form class="inline-form" id="note-form">
          <div class="field"><label class="visually-hidden" for="note-text">New note</label><textarea id="note-text" name="text" rows="3" maxlength="4000" placeholder="Revise normalisation before Thursday's DB lab" required></textarea></div>
          <button class="pill pill--accent" type="submit">Save note</button>
        </form>
        <div class="empty-guide">
          <p class="eyebrow">Worth keeping</p>
          <p>A note holds the thing you would otherwise lose: a date, a decision, an idea that needs time.</p>
          <p class="editorial-aside">Write it now. Sort it later.</p>
        </div>
      </section>
    </div>`;
}

function renderSettings() {
  const s = state.settings;
  const audio = sound.getState();
  const motionState = getAmbientState();
  const bubbleSettings = getBubbleSettings();
  const music = getBackgroundMusicState();
  el.main.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Settings</p>
      <h1>Make it yours.</h1>
      <p>One profile on this machine. No email, no password.</p>
    </div>
    <div class="stack">
      <section class="panel">
        <form class="settings-form" id="settings-form">
          <div class="field"><label for="setting-name">Name</label><input id="setting-name" name="name" maxlength="60" required value="${escapeHtml(s.name || '')}"></div>
          <div class="field"><label for="setting-theme">Theme</label>${dropdownMarkup({ id: 'setting-theme', name: 'theme', value: s.theme, options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }], label: 'Theme' })}</div>
          <div class="field"><label for="sound-theme">Sound theme</label>${dropdownMarkup({ id: 'sound-theme', name: 'soundTheme', value: audio.theme, options: [{ value: 'soft', label: 'Soft' }, { value: 'crisp', label: 'Crisp' }, { value: 'off', label: 'Off' }], label: 'Sound theme' })}</div>
          <label class="switch-row"><span>Interface sound</span><input type="checkbox" name="soundEnabled" aria-label="Interface sound" ${audio.enabled ? 'checked' : ''}></label>
          <div class="field sound-field"><label for="sound-volume">Effects volume <output id="sound-volume-value">${audio.volume}%</output></label><input id="sound-volume" type="range" min="0" max="100" value="${audio.volume}" aria-label="Effects volume"></div>
          <div class="field sound-field"><label for="ambient-volume">Ambient volume <output id="ambient-volume-value">${audio.ambientVolume}%</output></label><input id="ambient-volume" type="range" min="0" max="100" value="${audio.ambientVolume}" aria-label="Ambient volume"></div>
          <label class="switch-row"><span>Sound effects</span><input type="checkbox" name="sfxEnabled" aria-label="Sound effects" ${audio.sfx ? 'checked' : ''}></label>
          <label class="switch-row"><span>Ambient sound</span><input type="checkbox" name="ambientEnabled" aria-label="Ambient sound" ${audio.ambient ? 'checked' : ''}></label>
          <div class="control-row"><button class="pill" type="button" data-action="open-mixer">Open Soundscape</button></div>
          <label class="switch-row"><span>Ambient motion</span><input type="checkbox" name="ambientMotion" aria-label="Ambient motion" ${motionState.enabled ? 'checked' : ''}></label>
          <label class="switch-row"><span>Calm mode while focusing</span><input type="checkbox" name="calmFocus" aria-label="Calm mode while focusing" ${motionState.calm ? 'checked' : ''}></label>
          <label class="switch-row"><span>Task sound</span><input type="checkbox" name="taskSound" aria-label="Task sound" ${s.taskSound ? 'checked' : ''}></label>
          <label class="switch-row"><span>Timer sound</span><input type="checkbox" name="timerSound" aria-label="Timer sound" ${s.timerSound ? 'checked' : ''}></label>
          <div class="field"><label for="setting-timezone">Time zone</label><input id="setting-timezone" name="timezone" maxlength="80" value="${escapeHtml(s.timezone)}"></div>
          <div><button class="pill pill--accent" type="submit">Save settings</button></div>
        </form>
      </section>
      <section class="panel" aria-labelledby="background-heading">
        <p class="eyebrow">Background</p>
        <h2 class="section-title" id="background-heading">Quiet underlay.</h2>
        <label class="switch-row"><span>Background music</span><input type="checkbox" data-music-setting="enabled" aria-label="Background music" ${music.enabled ? 'checked' : ''}></label>
        <label class="switch-row"><span>Bubbles</span><input type="checkbox" data-bubble-setting="enabled" aria-label="Bubbles" ${bubbleSettings.enabled ? 'checked' : ''}></label>
        <div class="field"><label for="bubble-density">Density</label>${dropdownMarkup({ id: 'bubble-density', value: bubbleSettings.density, options: [{ value: 'few', label: 'Few' }, { value: 'normal', label: 'Normal' }, { value: 'many', label: 'Many' }], label: 'Bubble density', data: { 'bubble-setting': 'density' } })}</div>
        <div class="field"><label for="bubble-speed">Speed</label>${dropdownMarkup({ id: 'bubble-speed', value: bubbleSettings.speed, options: [{ value: 'slow', label: 'Slow' }, { value: 'calm', label: 'Calm' }, { value: 'normal', label: 'Normal' }], label: 'Bubble speed', data: { 'bubble-setting': 'speed' } })}</div>
        <label class="switch-row"><span>Pop bubbles</span><input type="checkbox" data-bubble-setting="pop" aria-label="Pop bubbles" ${bubbleSettings.pop ? 'checked' : ''}></label>
        <label class="switch-row"><span>Pause while focusing</span><input type="checkbox" data-bubble-setting="pauseFocus" aria-label="Pause bubbles while focusing" ${bubbleSettings.pauseFocus ? 'checked' : ''}></label>
      </section>
      <section class="panel">
        <h2 class="section-title">Backup</h2>
        <p class="muted">Export gives you the whole SQLite data set as JSON. Import replaces what is here.</p>
        <div class="control-row"><button class="pill" type="button" data-action="export">Export JSON</button><label class="pill" for="import-file">Choose backup</label><input id="import-file" class="visually-hidden" type="file" accept="application/json"></div>
        <div id="import-confirm"></div>
      </section>
      <section class="panel danger-panel">
        <p class="eyebrow">Delete everything</p>
        <h2 class="section-title">Start clean.</h2>
        <form id="delete-form" class="inline-form">
          <div class="field"><label for="delete-word">Type DELETE to confirm</label><input id="delete-word" name="word" autocomplete="off" required></div>
          <div><button class="pill pill--dark" type="submit">Delete all data</button></div>
        </form>
      </section>
    </div>`;

  const volume = el.main.querySelector('#sound-volume');
  volume.addEventListener('input', () => {
    sound.setVolume(volume.value);
    el.main.querySelector('#sound-volume-value').textContent = `${volume.value}%`;
  });
  const ambientVolume = el.main.querySelector('#ambient-volume');
  ambientVolume.addEventListener('input', () => {
    sound.setAmbientVolume(ambientVolume.value);
    el.main.querySelector('#ambient-volume-value').textContent = `${ambientVolume.value}%`;
  });
  el.main.querySelector('#sound-theme').addEventListener('change', (event) => {
    sound.setTheme(event.target.value);
    sound.play('click');
  });
  el.main.querySelector('[name="soundEnabled"]').addEventListener('change', (event) => {
    if (!event.target.checked) sound.play('toggle-off', { force: true });
    sound.setEnabled(event.target.checked, { silent: true });
    if (event.target.checked) sound.play('toggle-on');
  });
  [['sfxEnabled', 'setSfxEnabled'], ['ambientEnabled', 'setAmbientEnabled']].forEach(([name, method]) => {
    el.main.querySelector(`[name="${name}"]`).addEventListener('change', (event) => {
      if (!event.target.checked) sound.play('toggle-off');
      sound[method](event.target.checked);
      if (event.target.checked) sound.play('toggle-on');
    });
  });
  el.main.querySelector('[name="ambientMotion"]').addEventListener('change', (event) => setAmbientMotion(event.target.checked));
  el.main.querySelector('[name="calmFocus"]').addEventListener('change', (event) => setCalmFocus(event.target.checked));
  el.main.querySelector('[data-music-setting="enabled"]').addEventListener('change', (event) => {
    setBackgroundMusicEnabled(event.target.checked);
  });
  el.main.querySelectorAll('[data-bubble-setting]').forEach((control) => {
    control.addEventListener('change', (event) => {
      const input = event.target;
      const value = input.type === 'checkbox' ? input.checked : input.value;
      setBubbleSetting(input.dataset.bubbleSetting, value);
    });
  });

  el.main.querySelector('#import-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.version !== 1 || !data.profile) throw new Error('wrong shape');
      el.main.querySelector('#import-confirm').innerHTML = `
        <div class="danger-zone" style="background:var(--paper);color:var(--text)">
          <p>Backup from ${escapeHtml(String(data.exportedAt || 'an unknown date').slice(0, 10))}. Restore it?</p>
          <button class="pill pill--accent" type="button" data-action="import-confirm">Restore backup</button>
          <button class="pill" type="button" data-action="import-cancel">Cancel</button>
        </div>`;
      el.main.querySelector('[data-action="import-confirm"]').addEventListener('click', async () => {
        try {
          const result = await api.post('/import', data);
          await syncFromServer(state);
          announceBadges(result.badges);
          toast('Backup restored.');
          render();
        } catch (error) { friendly(error); }
      });
      el.main.querySelector('[data-action="import-cancel"]').addEventListener('click', () => {
        el.main.querySelector('#import-confirm').innerHTML = '';
      });
    } catch {
      toast('That is not a Brain Upgrade backup.');
    }
  });
}

async function exportBackup() {
  try {
    const data = await api.get('/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `brain-upgrade-${state.today}.json`;
    link.click();
    URL.revokeObjectURL(url);
  } catch (error) { friendly(error); }
}

function showNameGate() {
  el.gate.hidden = false;
  el.gate.classList.remove('is-closing');
  sound.play('modal-open');
  el.gate.innerHTML = `
    <form class="panel gate-card" id="name-form">
      <p class="eyebrow">First run</p>
      <h2>What should I call you?</h2>
      <p>Just a name. No email, no password. It stays on this machine.</p>
      <div class="field"><label class="visually-hidden" for="gate-name">Your name</label><input id="gate-name" name="name" maxlength="60" required placeholder="Dilan" autofocus></div>
      <p class="field-error" id="gate-error" hidden></p>
      <div class="control-row"><button class="pill pill--accent" type="submit">Save name</button></div>
    </form>`;
  el.gate.querySelector('#name-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = el.gate.querySelector('#gate-name').value.trim();
    if (!name) {
      const error = el.gate.querySelector('#gate-error');
      error.textContent = 'Enter a name to continue.';
      error.hidden = false;
      flashClass(error, 'is-shaking');
      sound.play('error');
      return;
    }
    await doWrite({
      type: 'settings',
      payload: { name },
      optimistic: () => { state.settings.name = name; },
      call: () => api.patch('/settings', { name }),
    });
    sound.play('modal-close');
    el.gate.classList.add('is-closing');
    setTimeout(() => {
      el.gate.hidden = true;
      el.gate.classList.remove('is-closing');
      render();
    }, 220);
  });
}

function plannerFoot() {
  return '<p class="planner-foot">Built from rules and a sleep-science checklist, not an AI model. It runs on your device.</p>';
}

function plannerHead(title, note) {
  return `
    <div class="planner-head">
      <div><p class="eyebrow planner-eyebrow">Plan builder</p><h2>${escapeHtml(title)}</h2><p>${escapeHtml(note)}</p></div>
      <button class="link-button planner-close" type="button" data-plan-action="close" aria-label="Close plan builder">${icon('x', 22)}</button>
    </div>`;
}

function ensurePlannerOverlay() {
  if (plannerOverlay) return plannerOverlay;
  plannerOverlay = document.createElement('div');
  plannerOverlay.className = 'planner-overlay';
  plannerOverlay.id = 'planner-overlay';
  plannerOverlay.hidden = true;
  plannerOverlay.setAttribute('role', 'dialog');
  plannerOverlay.setAttribute('aria-modal', 'true');
  plannerOverlay.setAttribute('aria-label', 'Plan builder');
  document.body.append(plannerOverlay);
  plannerOverlay.addEventListener('click', handlePlannerClick);
  plannerOverlay.addEventListener('change', handlePlannerChange);
  return plannerOverlay;
}

function syncGenerateFab() {
  if (!generateFab) return;
  const dialogOpen = Boolean(
    (plannerOverlay && !plannerOverlay.hidden)
    || (libraryOverlay && !libraryOverlay.hidden)
    || isSoundMixerOpen()
    || !el.gate.hidden,
  );
  generateFab.hidden = currentRoute().path !== '/timetable' || dialogOpen;
}

function showPlannerOverlay(markup, label = 'Plan builder') {
  const overlay = ensurePlannerOverlay();
  overlay.innerHTML = markup;
  overlay.setAttribute('aria-label', label);
  overlay.hidden = false;
  syncGenerateFab();
  sound.play('modal-open');
  requestAnimationFrame(() => overlay.querySelector('button, input, dropdown-menu')?.focus?.());
}

function closePlannerOverlay() {
  if (!plannerOverlay || plannerOverlay.hidden) return;
  plannerOverlay.hidden = true;
  plannerOverlay.innerHTML = '';
  plannerOverlay.setAttribute('aria-expanded', 'false');
  sound.play('modal-close');
  syncGenerateFab();
}

function openGenerateMenu() {
  markPlannerSeen();
  loadPlanHistory();
  planner.view = 'menu';
  planner.error = '';
  const answers = normalizeAnswers(state.plannerAnswers);
  showPlannerOverlay(`
    <div class="quick-card">
      ${plannerHead('Make a day', 'Saved answers are ready. Pick what you need.')}
      <div class="quick-list">
        <button type="button" data-plan-action="generate-again">${icon('wand', 20)}<span><strong>Generate again</strong><small>New variation, same answers</small></span></button>
        <button type="button" data-plan-action="change-answers">${icon('pencil', 20)}<span><strong>Change my answers</strong><small>Start the five questions</small></span></button>
        <button type="button" data-plan-action="today-only">${icon('calendar', 20)}<span><strong>Add tasks to today only</strong><small>Your saved task list stays as it is</small></span></button>
        <button type="button" data-plan-action="pick-library">${icon('list', 20)}<span><strong>Pick from library</strong><small>Choose from all 50 blocks</small></span></button>
      </div>
      <p class="mode-note">Last used: ${escapeHtml(answers.career)} · ${escapeHtml(answers.dayStart)} to ${escapeHtml(answers.dayEnd)}.</p>
      ${plannerFoot()}
    </div>`, 'Plan options');
}

function wizardQuestion() {
  const step = planner.step;
  if (step === 0) {
    return {
      title: 'What are you mainly working on?',
      note: 'I choose the hard blocks around this.',
      grid: CAREER_ANSWERS.map((value) => `<button class="choice-pill" type="button" data-plan-action="choice" data-plan-key="career" data-plan-value="${escapeHtml(value)}" aria-pressed="${planner.draft.career === value}">${escapeHtml(value)}${planner.draft.career === value ? icon('check', 18) : ''}</button>`).join(''),
    };
  }
  if (step === 1) {
    return {
      title: 'When do you think best?',
      note: 'The first hard work goes in that window.',
      grid: CHRONOTYPES.map((value) => `<button class="choice-pill" type="button" data-plan-action="choice" data-plan-key="chronotype" data-plan-value="${escapeHtml(value)}" aria-pressed="${planner.draft.chronotype === value}">${escapeHtml(value)}${planner.draft.chronotype === value ? icon('check', 18) : ''}</button>`).join(''),
    };
  }
  if (step === 2) {
    return {
      title: 'How much deep work fits today?',
      note: 'I protect that time and keep the rest light.',
      grid: FOCUS_HOURS.map((value) => `<button class="choice-pill" type="button" data-plan-action="choice" data-plan-key="focusHours" data-plan-value="${value}" aria-pressed="${Number(planner.draft.focusHours) === value}">${value} hours${Number(planner.draft.focusHours) === value ? icon('check', 18) : ''}</button>`).join(''),
    };
  }
  if (step === 3) {
    const values = ['', ...OBSTACLES];
    return {
      title: 'What usually gets in the way?',
      note: 'Choose none if today is clear.',
      grid: values.map((value) => {
        const label = value || 'Nothing in particular';
        return `<button class="choice-pill" type="button" data-plan-action="choice" data-plan-key="obstacle" data-plan-value="${escapeHtml(value)}" aria-pressed="${planner.draft.obstacle === value}">${escapeHtml(label)}${planner.draft.obstacle === value ? icon('check', 18) : ''}</button>`;
      }).join(''),
    };
  }
  const length = dayLength(planner.draft.dayStart, planner.draft.dayEnd);
  const sleep = sleepMinutes(planner.draft.dayStart, planner.draft.dayEnd);
  const start = planner.draft.dayStart;
  const end = planner.draft.dayEnd;
  const conflict = hasWindowConflict(start, end) && !planner.conflict?.resolved;
  const dayNote = `${Math.floor(length / 60)} hours ${String(length % 60).padStart(2, '0')} minutes awake · ${Math.floor(sleep / 60)} hours for sleep.`;
  const goals = GOALS.map((goal) => {
    const chosen = planner.draft.goals.includes(goal);
    return `<button class="chip" type="button" data-plan-action="goal" data-plan-value="${escapeHtml(goal)}" aria-pressed="${chosen}">${escapeHtml(goal)}</button>`;
  }).join('');
  const warnings = [];
  if (length < 480) warnings.push("That's a very short day. Give yourself at least 8 hours.");
  if (length < 420) warnings.push('Under 7 hours. Your focus pays for it tomorrow.');
  if (length > 1200) warnings.push("That's a very long day. Leave at least 4 hours for sleep.");
  return {
    title: 'When does your day run?',
    note: 'Fifteen-minute steps. The end can be tomorrow.',
    grid: `
      <div class="planner-day-settings">
        <div class="field"><label for="plan-day-start">Day starts</label>${dropdownMarkup({ id: 'plan-day-start', value: start, options: timeOptions(), label: 'Day starts', data: { time: '' } })}</div>
        <div class="field"><label for="plan-day-end">Day ends</label>${dropdownMarkup({ id: 'plan-day-end', value: end, options: timeOptions(), label: 'Day ends', data: { time: '' } })}</div>
      </div>
      <p class="mode-note" data-role="day-note">${escapeHtml(dayNote)}</p>
      ${warnings.map((warning) => `<p class="planner-warning">${escapeHtml(warning)}</p>`).join('')}
      <p class="eyebrow" style="margin-top:var(--space-2)">What matters most? Choose up to two.</p>
      <div class="chip-row">${goals}</div>
      ${conflict ? `
        <div class="danger-zone" data-role="day-conflict">
          <p>Move your blocks to fit ${escapeHtml(start)}–${escapeHtml(end)}?</p>
          <div class="control-row">
            <button class="pill" type="button" data-plan-action="conflict-keep">Keep times</button>
            <button class="pill pill--accent" type="button" data-plan-action="conflict-fit">Fit my day</button>
          </div>
        </div>` : ''}`,
  };
}

function renderWizard() {
  const question = wizardQuestion();
  showPlannerOverlay(`
    <div class="planner-card">
      ${plannerHead('Build your day', 'Five questions. No login, no model.')}
      <div class="planner-progress" aria-label="Question ${planner.step + 1} of 5">
        ${Array.from({ length: 5 }, (_, index) => `<i class="${index < planner.step ? 'done' : index === planner.step ? 'current' : ''}"></i>`).join('')}
      </div>
      <div class="planner-question">
        <h3>${escapeHtml(question.title)}</h3>
        <p>${escapeHtml(question.note)}</p>
        <div class="choice-grid ${planner.step === 4 ? 'choice-grid--form' : ''}">${question.grid}</div>
        ${planner.error ? `<p class="planner-error" role="alert">${escapeHtml(planner.error)}</p>` : ''}
      </div>
      <div class="planner-actions">
        <button class="pill" type="button" data-plan-action="wizard-back">${planner.step === 0 ? 'Cancel' : 'Back'}</button>
        <button class="pill pill--accent" type="button" data-plan-action="wizard-next">${planner.step === 4 ? 'Build my day' : 'Next'}</button>
      </div>
      ${plannerFoot()}
    </div>`, 'Five-question planner');
  if (planner.step === 4) bindWizardDropdowns();
}

function bindWizardDropdowns() {
  ['plan-day-start', 'plan-day-end'].forEach((id) => {
    const node = ensurePlannerOverlay().querySelector(`#${id}`);
    if (!node) return;
    node.addEventListener('change', (event) => {
      const key = id === 'plan-day-start' ? 'dayStart' : 'dayEnd';
      planner.draft[key] = event.target.value;
      planner.conflict = { resolved: false };
      const length = dayLength(planner.draft.dayStart, planner.draft.dayEnd);
      const note = ensurePlannerOverlay().querySelector('[data-role="day-note"]');
      if (note) note.textContent = `${Math.floor(length / 60)} hours ${String(length % 60).padStart(2, '0')} minutes awake · ${Math.floor(sleepMinutes(planner.draft.dayStart, planner.draft.dayEnd) / 60)} hours for sleep.`;
      setTimeout(() => { if (planner.view === 'wizard') renderWizard(); }, 0);
    });
  });
}

function startWizard() {
  markPlannerSeen();
  planner.view = 'wizard';
  planner.step = 0;
  planner.error = '';
  planner.conflict = { resolved: false };
  planner.draft = normalizeAnswers(state.plannerAnswers);
  planner.draft.goals = [...planner.draft.goals];
  planner.draft.seed = nextSeed();
  renderWizard();
}

function currentPlan() {
  return planner.plan;
}

function validWizardStep() {
  const draft = planner.draft;
  if (planner.step === 0 && !CAREER_ANSWERS.includes(draft.career)) return false;
  if (planner.step === 1 && !CHRONOTYPES.includes(draft.chronotype)) return false;
  if (planner.step === 2 && !FOCUS_HOURS.includes(Number(draft.focusHours))) return false;
  if (planner.step === 3 && draft.obstacle !== '' && !OBSTACLES.includes(draft.obstacle)) return false;
  if (planner.step === 4 && hasWindowConflict(draft.dayStart, draft.dayEnd) && !planner.conflict?.resolved) return false;
  return true;
}

async function finishWizard() {
  if (!validWizardStep()) {
    planner.error = 'Pick one so I can build around it';
    renderWizard();
    return;
  }
  planner.error = '';
  await generatePlan(planner.draft, planner.mode === 'today' ? 'today' : 'full');
}

async function generatePlan(rawAnswers, mode = 'full') {
  const plan = buildPlanFor(rawAnswers);
  planner.plan = plan;
  planner.mode = mode;
  planner.view = 'result';
  planner.swapIndex = -1;
  planner.conflict = { resolved: true };
  planner.error = '';
  planner.warning = mode === 'full' ? 'This replaces your current plan. You can undo it for 30 seconds.' : '';
  pushPlanHistory(plan);
  await savePlannerAnswers(plan.answers);
  await persistPlan(plan);
  renderResult();
}

function swapCandidates(block) {
  const library = TASK_LIBRARY.filter((task) => task.id !== 50 && task.id !== block.taskId);
  const related = library.filter((task) => task.category === block.category || task.energy === block.energy);
  return (related.length ? related : library).slice(0, 6);
}

function renderSwapPanel(plan, block) {
  if (planner.swapIndex < 0 || !block) return '';
  return `
    <div class="swap-list" data-role="swap-list">
      <p class="eyebrow">Swap ${escapeHtml(block.title)} for</p>
      ${swapCandidates(block).map((task) => `
        <button class="choice-pill" type="button" data-plan-action="swap-task" data-plan-value="${task.id}">
          ${escapeHtml(task.name)}<small>${task.durationMin} min · ${escapeHtml(task.category)}</small>
        </button>`).join('')}
      <button class="pill pill--small" type="button" data-plan-action="swap-next">Another block</button>
    </div>`;
}

function renderResult() {
  const plan = currentPlan();
  if (!plan) { openGenerateMenu(); return; }
  planner.view = 'result';
  const modes = [['full', 'Full day'], ['fill', 'Fill gaps'], ['today', 'Today only']];
  const rows = (plan.blocks || []).map((block, index) => `
    <div class="plan-row" data-plan-row="${index}">
      <span class="plan-time">${escapeHtml(block.startTime)}<br><small>${escapeHtml(block.endTime)}</small></span>
      <span class="plan-art" aria-hidden="true">${taskArt(block.art)}</span>
      <span class="plan-copy"><strong>${escapeHtml(block.title)}</strong><span>${escapeHtml(block.reason || block.why || block.description || '')}</span></span>
      <span class="plan-kind">${escapeHtml(block.kind || 'task')}</span>
    </div>`).join('');
  const reasons = (plan.reasons || []).slice(0, 8).map((reason) => `<li>${escapeHtml(reason)}</li>`).join('');
  const warnings = (plan.warnings || []).length
    ? plan.warnings.map((warning) => `<li>${escapeHtml(warning)}</li>`).join('')
    : '<li>No warnings. Sleep stays at the end.</li>';
  const historyLabel = planner.history.length
    ? `${planner.historyIndex + 1} of ${planner.history.length}`
    : '1 of 1';
  showPlannerOverlay(`
    <div class="planner-card">
      ${plannerHead('Your day, built', `${plan.blocks?.length || 0} blocks · ${escapeHtml(plan.answers?.dayStart || '06:00')} to ${escapeHtml(plan.answers?.dayEnd || '22:00')}`)}
      <div class="planner-meta">
        <span class="variation-chip">${escapeHtml(variationLabel(plan))}</span>
        <div class="mode-segment" role="group" aria-label="How to use this plan">
          ${modes.map(([value, label]) => `<button class="mode-button" type="button" data-plan-action="set-mode" data-plan-value="${value}" aria-pressed="${planner.mode === value}">${label}</button>`).join('')}
        </div>
      </div>
      ${planner.warning ? `<p class="planner-warning">${escapeHtml(planner.warning)}</p>` : ''}
      <div class="planner-timeline">${rows}</div>
      <div class="planner-columns">
        <section><h3>Why this plan</h3><ol>${reasons}</ol></section>
        <div class="planner-notes">
          <section><h3>Coach's note</h3><p class="coach-note">${escapeHtml(plan.coachNote || careerProfileFor(plan.answers?.career).note)}</p></section>
          <section><h3>Warnings</h3><ul>${warnings}</ul></section>
        </div>
      </div>
      ${renderSwapPanel(plan, plan.blocks?.[planner.swapIndex])}
      ${planner.error ? `<p class="planner-error" role="alert">${escapeHtml(planner.error)}</p>` : ''}
      <div class="planner-actions">
        <button class="pill" type="button" data-plan-action="result-back">Back</button>
        <button class="pill" type="button" data-plan-action="swap-toggle">Swap a task</button>
        <button class="pill" type="button" data-plan-action="shuffle">${icon('shuffle', 18)} Shuffle</button>
        <button class="pill pill--accent" type="button" data-plan-action="use-plan">Use this plan</button>
      </div>
      <div class="history-bar">
        <button class="pill" type="button" data-plan-action="history-prev" ${planner.historyIndex >= planner.history.length - 1 ? 'disabled' : ''}>Prev</button>
        <span>Last five plans · ${escapeHtml(historyLabel)}</span>
        <button class="pill" type="button" data-plan-action="history-next" ${planner.historyIndex <= 0 ? 'disabled' : ''}>Next</button>
      </div>
      ${plannerFoot()}
    </div>`, 'Generated plan');
}

function renderApplyConfirm() {
  const plan = currentPlan();
  if (!plan) { openGenerateMenu(); return; }
  planner.view = 'confirm';
  const modeLabel = planner.mode === 'today' ? 'today only' : planner.mode === 'fill' ? 'free gaps only' : 'your whole day';
  showPlannerOverlay(`
    <div class="quick-card">
      ${plannerHead('Before I apply', `This uses ${modeLabel}.`)}
      <p><strong>You have ${planner.tickCount} blocks ticked today. Keep them?</strong></p>
      <p class="mode-note">I match ticks by task name and time.</p>
      ${planner.mode === 'full' ? '<p class="planner-warning">This replaces your current plan. You can undo it for 30 seconds.</p>' : ''}
      <div class="control-row">
        <button class="pill pill--accent" type="button" data-plan-action="confirm-keep">Keep my ticks</button>
        <button class="pill" type="button" data-plan-action="confirm-fresh">Start fresh</button>
      </div>
      <div class="control-row"><button class="link-button" type="button" data-plan-action="confirm-back">Back</button></div>
      ${plannerFoot()}
    </div>`, 'Confirm plan');
}

function prepareApply() {
  const plan = currentPlan();
  if (!plan) return;
  planner.tickCount = state.day.tasks?.length || 0;
  if (planner.tickCount > 0) renderApplyConfirm();
  else applyPlan(plan, false);
}

function rememberUndo(plan, mode, keepTicks) {
  const snapshot = {
    planId: plan.id, date: state.today, mode, keepTicks,
    tasks: clone(state.tasks), override: clone(state.override),
    completions: clone(state.day.tasks), savedAt: Date.now(),
  };
  try { localStorage.setItem(PLANNER_UNDO_KEY, JSON.stringify(snapshot)); } catch { /* storage is optional */ }
}

function optimisticApply(plan, mode, keepTicks) {
  const before = visibleTasks();
  const beforeById = new Map(before.map((task) => [String(task.id), taskKey(task.title, task.startTime)]));
  const doneKeys = new Set(state.day.tasks.map((row) => beforeById.get(String(row.task_id)) || taskKey(row.task_title, '')));
  const seed = Math.floor(Date.now() % 100000000);
  let tasks = state.tasks;
  let override = state.override;
  let appliedCount = 0;

  if (mode === 'today') {
    override = plan.blocks.map((block, index) => ({
      ...blockToTask(block, index, 'today-plan', -(seed + index + 1)),
      offset: block.offset,
      kind: block.kind,
      essential: Boolean(block.essential),
      minimumDay: Boolean(block.minimumDay),
      why: block.why || '',
      reason: block.reason || '',
    }));
    appliedCount = override.length;
  } else if (mode === 'fill') {
    const added = fillPlanBlocks(plan, before);
    appliedCount = added.length;
    if (override) {
      override = [...before, ...added.map((block, index) => ({
        ...blockToTask(block, index, 'today-fill', -(seed + index + 1)),
        offset: block.offset, kind: block.kind,
      }))].sort((a, b) => offsetOf(a.startTime, plan.answers.dayStart) - offsetOf(b.startTime, plan.answers.dayStart));
    } else {
      tasks = [...state.tasks, ...added.map((block, index) => blockToTask(block, index, 'fill-plan', -(seed + index + 1)))];
    }
  } else {
    tasks = plan.blocks.map((block, index) => blockToTask(block, index, 'new-plan', -(seed + index + 1)));
    override = null;
    appliedCount = tasks.length;
  }

  state.tasks = tasks;
  state.override = override;
  const shown = visibleTasks();
  if (keepTicks) {
    state.day.tasks = shown
      .filter((task) => doneKeys.has(taskKey(task.title, task.startTime)))
      .map((task) => ({
        task_id: task.id, task_title: task.title,
        duration_min: task.durationMin, category: task.category,
      }));
  } else {
    state.day.tasks = [];
  }
  state.day.total = shown.length;
  state.day.completed = state.day.tasks.length;
  state.day.progress = progressOf(state.day.completed, state.day.total);
  state.day.level = levelFor(state.day.progress);
  state.selectedTaskId = shown[0]?.id ?? null;
  state.plans = [withCoachNote(plan), ...state.plans.filter((item) => String(item.id) !== String(plan.id))].slice(0, 10);
  saveCache(state);
  closePlannerOverlay();
  render();
  const rows = [...el.main.querySelectorAll('.timeline-row')].slice(0, appliedCount);
  if (reducedMotion()) {
    sound.play('add', { volume: 0.24, force: true });
  } else {
    rows.forEach((row, index) => {
      setTimeout(() => {
        row.classList.add('is-added');
        sound.play('add', { volume: 0.2 + Math.min(0.12, index * 0.008), rate: 1 + index * 0.012, force: true });
      }, index * 60);
    });
  }
  requestAnimationFrame(() => el.main.querySelector('.timeline-row')?.focus({ preventScroll: true }));
  return appliedCount;
}

async function applyPlan(plan, keepTicks) {
  if (!plan) return;
  const mode = planner.mode;
  const body = { date: state.today, mode, keepTicks };
  rememberUndo(plan, mode, keepTicks);
  const appliedCount = optimisticApply(plan, mode, keepTicks);
  const sleepAt = plan.blocks.find((block) => block.kind === 'sleep')?.startTime || plan.answers.dayEnd || '22:00';
  planner.lastApply = { planId: plan.id, date: state.today, mode, at: Date.now() };
  const msg = `Plan applied. ${appliedCount} blocks, sleep at ${sleepAt}.`;

  if (Number(plan.id) > 0 && state.online && api.isOnline()) {
    try {
      const result = await api.post(`/plans/${plan.id}/apply`, body);
      if (Array.isArray(result.tasks) && !result.override) state.tasks = result.tasks;
      state.override = result.override || null;
      const shown = visibleTasks();
      state.day.total = shown.length;
      state.selectedTaskId = shown[0]?.id ?? null;
      announceBadges(result.badges || []);
      await refreshToday();
      saveCache(state);
      render();
    } catch (error) {
      if (retryable(error)) {
        queueWrite(state, 'planApply', { planId: plan.id, date: state.today, mode, body });
        toast('Saved here. It will sync when the server is back.');
      }
    }
  } else if (Number(plan.id) > 0) {
    queueWrite(state, 'planApply', { planId: plan.id, date: state.today, mode, body });
    toast('Saved here. It will sync when the server is back.');
  }

  toast(msg, '', { duration: 30000, actions: [{ label: 'Undo (30s)', onClick: undoPlan }] });
  requestAnimationFrame(() => el.main.querySelector('.timeline-row')?.focus({ preventScroll: true }));
}

async function undoPlan() {
  let snapshot = null;
  try { snapshot = JSON.parse(localStorage.getItem(PLANNER_UNDO_KEY) || 'null'); } catch { snapshot = null; }
  if (!snapshot || Date.now() - snapshot.savedAt > 30000) {
    toast('That undo window has passed.', 'error');
    return;
  }
  const planId = planner.lastApply?.planId || snapshot.planId;
  state.queue = state.queue.filter((op) => op.type !== 'planApply' && op.type !== 'planUndo');
  if (state.online && api.isOnline() && Number(planId) > 0) {
    try {
      const result = await api.post(`/plans/${planId}/undo`, { date: snapshot.date });
      if (Array.isArray(result.tasks) && !result.override) state.tasks = result.tasks;
      state.override = result.override || null;
      announceBadges(result.badges || []);
      await refreshToday();
    } catch {
      restoreUndoSnapshot(snapshot);
    }
  } else {
    restoreUndoSnapshot(snapshot);
  }
  try { localStorage.removeItem(PLANNER_UNDO_KEY); } catch { /* storage is optional */ }
  saveCache(state);
  render();
  toast('Plan undone.');
  requestAnimationFrame(() => el.main.querySelector('.timeline-row')?.focus({ preventScroll: true }));
}

function restoreUndoSnapshot(snapshot) {
  state.tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : state.tasks;
  state.override = Array.isArray(snapshot.override) ? snapshot.override : null;
  const shown = visibleTasks();
  state.day.tasks = Array.isArray(snapshot.completions) ? snapshot.completions : [];
  state.day.total = shown.length;
  state.day.completed = state.day.tasks.length;
  state.day.progress = progressOf(state.day.completed, state.day.total);
  state.day.level = levelFor(state.day.progress);
  state.selectedTaskId = shown[0]?.id ?? null;
}

function ensureLibraryOverlay() {
  if (libraryOverlay) return libraryOverlay;
  libraryOverlay = document.createElement('div');
  libraryOverlay.className = 'library-overlay';
  libraryOverlay.id = 'library-overlay';
  libraryOverlay.hidden = true;
  libraryOverlay.setAttribute('role', 'dialog');
  libraryOverlay.setAttribute('aria-modal', 'true');
  libraryOverlay.setAttribute('aria-label', 'Task library');
  document.body.append(libraryOverlay);
  libraryOverlay.addEventListener('click', handleLibraryClick);
  libraryOverlay.addEventListener('input', (event) => {
    if (event.target.id === 'library-search') {
      library.query = event.target.value;
      const count = libraryOverlay.querySelector('[data-role="library-count"]');
      if (count) count.textContent = `${libraryFiltered().length} of ${TASK_LIBRARY.length} blocks`;
      const grid = libraryOverlay.querySelector('[data-role="library-grid"]');
      if (grid) grid.innerHTML = libraryCards(libraryFiltered());
      return;
    }
    const time = event.target.closest('[data-lib-time]');
    if (time?.tagName === 'INPUT') {
      library.times[time.dataset.libTime] = time.value;
    }
  });
  libraryOverlay.addEventListener('change', handleLibraryChange);
  return libraryOverlay;
}

function libraryFiltered() {
  const needle = library.query.trim().toLowerCase();
  const order = { early: 0, morning: 1, midday: 2, afternoon: 3, evening: 4, any: 5 };
  return TASK_LIBRARY
    .filter((task) => (library.category === 'All' || task.category === library.category)
      && (library.energy === 'all' || task.energy === library.energy)
      && (!needle || `${task.name} ${task.category} ${task.why} ${task.window}`.toLowerCase().includes(needle)))
    .sort((a, b) => library.sort === 'duration'
      ? b.minutes - a.minutes || a.id - b.id
      : (order[a.window] ?? 6) - (order[b.window] ?? 6) || a.id - b.id);
}

function libraryCards(rows) {
  return rows.map((task) => {
    const time = library.times[task.id] || library.time;
    return `
      <article class="library-item">
        <div class="library-item-head">${taskIcon(task.art)}<h3>${escapeHtml(task.name)}</h3></div>
        <p>${escapeHtml(task.why)}</p>
        <div class="library-item-meta"><span>${escapeHtml(task.category)}</span><span>${task.minutes} min</span><span>${escapeHtml(task.energy)} energy</span></div>
        <div class="library-item-actions">
          ${dropdownMarkup({ id: `lib-time-${task.id}`, value: time, options: timeOptions(), label: `Start time for ${task.name}`, data: { libTime: task.id, time: '' }, placeholder: 'Add at' })}
          <button class="pill pill--accent pill--small" type="button" data-lib-action="add" data-lib-id="${task.id}">Add</button>
        </div>
      </article>`;
  }).join('') || '<p class="library-count">No blocks match that search.</p>';
}

function renderLibrary() {
  const overlay = ensureLibraryOverlay();
  const categories = ['All', ...new Set(TASK_LIBRARY.map((task) => task.category))];
  overlay.innerHTML = `
    <div class="library-card">
      <div class="library-head">
        <div><p class="eyebrow planner-eyebrow">Fifty fixed blocks</p><h2>Pick from library</h2><p>Choose a block and a start time.</p></div>
        <button class="link-button" type="button" data-lib-action="close" aria-label="Close library">${icon('x', 22)}</button>
      </div>
      <div class="library-body">
        <div class="library-tools">
          <label class="library-search">${icon('search', 18)}<span class="visually-hidden">Search the library</span><input id="library-search" type="search" autocomplete="off" placeholder="Search blocks" value="${escapeHtml(library.query)}"></label>
          <div class="chip-row">${categories.map((category) => `<button class="chip" type="button" data-lib-action="category" data-lib-value="${escapeHtml(category)}" aria-pressed="${library.category === category}">${escapeHtml(category)}</button>`).join('')}</div>
          <div class="library-filters">
            ${dropdownMarkup({ id: 'lib-energy', value: library.energy, options: [{ value: 'all', label: 'Any energy' }, { value: 'low', label: 'Low energy' }, { value: 'med', label: 'Medium energy' }, { value: 'high', label: 'High energy' }], label: 'Energy filter' })}
            ${dropdownMarkup({ id: 'lib-sort', value: library.sort, options: [{ value: 'time', label: 'Sort by time of day' }, { value: 'duration', label: 'Sort by duration' }], label: 'Sort library' })}
            <button class="pill" type="button" data-lib-action="own">Add my own block</button>
          </div>
        </div>
        ${library.pending ? `
          <div class="danger-zone">
            <p class="overlap-copy">That overlaps ${escapeHtml(library.pending.overlapTitle)}. Move it or swap?</p>
            <div class="control-row">
              <button class="pill pill--accent" type="button" data-lib-action="move">Move</button>
              <button class="pill" type="button" data-lib-action="swap">Swap</button>
              <button class="pill" type="button" data-lib-action="cancel-overlap">Cancel</button>
            </div>
          </div>` : ''}
        <p class="library-count" data-role="library-count">${libraryFiltered().length} of ${TASK_LIBRARY.length} blocks</p>
        <div class="library-grid" data-role="library-grid">${libraryCards(libraryFiltered())}</div>
      </div>
    </div>`;
}

function openLibrary() {
  library.query = '';
  library.category = 'All';
  library.energy = 'all';
  library.sort = 'time';
  library.pending = null;
  library.times = {};
  renderLibrary();
  libraryOverlay.hidden = false;
  syncGenerateFab();
  sound.play('modal-open');
  requestAnimationFrame(() => libraryOverlay.querySelector('#library-search')?.focus());
}

function closeLibrary() {
  if (!libraryOverlay || libraryOverlay.hidden) return;
  libraryOverlay.hidden = true;
  libraryOverlay.innerHTML = '';
  sound.play('modal-close');
  syncGenerateFab();
}

function overlapsAt(task, time) {
  const start = toMinutes(time);
  const end = start + Math.max(1, Number(task.minutes) || 0);
  return visibleTasks().find((existing) => {
    const otherStart = toMinutes(existing.startTime);
    const otherEnd = otherStart + Math.max(1, Number(existing.durationMin) || 0);
    return start < otherEnd && end > otherStart;
  }) || null;
}

function nextFreeTime(task, time) {
  let cursor = toMinutes(time);
  for (let step = 0; step < 96; step += 1) {
    const value = `${String(Math.floor(cursor / 60) % 24).padStart(2, '0')}:${String(cursor % 60).padStart(2, '0')}`;
    if (!overlapsAt(task, value)) return value;
    cursor += 15;
  }
  return time;
}

async function saveOverride(blocks) {
  state.override = blocks;
  state.day.total = blocks.length;
  state.day.completed = state.day.tasks.length;
  state.day.progress = progressOf(state.day.completed, state.day.total);
  state.day.level = levelFor(state.day.progress);
  saveCache(state);
  if (state.online && api.isOnline()) {
    try { await api.put(`/days/${state.today}/override`, { blocks }); }
    catch { queueWrite(state, 'dayFit', { date: state.today, blocks }); toast('Saved here. It will sync when the server is back.'); }
  } else {
    queueWrite(state, 'dayFit', { date: state.today, blocks });
    toast('Saved here. It will sync when the server is back.');
  }
}

async function removeVisibleTask(id) {
  if (state.override) {
    await saveOverride(state.override.filter((task) => String(task.id) !== String(id)));
    return;
  }
  if (String(id).startsWith('task-') || Number(id) < 0) {
    state.tasks = state.tasks.filter((task) => String(task.id) !== String(id));
    saveCache(state);
    return;
  }
  await doWrite({
    type: 'taskDelete', payload: { id },
    optimistic: () => { state.tasks = state.tasks.filter((task) => String(task.id) !== String(id)); },
    call: () => api.del(`/tasks/${id}`),
  });
}

async function addLibraryTask(task, time, replaceId = null) {
  const body = {
    title: task.name, startTime: time, durationMin: task.minutes,
    category: task.category, art: task.art, description: task.why, details: [task.why],
  };
  sound.play('add');
  if (replaceId !== null) await removeVisibleTask(replaceId);
  let newId = null;
  if (state.override) {
    newId = -(Math.floor(Date.now() % 100000000) + 1);
    const blocks = [...state.override, { ...body, id: newId, position: state.override.length + 1 }]
      .sort((a, b) => a.startTime.localeCompare(b.startTime))
      .map((block, index) => ({ ...block, position: index + 1 }));
    await saveOverride(blocks);
  } else {
    newId = uid('task');
    const payload = { ...body, clientId: newId, tempId: newId, date: state.today };
    await doWrite({
      type: 'taskCreate', payload,
      optimistic: () => { state.tasks.push({ ...body, id: newId, clientId: newId, position: state.tasks.length + 1, archived: false }); },
      call: () => api.post('/tasks', payload),
      refresh: true,
    });
  }
  library.pending = null;
  closeLibrary();
  editingTaskId = newId;
  addingTask = false;
  state.selectedTaskId = newId;
  if (currentRoute().path !== '/timetable') location.hash = '#/timetable';
  render();
  toast(`${task.name} added. Change anything you like.`);
}

async function libraryAdd(taskId, time) {
  const task = TASK_LIBRARY.find((item) => item.id === Number(taskId));
  if (!task) return;
  const overlap = overlapsAt(task, time);
  if (overlap) {
    library.pending = { taskId: task.id, time, overlapId: overlap.id, overlapTitle: overlap.title };
    renderLibrary();
    return;
  }
  await addLibraryTask(task, time);
}

async function handleLibraryClick(event) {
  const trigger = event.target.closest('[data-lib-action]');
  if (!trigger) return;
  const action = trigger.dataset.libAction;
  if (action === 'close') { closeLibrary(); return; }
  if (action === 'category') { library.category = trigger.dataset.libValue; renderLibrary(); return; }
  if (action === 'own') {
    closeLibrary();
    addingTask = true;
    editingTaskId = null;
    if (currentRoute().path !== '/timetable') location.hash = '#/timetable';
    render();
    return;
  }
  if (action === 'add') {
    const id = `lib-time-${trigger.dataset.libId}`;
    const time = library.times[trigger.dataset.libId] || ensureLibraryOverlay().querySelector(`#${id}`)?.value || library.time;
    await libraryAdd(trigger.dataset.libId, time);
    return;
  }
  if (action === 'cancel-overlap') { library.pending = null; renderLibrary(); return; }
  if (!library.pending) return;
  const task = TASK_LIBRARY.find((item) => item.id === library.pending.taskId);
  if (!task) return;
  if (action === 'move') {
    const time = nextFreeTime(task, library.pending.time);
    await addLibraryTask(task, time);
  } else if (action === 'swap') {
    await addLibraryTask(task, library.pending.time, library.pending.overlapId);
  }
}

function handleLibraryChange(event) {
  if (!event.target.matches('dropdown-menu')) return;
  if (event.target.id === 'lib-energy') {
    library.energy = event.target.value;
    setTimeout(renderLibrary, 0);
  } else if (event.target.id === 'lib-sort') {
    library.sort = event.target.value;
    setTimeout(renderLibrary, 0);
  } else if (event.target.id.startsWith('lib-time-')) {
    library.times[event.target.id.replace('lib-time-', '')] = event.target.value;
  }
}

async function handlePlannerClick(event) {
  const trigger = event.target.closest('[data-plan-action]');
  if (!trigger) return;
  const action = trigger.dataset.planAction;
  const value = trigger.dataset.planValue;
  if (action === 'close') { closePlannerOverlay(); return; }
  if (action === 'choice') {
    planner.draft[trigger.dataset.planKey] = trigger.dataset.planKey === 'focusHours' ? Number(value) : value;
    planner.error = '';
    renderWizard();
    return;
  }
  if (action === 'goal') {
    const goals = [...planner.draft.goals];
    const index = goals.indexOf(value);
    if (index >= 0) goals.splice(index, 1);
    else {
      goals.push(value);
      if (goals.length > 2) goals.shift();
    }
    planner.draft.goals = goals;
    renderWizard();
    return;
  }
  if (action === 'wizard-back') {
    if (planner.step === 0) closePlannerOverlay();
    else { planner.step -= 1; planner.error = ''; renderWizard(); }
    return;
  }
  if (action === 'wizard-next') {
    if (planner.step < 4) { planner.step += 1; planner.error = ''; renderWizard(); }
    else await finishWizard();
    return;
  }
  if (action === 'conflict-keep') {
    planner.conflict = { ...(planner.conflict || {}), resolved: true };
    renderWizard();
    return;
  }
  if (action === 'conflict-fit') {
    await fitDay(planner.draft.dayStart, planner.draft.dayEnd);
    planner.conflict = { ...(planner.conflict || {}), resolved: true };
    renderWizard();
    return;
  }
  if (action === 'generate-again' || action === 'today-only') {
    const mode = action === 'today-only' ? 'today' : 'full';
    planner.mode = mode;
    await generatePlan(state.plannerAnswers, mode);
    return;
  }
  if (action === 'change-answers') { startWizard(); return; }
  if (action === 'pick-library') { closePlannerOverlay(); openLibrary(); return; }
  if (action === 'set-mode') {
    planner.mode = value;
    planner.warning = value === 'full' ? 'This replaces your current plan. You can undo it for 30 seconds.' : '';
    renderResult();
    return;
  }
  if (action === 'shuffle') {
    const plan = currentPlan();
    if (plan) await generatePlan(plan.answers, planner.mode);
    return;
  }
  if (action === 'swap-toggle') {
    const plan = currentPlan();
    planner.swapIndex = planner.swapIndex < 0 && plan?.blocks?.length ? 0 : -1;
    renderResult();
    return;
  }
  if (action === 'swap-next') {
    const plan = currentPlan();
    if (plan?.blocks?.length) planner.swapIndex = (planner.swapIndex + 1) % plan.blocks.length;
    renderResult();
    return;
  }
  if (action === 'swap-task') {
    const plan = currentPlan();
    const block = plan?.blocks?.[planner.swapIndex];
    const replacement = TASK_LIBRARY.find((task) => task.id === Number(value));
    if (block && replacement) {
      const offset = Number(block.offset) || offsetOf(block.startTime, plan.answers.dayStart);
      const startMin = plannerToMinutes(plan.answers.dayStart);
      plan.blocks[planner.swapIndex] = {
        ...block,
        taskId: replacement.id,
        title: replacement.name,
        category: replacement.category,
        art: replacement.art,
        why: replacement.why,
        durationMin: replacement.minutes,
        startTime: clockFromOffset(offset, startMin),
        endTime: clockFromOffset(offset + replacement.minutes, startMin),
        reason: `I swapped this for ${replacement.name.toLowerCase()}. ${replacement.why}`,
      };
      plan.reasons = [...(plan.reasons || []), `I swapped ${block.title.toLowerCase()} for ${replacement.name.toLowerCase()} at ${block.startTime}.`].slice(-8);
      sound.play('add');
    }
    renderResult();
    return;
  }
  if (action === 'result-back') { openGenerateMenu(); return; }
  if (action === 'use-plan') { prepareApply(); return; }
  if (action === 'confirm-keep') { await applyPlan(currentPlan(), true); return; }
  if (action === 'confirm-fresh') { await applyPlan(currentPlan(), false); return; }
  if (action === 'confirm-back') { renderResult(); return; }
  if (action === 'history-prev' || action === 'history-next') {
    const step = action === 'history-prev' ? 1 : -1;
    const next = planner.historyIndex + step;
    if (next >= 0 && next < planner.history.length) {
      planner.historyIndex = next;
      planner.plan = planner.history[next];
      planner.swapIndex = -1;
      renderResult();
    }
  }
}

function handlePlannerChange(event) {
  if (!event.target.matches('dropdown-menu')) return;
  if (event.target.id.startsWith('lib-')) return;
  if (event.target.id.startsWith('plan-day-')) return;
}

function initPlannerUi() {
  generateFab = document.createElement('button');
  generateFab.className = 'generate-fab';
  generateFab.type = 'button';
  generateFab.dataset.action = 'generate-tasks';
  generateFab.innerHTML = `${icon('wand', 20)} Generate tasks`;
  generateFab.addEventListener('click', handleClick);
  document.body.append(generateFab);
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (document.querySelector('.dropdown-panel:not([hidden])')) return;
    if (libraryOverlay && !libraryOverlay.hidden) closeLibrary();
    else if (plannerOverlay && !plannerOverlay.hidden) closePlannerOverlay();
  });
}

function render() {
  const { path, params } = currentRoute();
  const previousPath = lastRenderedPath;
  const routeChanged = previousPath !== path;
  const slideDirection = calendarSlideDir;
  calendarSlideDir = '';
  lastRenderedPath = path;
  applyTheme(state);
  renderNav();
  renderTopbar();
  syncSoundUi();
  syncGenerateFab();
  if (routeChanged && previousPath) {
    sound.play('nav');
    closeSoundMixer();
  }

  switch (path) {
    case '/timetable': renderTimetable(params); break;
    case '/calendar': renderCalendar(el.main, state, {
      slideDirection,
      onMonthChange: async (month) => {
        sound.play('nav');
        calendarSlideDir = month > state.calendarMonth ? 'right' : 'left';
        state.calendarMonth = month;
        if (state.online && api.isOnline()) {
          try { await fetchMonth(state, month); } catch (error) { friendly(error); }
        }
        render();
      },
      onSelectDate: async (date) => {
        sound.play('click');
        state.calendarSelected = date;
        if (state.online && api.isOnline()) {
          try { state.selectedDay = await api.get(`/days/${date}`); } catch (error) { friendly(error); }
        } else {
          state.selectedDay = { date, tasks: [] };
        }
        render();
      },
    }); break;
    case '/focus': renderFocus(el.main, state, {
      onSettings: (data) => saveSettings(data),
      onFinished: (minutes) => saveFocus(minutes),
    }); break;
    case '/train':
      state.flashTrainId = flashTrainId;
      flashTrainId = null;
      renderTrain(el.main, state, {
        onTrain: (kind, payload, passed) => saveTrain(kind, payload, passed),
        onMessage: (message) => toast(message),
      });
      break;
    case '/stats': renderStats(); break;
    case '/notes': renderNotes(); break;
    case '/settings': renderSettings(); break;
    default: renderHome();
  }
  if (routeChanged) playViewEnter(el.main);
  animateProgress(el.main);
  animateScaleProgress(el.main);
  animateNumbers(el.main);
}

async function saveSettings(data) {
  sound.play('save');
  await doWrite({
    type: 'settings',
    payload: data,
    optimistic: () => { state.settings = { ...state.settings, ...data }; },
    call: () => api.patch('/settings', data),
  });
}

async function saveFocus(minutes) {
  const payload = { date: state.today, minutes, clientId: uid('focus') };
  state.stats = { ...(state.stats || {}), learningSessions: (state.stats?.learningSessions || 0) + 1 };
  await doWrite({
    type: 'focus',
    payload,
    optimistic: () => {
      state.focusSessions = [...(state.focusSessions || []), {
        ...payload, completedAt: new Date().toISOString(),
      }];
    },
    call: () => api.post('/focus-sessions', payload),
    refresh: true,
  });
  toast('Twenty-five minutes done. Stand up.');
}

async function saveTrain(kind, payload, passed) {
  const body = { date: state.today, kind, payload, passed };
  flashTrainId = kind;
  await doWrite({
    type: 'train',
    payload: body,
    optimistic: () => { state.train[kind] = { date: state.today, kind, payload, passed }; },
    call: () => api.put(`/train/${state.today}/${kind}`, { payload, passed }),
  });
}

async function toggleTask(id) {
  const done = !isDone(id);
  flashTickId = id;
  const completedAfter = done ? (state.day.completed || 0) + 1 : Math.max(0, (state.day.completed || 0) - 1);
  const finishedDay = done && state.day.total > 0 && progressOf(completedAfter, state.day.total) >= 100;
  if (done) {
    const tickNode = [...document.querySelectorAll('.timeline-row[data-task-id]')]
      .find((node) => String(node.dataset.taskId) === String(id))?.querySelector('.tick');
    const tickRect = tickNode?.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent('brainupgrade:bubbles', {
      detail: {
        type: 'task',
        x: tickRect ? tickRect.left + tickRect.width / 2 : window.innerWidth / 2,
        y: tickRect ? tickRect.top + tickRect.height / 2 : window.innerHeight / 2,
      },
    }));
  }
  if (finishedDay) window.dispatchEvent(new CustomEvent('brainupgrade:bubbles', { detail: { type: 'perfect' } }));
  if (state.settings.taskSound) sound.play(finishedDay ? 'perfect-day' : done ? 'tick' : 'untick');
  if (finishedDay) {
    celebrateProgress = true;
    burstConfetti();
    toast('Perfect day. Every block ticked.', 'badge');
  }
  const task = visibleTasks().find((item) => String(item.id) === String(id));
  await doWrite({
    type: done ? 'tick' : 'untick',
    payload: { date: state.today, taskId: id },
    optimistic: () => {
      state.day.tasks = done
        ? [...state.day.tasks.filter((row) => String(row.task_id) !== String(id)), {
          task_id: id, task_title: task?.title || 'Block', duration_min: task?.durationMin || 0, category: task?.category || '',
        }]
        : state.day.tasks.filter((row) => String(row.task_id) !== String(id));
      state.day.completed = state.day.tasks.length;
      state.day.progress = progressOf(state.day.completed, state.day.total);
      state.day.level = levelFor(state.day.progress);
    },
    call: () => (done ? api.put(`/days/${state.today}/completions/${id}`) : api.del(`/days/${state.today}/completions/${id}`)),
    refresh: true,
  });
}

function readTaskForm(form) {
  const data = new FormData(form);
  return {
    title: String(data.get('title') || '').trim(),
    startTime: String(data.get('startTime') || ''),
    durationMin: Number(data.get('durationMin')),
    category: String(data.get('category') || 'Study').trim(),
    art: String(data.get('art') || 'personal-rest'),
    description: String(data.get('description') || '').trim(),
    details: String(data.get('details') || '').split('\n').map((line) => line.trim()).filter(Boolean),
  };
}

async function handleSubmit(event) {
  const form = event.target;
  if (!form.id || form.id === 'timer-settings') return;
  if (!['name-form', 'edit-form', 'add-form', 'goal-form', 'note-form', 'settings-form', 'delete-form'].includes(form.id)) return;
  event.preventDefault();

  if (form.id === 'edit-form') {
    const id = editingTaskId;
    const body = readTaskForm(form);
    sound.play('save');
    if (state.override) {
      await saveOverride(state.override.map((task) => String(task.id) === String(id) ? { ...task, ...body } : task));
    } else {
      await doWrite({
        type: 'taskUpdate', payload: { id, ...body },
        optimistic: () => { state.tasks = state.tasks.map((task) => String(task.id) === String(id) ? { ...task, ...body } : task); },
        call: () => api.patch(`/tasks/${id}`, body),
      });
    }
    editingTaskId = null;
    render();
    return;
  }

  if (form.id === 'add-form') {
    const body = readTaskForm(form);
    sound.play('add');
    const tempId = uid('task');
    if (state.override) {
      await saveOverride([...state.override, { ...body, id: tempId, position: state.override.length + 1 }]
        .sort((a, b) => a.startTime.localeCompare(b.startTime))
        .map((task, index) => ({ ...task, position: index + 1 })));
      state.selectedTaskId = tempId;
    } else {
      const payload = { ...body, clientId: tempId, tempId, date: state.today };
      await doWrite({
        type: 'taskCreate', payload,
        optimistic: () => { state.tasks.push({ id: tempId, clientId: tempId, ...body, position: state.tasks.length + 1, archived: false }); },
        call: () => api.post('/tasks', payload),
        refresh: true,
      });
    }
    addingTask = false;
    render();
    return;
  }

  if (form.id === 'goal-form') {
    const text = form.querySelector('#goal-text').value.trim();
    if (!text) { toast('Write a goal first.', 'error'); return; }
    sound.play('add');
    const clientId = uid('goal');
    const payload = { date: state.today, text, clientId };
    await doWrite({
      type: 'goalCreate', payload,
      optimistic: () => { state.goals.push({ id: clientId, clientId, date: state.today, text, done: false }); },
      call: () => api.post('/goals', payload),
    });
    return;
  }

  if (form.id === 'note-form') {
    const text = form.querySelector('#note-text').value.trim();
    if (!text) { toast('Write something first.', 'error'); return; }
    sound.play('add');
    const clientId = uid('note');
    const payload = { text, clientId };
    await doWrite({
      type: 'noteCreate', payload,
      optimistic: () => { state.notes.unshift({ id: clientId, clientId, text, createdAt: new Date().toISOString() }); },
      call: () => api.post('/notes', payload),
    });
    return;
  }

  if (form.id === 'settings-form') {
    const data = {
      name: form.querySelector('#setting-name').value.trim() || null,
      theme: form.querySelector('#setting-theme').value,
      taskSound: form.querySelector('[name="taskSound"]').checked,
      timerSound: form.querySelector('[name="timerSound"]').checked,
      timezone: form.querySelector('#setting-timezone').value.trim() || 'local',
    };
    sound.setEnabled(form.querySelector('[name="soundEnabled"]').checked, { silent: true });
    sound.setVolume(form.querySelector('#sound-volume').value);
    sound.setSfxEnabled(form.querySelector('[name="sfxEnabled"]').checked);
    sound.setAmbientEnabled(form.querySelector('[name="ambientEnabled"]').checked);
    sound.setTheme(form.querySelector('#sound-theme').value);
    setAmbientMotion(form.querySelector('[name="ambientMotion"]').checked);
    setCalmFocus(form.querySelector('[name="calmFocus"]').checked);
    await saveSettings(data);
    toast('Settings saved.');
    return;
  }

  if (form.id === 'delete-form') {
    const word = form.querySelector('#delete-word').value.trim();
    if (word !== 'DELETE') { toast('Type DELETE exactly.'); return; }
    try {
      if (state.online && api.isOnline()) await api.del('/account');
      try { localStorage.removeItem('brain-upgrade:v1'); } catch { /* storage blocked */ }
      Object.assign(state, createState());
      state.settings.name = null;
      await syncFromServer(state).catch(() => {});
      showNameGate();
      render();
      toast('Everything is cleared.');
    } catch (error) { friendly(error); }
  }
}

async function handleClick(event) {
  const result = event.target.closest('[data-search-kind]');
  if (result) {
    const target = result.dataset.searchKind === 'task' ? '#/timetable' : '#/notes';
    location.hash = target;
    if (result.dataset.searchKind === 'task') state.selectedTaskId = result.dataset.searchId;
    return;
  }

  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;
  const id = trigger.dataset.taskId || trigger.dataset.id;

  switch (action) {
    case 'sound-toggle': {
      if (longPressOpened) { longPressOpened = false; break; }
      const fromNav = trigger.classList.contains('nav-sound');
      sound.toggle();
      syncSoundUi();
      (fromNav ? el.sidebar : el.topbar).querySelector('[data-action="sound-toggle"]')?.focus();
      break;
    }
    case 'generate-tasks':
      if (plannerSeen) openGenerateMenu();
      else startWizard();
      break;
    case 'open-plan': location.hash = '#/timetable'; break;
    case 'start-next':
      if (id) state.selectedTaskId = id;
      location.hash = '#/timetable';
      break;
    case 'tick': toggleTask(id); break;
    case 'task-select':
      state.selectedTaskId = id;
      editingTaskId = null;
      deleteAskId = null;
      render();
      break;
    case 'task-edit': editingTaskId = id; deleteAskId = null; render(); break;
    case 'task-delete': deleteAskId = id; render(); break;
    case 'task-delete-cancel': deleteAskId = null; render(); break;
    case 'task-delete-confirm': {
      const payload = { id };
      sound.play('delete');
      removingTaskId = id;
      render();
      setTimeout(async () => {
        await removeVisibleTask(id);
        removingTaskId = null;
        deleteAskId = null;
        state.selectedTaskId = visibleTasks()[0]?.id || null;
        render();
      }, 220);
      break;
    }
    case 'task-add': openLibrary(); break;
    case 'cancel-form': addingTask = false; editingTaskId = null; render(); break;
    case 'task-reset': {
      if (!resetAsk) { resetAsk = true; render(); break; }
      sound.play('delete');
      const payload = { date: state.today };
      await doWrite({
        type: 'taskReset', payload,
        optimistic: () => { state.tasks = []; state.override = null; },
        call: () => api.post('/tasks/reset-default', payload),
        refresh: true,
      });
      resetAsk = false;
      if (state.online && api.isOnline()) {
        try { state.tasks = await api.get('/tasks'); } catch { /* keep queued copy */ }
      }
      render();
      break;
    }
    case 'reset-cancel': resetAsk = false; render(); break;
    case 'goal-toggle': {
      const goal = state.goals.find((item) => String(item.id) === String(id));
      if (!goal) break;
      const done = !goal.done;
      sound.play(done ? 'tick' : 'untick');
      await doWrite({
        type: 'goalUpdate', payload: { id, done },
        optimistic: () => { goal.done = done; },
        call: () => api.patch(`/goals/${id}`, { done }),
      });
      break;
    }
    case 'goal-delete': {
      sound.play('delete');
      await doWrite({
        type: 'goalDelete', payload: { id },
        optimistic: () => { state.goals = state.goals.filter((goal) => String(goal.id) !== String(id)); },
        call: () => api.del(`/goals/${id}`),
      });
      break;
    }
    case 'note-delete': {
      sound.play('delete');
      await doWrite({
        type: 'noteDelete', payload: { id },
        optimistic: () => { state.notes = state.notes.filter((note) => String(note.id) !== String(id)); },
        call: () => api.del(`/notes/${id}`),
      });
      break;
    }
    case 'resync': {
      try {
        const badges = await syncFromServer(state);
        announceBadges(badges);
        toast('Back in sync.');
        render();
      } catch (error) { friendly(error); }
      break;
    }
    case 'export': exportBackup(); break;
    case 'open-mixer': openSoundMixer(trigger); break;
    case 'suggest-scene': {
      const id = trigger.dataset.suggestScene;
      if (id === 'crickets') sound.setSleepMinutes(30);
      sound.addScene(id, 0.6);
      toast(`${sceneLabel(id)} playing.`);
      break;
    }
    default: break;
  }
}

function openSoundPopover(button) {
  longPressOpened = true;
  openSoundMixer(button);
}

function initSoundPopover() {
  const clear = () => {
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = null;
  };
  el.sidebar.addEventListener('pointerdown', (event) => {
    const button = event.target.closest('.nav-sound');
    if (!button) return;
    longPressOpened = false;
    clear();
    longPressTimer = setTimeout(() => openSoundPopover(button), 450);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((name) => el.sidebar.addEventListener(name, clear));
  el.sidebar.addEventListener('contextmenu', (event) => {
    const button = event.target.closest('.nav-sound');
    if (!button) return;
    event.preventDefault();
    openSoundPopover(button);
  });
  el.sidebar.addEventListener('keydown', (event) => {
    const button = event.target.closest('.nav-sound');
    if (!button || event.key !== 'ArrowDown') return;
    event.preventDefault();
    openSoundPopover(button);
  });
}

async function boot() {
  loadCache(state);
  applyTheme(state);
  initAmbient();
  initBubbles();
  initBackgroundMusic();
  initInteractionFeedback();
  initSoundMixer();
  initSoundPopover();
  initPlannerUi();
  window.addEventListener('brainupgrade:sound', syncSoundUi);
  window.addEventListener('brainupgrade:music', syncMusicUi);

  let dataReady;
  if (state.online) {
    dataReady = syncFromServer(state).catch((error) => { friendly(error); });
  } else {
    toast('Server is away. Today still works from this browser.');
    dataReady = Promise.resolve();
  }
  startLoading(dataReady);

  await dataReady;
  if (state.storageError) toast(STORAGE_WARNING);
  if (!state.settings.name) showNameGate();

  render();

  setInterval(updateClock, 1000);
  window.addEventListener('hashchange', () => {
    editingTaskId = null;
    addingTask = false;
    deleteAskId = null;
    closePlannerOverlay();
    closeLibrary();
    render();
  });
  el.main.addEventListener('click', handleClick);
  el.topbar.addEventListener('click', handleClick);
  el.sidebar.addEventListener('click', handleClick);
  el.bottom.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  el.main.addEventListener('keydown', (event) => {
    const row = event.target.closest('[data-action="task-select"]');
    if (row && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      state.selectedTaskId = row.dataset.taskId;
      render();
    }
  });

  window.addEventListener('online', async () => {
    state.online = true;
    try {
      const badges = await syncFromServer(state);
      announceBadges(badges);
      toast('Back in sync.');
    } catch (error) { friendly(error); }
    render();
  });
  window.addEventListener('offline', () => {
    state.online = false;
    toast('Server is away. Today still works from this browser.');
  });

  await finishLoading();
}

boot();
