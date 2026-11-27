// One looping music bed. All configuration lives in this object.
const CONFIG = Object.freeze({
  src: '/assets/background-music.mp3',
  className: 'background-music',
  storageKey: 'brain-upgrade:music',
  defaultEnabled: true,
  volume: 0.16,
  fadeIn: 900,
  fadeOut: 320,
  metadataTimeout: 8000,
  gestures: Object.freeze(['pointerdown', 'keydown', 'touchstart']),
});

let audio = null;
let gestureReady = false;
let playAllowed = false;
let musicEnabled = readEnabled();
let targetVolume = 0;
let fadeFrame = 0;
let pauseTimer = 0;
let metadataPromise = null;
let bound = false;

function readEnabled() {
  try {
    const raw = localStorage.getItem(CONFIG.storageKey);
    return raw === null ? CONFIG.defaultEnabled : raw === '1';
  } catch {
    return CONFIG.defaultEnabled;
  }
}

function saveEnabled(value) {
  try { localStorage.setItem(CONFIG.storageKey, value ? '1' : '0'); } catch { /* storage may be blocked */ }
}

function ensureAudio() {
  if (audio) return audio;
  audio = document.createElement('audio');
  audio.className = CONFIG.className;
  audio.setAttribute('aria-hidden', 'true');
  audio.hidden = true;
  audio.src = CONFIG.src;
  audio.loop = true;
  audio.preload = 'metadata';
  audio.volume = 0;
  document.body.append(audio);
  return audio;
}

function cancelFade() {
  if (fadeFrame) cancelAnimationFrame(fadeFrame);
  fadeFrame = 0;
}

function fadeTo(target, duration) {
  const node = ensureAudio();
  cancelFade();
  if (duration <= 0) {
    node.volume = target;
    return;
  }
  const from = node.volume;
  const start = performance.now();
  const step = (now) => {
    const ratio = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - ratio, 3);
    node.volume = Math.max(0, Math.min(1, from + (target - from) * eased));
    if (ratio < 1) fadeFrame = requestAnimationFrame(step);
    else fadeFrame = 0;
  };
  fadeFrame = requestAnimationFrame(step);
}

function setVolumeTarget(target, duration) {
  if (Math.abs(targetVolume - target) < 0.001) return;
  targetVolume = target;
  fadeTo(target, duration);
}

function emit() {
  window.dispatchEvent(new CustomEvent('brainupgrade:music', { detail: getState() }));
}

function onPlaying() {
  playAllowed = true;
  setVolumeTarget(CONFIG.volume, CONFIG.fadeIn);
  emit();
}

function startPlayback() {
  const node = ensureAudio();
  if (pauseTimer) {
    clearTimeout(pauseTimer);
    pauseTimer = 0;
  }
  if (!node.paused) {
    onPlaying();
    return;
  }
  const result = node.play();
  if (result && typeof result.then === 'function') {
    result.then(onPlaying).catch(() => { /* browser decides when playback may start */ });
  } else {
    onPlaying();
  }
}

function stopPlayback() {
  const node = ensureAudio();
  setVolumeTarget(0, CONFIG.fadeOut);
  if (!node.paused && !pauseTimer) {
    pauseTimer = setTimeout(() => {
      pauseTimer = 0;
      if (audio && !audio.paused && !musicEnabled) audio.pause();
    }, CONFIG.fadeOut + 60);
  }
}

function sync() {
  if (musicEnabled && (gestureReady || playAllowed)) startPlayback();
  else stopPlayback();
}

function getState() {
  return {
    src: CONFIG.src,
    preload: audio?.preload || 'metadata',
    loop: audio?.loop ?? true,
    paused: audio?.paused ?? true,
    volume: audio?.volume ?? 0,
    gestureReady,
    playAllowed,
    enabled: musicEnabled,
    nodes: document.querySelectorAll(`audio.${CONFIG.className}`).length,
  };
}

function bind() {
  if (bound) return;
  bound = true;
  CONFIG.gestures.forEach((name) => {
    window.addEventListener(name, () => {
      gestureReady = true;
      sync();
    }, { passive: true });
  });
  window.addEventListener('storage', (event) => {
    if (event.key !== CONFIG.storageKey) return;
    musicEnabled = readEnabled();
    if (!musicEnabled) playAllowed = false;
    sync();
    emit();
  });
}

export function initBackgroundMusic() {
  ensureAudio();
  bind();
  if (musicEnabled) startPlayback();
}

export function setBackgroundMusicEnabled(value, { silent = false } = {}) {
  musicEnabled = Boolean(value);
  saveEnabled(musicEnabled);
  if (!musicEnabled) playAllowed = false;
  sync();
  if (!silent) emit();
  return musicEnabled;
}

export function preloadBackgroundMusic() {
  if (metadataPromise) return metadataPromise;
  const node = ensureAudio();
  if (node.readyState >= 1) {
    metadataPromise = Promise.resolve('ready');
    return metadataPromise;
  }
  metadataPromise = new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (status) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      node.removeEventListener('loadedmetadata', onReady);
      node.removeEventListener('canplay', onReady);
      node.removeEventListener('error', onError);
      resolve(status);
    };
    const onReady = () => finish('ready');
    const onError = () => finish('error');
    node.addEventListener('loadedmetadata', onReady, { once: true });
    node.addEventListener('canplay', onReady, { once: true });
    node.addEventListener('error', onError, { once: true });
    timer = setTimeout(() => finish('timeout'), CONFIG.metadataTimeout);
  });
  return metadataPromise;
}

export function getBackgroundMusicState() {
  return getState();
}
