import { icon } from './icons.js';
import { flashClass, flipDigit } from './motion.js';
import * as sound from './sound-manager.js';

let ticker = null;
let rootEl = null;
let currentState = null;
let actionsRef = null;
let lengthsOpen = false;
let lastWholeSecond = null;

const PHASES = [
  { key: 'focus', label: 'Focus' },
  { key: 'short', label: 'Short break' },
  { key: 'long', label: 'Long break' },
];
const phaseName = (phase) => PHASES.find((item) => item.key === phase)?.label || 'Focus';

function minutesFor(state, phase = state.timer.phase) {
  const settings = state.settings;
  if (phase === 'short') return settings.shortMin;
  if (phase === 'long') return settings.longMin;
  return settings.focusMin;
}

function wrap() {
  return rootEl?.querySelector('.timer-wrap') || null;
}

function emitFocus() {
  if (!currentState) return;
  window.dispatchEvent(new CustomEvent('brainupgrade:focus', {
    detail: {
      running: Boolean(currentState.timer?.running),
      phase: currentState.timer?.phase || 'focus',
      calm: document.documentElement.dataset.calmFocus === '1',
    },
  }));
}

function draw() {
  if (!rootEl || !currentState) return;
  const timer = currentState.timer;
  const total = minutesFor(currentState) * 60;
  const left = Math.max(0, Math.ceil(timer.remaining));
  const mm = String(Math.floor(left / 60)).padStart(2, '0');
  const ss = String(left % 60).padStart(2, '0');

  const digits = rootEl.querySelector('.timer-digits');
  const phase = rootEl.querySelector('.timer-phase');
  const fill = rootEl.querySelector('.timer-ring .fill');
  const startButton = rootEl.querySelector('[data-action="timer-start"]');
  const timerWrap = wrap();
  if (digits) {
    const next = `${mm}:${ss}`;
    if (digits.textContent !== next) {
      digits.textContent = next;
      flipDigit(digits);
    }
  }
  if (phase) phase.textContent = phaseName(timer.phase).toUpperCase();
  if (fill) {
    const circumference = 2 * Math.PI * 158;
    const ratio = total ? Math.min(1, Math.max(0, timer.remaining / total)) : 0;
    fill.style.strokeDasharray = String(circumference);
    fill.style.strokeDashoffset = String(circumference * (1 - ratio));
  }
  if (startButton) {
    const stateName = timer.running ? 'running' : 'idle';
    if (startButton.dataset.state !== stateName) {
      startButton.dataset.state = stateName;
      startButton.innerHTML = `${icon(timer.running ? 'pause' : 'play', 20)} <span>${timer.running ? 'Pause' : 'Start'}</span>`;
    }
  }
  if (timerWrap) {
    timerWrap.dataset.phase = timer.phase;
    timerWrap.classList.toggle('is-running', Boolean(timer.running));
    timerWrap.classList.toggle('is-urgent', Boolean(timer.running) && left <= 10 && left > 0);
  }
  rootEl.querySelectorAll('.timer-tab').forEach((tab) => {
    const active = tab.dataset.phase === timer.phase;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  rootEl.querySelectorAll('.session-dot').forEach((dot, index) => {
    dot.classList.toggle('filled', index < (timer.round % 4 || (timer.round ? 4 : 0)));
  });
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
  currentState.timer.running = false;
  delete currentState.timer.endAt;
  emitFocus();
}

function nextPhase(state) {
  if (state.timer.phase === 'focus') {
    state.timer.round += 1;
    state.timer.phase = state.timer.round % 4 === 0 ? 'long' : 'short';
  } else {
    state.timer.phase = 'focus';
  }
  state.timer.remaining = minutesFor(state) * 60;
  lastWholeSecond = null;
}

function ripple() {
  const timerWrap = wrap();
  if (!timerWrap) return;
  const node = document.createElement('span');
  node.className = 'timer-ripple';
  node.setAttribute('aria-hidden', 'true');
  timerWrap.append(node);
  setTimeout(() => node.remove(), 500);
}

function finish() {
  const wasFocus = currentState.timer.phase === 'focus';
  const minutes = minutesFor(currentState);
  const timerWrap = wrap();
  stopTicker();
  window.dispatchEvent(new CustomEvent('brainupgrade:timer-finish', { detail: { phase: currentState.timer.phase } }));
  flashClass(timerWrap, 'is-complete', 460);
  flashClass(rootEl?.querySelector('.round-count'), 'is-popping');
  ripple();
  if (currentState.settings.timerSound) sound.play('timerEnd');
  if (wasFocus) actionsRef?.onFinished(minutes);
  nextPhase(currentState);
  draw();
  const dots = rootEl?.querySelectorAll('.session-dot') || [];
  const filled = currentState.timer.round % 4 || (currentState.timer.round ? 4 : 0);
  flashClass(dots[filled - 1], 'just-filled', 260);
  if (currentState.settings.timerSound && currentState.timer.phase !== 'focus') {
    setTimeout(() => sound.play('break-start'), 320);
  }
}

function tick() {
  const timer = currentState.timer;
  timer.remaining = Math.max(0, (timer.endAt - Date.now()) / 1000);
  draw();
  const whole = Math.ceil(timer.remaining);
  if (whole !== lastWholeSecond && !document.hidden) {
    lastWholeSecond = whole;
    if (currentState.settings.timerSound && whole > 0) sound.play('timer-tick');
  }
  if (timer.remaining <= 0) finish();
}

function start() {
  const timer = currentState.timer;
  if (timer.running) return;
  if (timer.remaining <= 0) timer.remaining = minutesFor(currentState) * 60;
  timer.running = true;
  timer.endAt = Date.now() + timer.remaining * 1000;
  lastWholeSecond = null;
  if (currentState.settings.timerSound) sound.play('timerStart');
  if (ticker) clearInterval(ticker);
  ticker = setInterval(tick, 200);
  draw();
  emitFocus();
}

function pause() {
  if (!currentState.timer.running) return;
  currentState.timer.remaining = Math.max(0, (currentState.timer.endAt - Date.now()) / 1000);
  stopTicker();
  draw();
}

function reset() {
  stopTicker();
  currentState.timer.remaining = minutesFor(currentState) * 60;
  lastWholeSecond = null;
  flashClass(wrap(), 'is-phase-changing');
  draw();
}

function skip() {
  stopTicker();
  nextPhase(currentState);
  flashClass(wrap(), 'is-phase-changing');
  sound.play(currentState.timer.phase === 'focus' ? 'click' : 'break-start');
  draw();
}

function setPhase(phase) {
  if (currentState.timer.phase === phase) return;
  stopTicker();
  currentState.timer.phase = phase;
  currentState.timer.remaining = minutesFor(currentState) * 60;
  lastWholeSecond = null;
  flashClass(wrap(), 'is-phase-changing');
  sound.play(phase === 'focus' ? 'click' : 'break-start');
  draw();
}

function timeOf(timestamp) {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '--:--';
  return date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function renderFocus(root, state, actions) {
  currentState = state;
  actionsRef = actions;
  rootEl = root;

  if (!state.timer || !Number.isFinite(state.timer.remaining)) {
    state.timer = { phase: 'focus', remaining: state.settings.focusMin * 60, running: false, round: 0 };
  }
  const rounds = (state.focusSessions || []).filter((session) => session.date === state.today);

  root.innerHTML = `
    <div class="page-head">
      <p class="eyebrow">Focus</p>
      <h1>One round at a time.</h1>
      <p>${state.settings.focusMin} minutes of work. Then a break that actually is one.</p>
      <button class="link-button" type="button" data-action="open-mixer">${icon('headphones', 16)} Soundscape</button>
    </div>
    <div class="page-grid">
      <section class="panel" aria-label="Pomodoro timer">
        <div class="timer-tabs" role="tablist" aria-label="Timer phase">
          ${PHASES.map((item) => `<button class="timer-tab" type="button" role="tab" data-phase="${item.key}" aria-selected="${item.key === state.timer.phase}">${item.label}</button>`).join('')}
        </div>
        <div class="timer-wrap" data-phase="${state.timer.phase}">
          <svg class="timer-ring" viewBox="0 0 360 360" aria-hidden="true">
            <circle class="track" cx="180" cy="180" r="158"></circle>
            <circle class="fill" cx="180" cy="180" r="158"></circle>
          </svg>
          <div class="timer-center">
            <div class="timer-digits" role="timer" aria-live="off">--:--</div>
            <div class="timer-phase">FOCUS</div>
          </div>
        </div>
        <div class="timer-controls">
          <button class="pill pill--accent" type="button" data-action="timer-start" aria-label="Start or pause timer">${icon('play', 20)} <span>Start</span></button>
          <button class="pill" type="button" data-action="timer-reset">${icon('rotate-ccw', 20)} Reset</button>
          <button class="pill" type="button" data-action="timer-skip">${icon('skip-forward', 20)} Skip</button>
        </div>
        <div class="session-dots" aria-label="Rounds toward a long break">
          ${[0, 1, 2, 3].map(() => '<span class="session-dot"></span>').join('')}
        </div>
        <div class="lengths-toggle">
          <button class="link-button" type="button" data-action="lengths-toggle" aria-expanded="${lengthsOpen}" aria-controls="timer-settings">${lengthsOpen ? 'Hide lengths' : 'Change lengths'}</button>
        </div>
        <form class="timer-settings" id="timer-settings" ${lengthsOpen ? '' : 'hidden'}>
          <div class="field"><label for="focus-min">Focus</label><input id="focus-min" type="number" min="1" max="180" value="${state.settings.focusMin}" required></div>
          <div class="field"><label for="short-min">Short</label><input id="short-min" type="number" min="1" max="60" value="${state.settings.shortMin}" required></div>
          <div class="field"><label for="long-min">Long</label><input id="long-min" type="number" min="1" max="90" value="${state.settings.longMin}" required></div>
          <button class="pill" type="submit">Save lengths</button>
        </form>
      </section>
      <aside class="stack">
        <section class="panel">
          <p class="eyebrow">Rounds today</p>
          <div class="round-count">${rounds.length}</div>
          <div class="round-list">
            ${rounds.length ? rounds.slice(-6).reverse().map((session) => `
              <div class="round-item"><span>${timeOf(session.completedAt)}</span><strong>${session.minutes} min</strong></div>`).join('')
            : `<div class="empty-state"><div class="empty-illustration is-sleeping" aria-hidden="true">${icon('moon', 26)}</div><p class="muted">No finished rounds yet. The first one counts.</p></div>`}
          </div>
          <div class="rhythm">
            <p class="eyebrow">The rhythm</p>
            <p class="rhythm-line">${state.settings.focusMin} focus · ${state.settings.shortMin} short · ${state.settings.longMin} long</p>
            <p class="muted">Four focus rounds come before the long break.</p>
          </div>
        </section>
        <section class="panel panel--dark">
          <p class="eyebrow">When it ends</p>
          <h2 class="section-title">${state.settings.focusMin} minutes done. Stand up.</h2>
          <p>That line is not decoration. Move your legs.</p>
          <ul class="between-list">
            <li>${icon('check', 20)} Stand up</li>
            <li>${icon('check', 20)} Look away from the screen</li>
            <li>${icon('check', 20)} Drink some water</li>
          </ul>
        </section>
      </aside>
    </div>`;

  root.querySelector('[data-action="timer-start"]').addEventListener('click', () => {
    if (state.timer.running) pause(); else start();
  });
  root.querySelector('[data-action="timer-reset"]').addEventListener('click', reset);
  root.querySelector('[data-action="timer-skip"]').addEventListener('click', skip);
  root.querySelectorAll('.timer-tab').forEach((tab) => {
    tab.addEventListener('click', () => setPhase(tab.dataset.phase));
  });
  const toggle = root.querySelector('[data-action="lengths-toggle"]');
  toggle.addEventListener('click', () => {
    lengthsOpen = !lengthsOpen;
    const form = root.querySelector('#timer-settings');
    form.hidden = !lengthsOpen;
    toggle.textContent = lengthsOpen ? 'Hide lengths' : 'Change lengths';
    toggle.setAttribute('aria-expanded', String(lengthsOpen));
  });
  root.querySelector('#timer-settings').addEventListener('submit', (event) => {
    event.preventDefault();
    const data = {
      focusMin: Number(root.querySelector('#focus-min').value),
      shortMin: Number(root.querySelector('#short-min').value),
      longMin: Number(root.querySelector('#long-min').value),
    };
    actions.onSettings(data);
    if (!state.timer.running) state.timer.remaining = minutesFor(state) * 60;
    draw();
  });

  draw();
  emitFocus();
}
