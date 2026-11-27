import * as sound from './sound-manager.js';
import { preloadBackgroundMusic } from './background-music.js';
import { reducedMotion } from './util.js';

// Loading gate and its illustration. Every timing/path lives in this object.
const CONFIG = Object.freeze({
  loaderSelector: '#loader',
  statusSelector: '[data-role="loading-status"]',
  countSelector: '[data-role="loading-count"]',
  hero: '/assets/masked-fitness-reader.png',
  timeoutMs: 8000,
  minVisibleMs: 1500,
  fadeMs: 480,
  readySound: 'loaded',
  gestures: Object.freeze(['pointerdown', 'keydown', 'touchstart']),
});

let loader = null;
let statusNode = null;
let countNode = null;
let startedAt = 0;
let progress = 0;
let assetsReady = null;
let finished = false;
let chimeQueued = false;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function settle(promise) {
  return Promise.resolve(promise).then(() => true, () => false);
}

function withTimeout(promise, ms) {
  return Promise.race([settle(promise), delay(ms).then(() => false)]);
}

function preloadImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    image.addEventListener('load', finish, { once: true });
    image.addEventListener('error', finish, { once: true });
    image.src = src;
    if (image.complete) finish();
  });
}

function updateProgress() {
  if (countNode) countNode.textContent = `${progress} / 4`;
  if (statusNode && progress === 4) statusNode.textContent = 'Almost ready';
}

export function startLoading(dataPromise = Promise.resolve()) {
  if (assetsReady) return assetsReady;
  loader = document.querySelector(CONFIG.loaderSelector);
  statusNode = loader?.querySelector(CONFIG.statusSelector) || null;
  countNode = loader?.querySelector(CONFIG.countSelector) || null;
  startedAt = performance.now();

  const tasks = [
    () => withTimeout(document.fonts?.ready || Promise.resolve(), CONFIG.timeoutMs),
    () => withTimeout(preloadImage(CONFIG.hero), CONFIG.timeoutMs),
    () => withTimeout(preloadBackgroundMusic(), CONFIG.timeoutMs),
    () => withTimeout(dataPromise, CONFIG.timeoutMs),
  ];

  assetsReady = tasks.reduce((chain, task, index) => chain.then(async () => {
    await task();
    progress = index + 1;
    updateProgress();
  }), Promise.resolve());
  return assetsReady;
}

function queueReadySound() {
  if (chimeQueued) return;
  chimeQueued = true;
  const cleanup = () => {
    CONFIG.gestures.forEach((name) => window.removeEventListener(name, tryPlay));
  };
  const tryPlay = () => {
    if (sound.getState().contextState !== 'running') return;
    sound.play(CONFIG.readySound);
    cleanup();
  };
  if (sound.getState().contextState === 'running') {
    sound.play(CONFIG.readySound);
    cleanup();
    return;
  }
  CONFIG.gestures.forEach((name) => window.addEventListener(name, tryPlay, { passive: true }));
}

export async function finishLoading() {
  if (!assetsReady) await startLoading();
  await assetsReady;
  if (finished) return;
  finished = true;

  document.body.classList.remove('is-loading');
  document.body.classList.add('has-loaded');
  if (loader) {
    const remaining = Math.max(0, CONFIG.minVisibleMs - (performance.now() - startedAt));
    if (remaining) await delay(remaining);
    loader.classList.add('is-done');
    if (reducedMotion()) {
      loader.hidden = true;
      loader.remove();
      loader = null;
    } else {
      await delay(CONFIG.fadeMs);
      loader.remove();
      loader = null;
    }
  }

  window.dispatchEvent(new CustomEvent('brainupgrade:loaded'));
  queueReadySound();
}

export function getLoadingState() {
  return {
    finished,
    progress,
    loaderPresent: Boolean(loader && loader.isConnected),
    status: statusNode?.textContent || '',
    count: countNode?.textContent || '',
  };
}
