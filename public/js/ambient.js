import { reducedMotion } from './util.js';

const MOTION_KEY = 'brain-upgrade:ambient-motion';
const CALM_KEY = 'brain-upgrade:calm-focus';

function readFlag(key, fallback = true) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === '1' || value === 'true';
  } catch {
    return fallback;
  }
}

const state = {
  enabled: readFlag(MOTION_KEY),
  calm: readFlag(CALM_KEY),
  hidden: typeof document === 'undefined' ? false : document.hidden,
  focusRunning: false,
};

function persist(key, value) {
  try { localStorage.setItem(key, value ? '1' : '0'); } catch { /* storage blocked */ }
}

function snapshot() {
  const off = !state.enabled || reducedMotion();
  const paused = off || state.hidden || (state.calm && state.focusRunning);
  return { ...state, off, paused };
}

function update() {
  const html = document.documentElement;
  const { off, paused } = snapshot();
  html.dataset.ambient = off ? 'off' : 'on';
  html.dataset.calmFocus = state.calm ? '1' : '0';
  html.classList.toggle('motion-paused', paused);
  document.querySelector('.ambient')?.classList.toggle('paused', paused);
  document.querySelectorAll('.hero, .hero-art-wrap, .now-tag, .timer-wrap').forEach((node) => {
    node.dataset.paused = paused ? 'true' : 'false';
  });
  window.dispatchEvent(new CustomEvent('brainupgrade:motion', { detail: snapshot() }));
}

export function initAmbient() {
  document.addEventListener('visibilitychange', () => {
    state.hidden = document.hidden;
    update();
  });
  window.addEventListener('brainupgrade:focus', (event) => {
    state.focusRunning = Boolean(event.detail?.running);
    update();
  });
  const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  query?.addEventListener?.('change', update);
  update();
}

export function setAmbientMotion(value) {
  state.enabled = Boolean(value);
  persist(MOTION_KEY, state.enabled);
  update();
  return state.enabled;
}

export function setCalmFocus(value) {
  state.calm = Boolean(value);
  persist(CALM_KEY, state.calm);
  update();
  return state.calm;
}

export function getAmbientState() {
  return snapshot();
}
