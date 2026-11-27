import {
  SOUND_REGISTRY, SOUND_ALIASES, SOUND_ASSETS_AVAILABLE,
  SOUND_THEMES, SOUND_PREF_DEFAULTS, AMBIENT_ASSETS, EVENING_SCENES,
} from '/src/config/sounds.js';
import { createSynth } from './synth.js';
import { createSoftSynth } from './soft-synth.js';
import { Soundscape } from './ambient.js';
import { SCENES } from './scenes.js';

const KEYS = Object.freeze({
  enabled: 'brain-upgrade:sound-enabled',
  theme: 'brain-upgrade:sound-theme',
  volume: 'brain-upgrade:sound-volume',
  sfx: 'brain-upgrade:sound-sfx',
  ambient: 'brain-upgrade:sound-ambient',
  ambientVolume: 'brain-upgrade:ambient-volume',
  fade: 'brain-upgrade:ambient-fade',
  sleep: 'brain-upgrade:ambient-sleep',
  pauseHidden: 'brain-upgrade:ambient-pause-hidden',
  visual: 'brain-upgrade:visual-ambience',
  focusAuto: 'brain-upgrade:focus-auto-scene',
  focusScene: 'brain-upgrade:focus-scene',
  breakScene: 'brain-upgrade:break-scene',
  layers: 'brain-upgrade:ambient-layers',
  legacyChoice: 'brain-upgrade:focus-ambience',
});

const RATE_MS = 60;
const MAX_VOICES = 24;
const DUCK_KEYS = new Set(['timer-end', 'toast', 'badge', 'perfect-day']);
const THEMES = new Set(Object.values(SOUND_THEMES));
const SCENE_IDS = new Set(SCENES.map((scene) => scene.id));

const lastPlayed = new Map();
const activeVoices = new Set();
let prefs = readPrefs();
let context = null;
let primed = false;
let compressor = null;
let ceilingGain = null;
let fxGain = null;
let reverb = null;
let fxReverbSend = null;
let ambientReverbSend = null;
let crisp = null;
let soft = null;
let soundscape = null;
let sleepStopped = false;
let hiddenTimer = null;
let timerEndTimer = null;
let focusState = { running: false, phase: 'focus', calm: false };

function stored(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function save(key, value) {
  try { localStorage.setItem(key, String(value)); } catch { /* storage blocked */ }
}

function numberIn(value, fallback, min, max) {
  const parsed = value === null || value === undefined || value === '' ? NaN : Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function readLayers() {
  let raw = stored(KEYS.layers);
  if (raw === null) {
    const legacy = stored(KEYS.legacyChoice);
    if (legacy !== null) {
      raw = legacy !== 'none' && SCENE_IDS.has(legacy)
        ? JSON.stringify([{ id: legacy, volume: 0.6 }]) : '[]';
    } else {
      raw = JSON.stringify(SOUND_PREF_DEFAULTS.layers);
    }
  }
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set();
    return parsed.filter((item) => item && SCENE_IDS.has(item.id) && !seen.has(item.id) && seen.add(item.id))
      .slice(0, 3)
      .map((item) => ({ id: item.id, volume: numberIn(item.volume, 0.6, 0, 1) }));
  } catch {
    return [];
  }
}

function eveningPreselect() {
  const hour = new Date().getHours();
  if (hour < 20) return '';
  return hour >= 23 ? EVENING_SCENES[1] : EVENING_SCENES[0];
}

function readPrefs() {
  const initialLayers = readLayers();
  return {
    enabled: stored(KEYS.enabled) === null ? SOUND_PREF_DEFAULTS.enabled : stored(KEYS.enabled) === '1',
    theme: THEMES.has(stored(KEYS.theme)) ? stored(KEYS.theme) : SOUND_PREF_DEFAULTS.theme,
    volume: numberIn(stored(KEYS.volume), SOUND_PREF_DEFAULTS.volume, 0, 100),
    sfx: stored(KEYS.sfx) === null ? SOUND_PREF_DEFAULTS.sfx : stored(KEYS.sfx) === '1',
    ambient: stored(KEYS.ambient) === null ? SOUND_PREF_DEFAULTS.ambient : stored(KEYS.ambient) === '1',
    ambientVolume: numberIn(stored(KEYS.ambientVolume), SOUND_PREF_DEFAULTS.ambientVolume, 0, 100),
    fade: numberIn(stored(KEYS.fade), SOUND_PREF_DEFAULTS.fade, 1, 3),
    sleepMinutes: [0, 15, 30, 60].includes(Number(stored(KEYS.sleep))) ? Number(stored(KEYS.sleep)) : 0,
    pauseHidden: stored(KEYS.pauseHidden) === '1',
    visualAmbience: stored(KEYS.visual) === '1',
    focusAuto: stored(KEYS.focusAuto) === '1',
    focusScene: SCENE_IDS.has(stored(KEYS.focusScene)) ? stored(KEYS.focusScene) : 'brown',
    breakScene: SCENE_IDS.has(stored(KEYS.breakScene)) ? stored(KEYS.breakScene) : 'pad',
    layers: initialLayers,
  };
}

function emit() {
  window.dispatchEvent(new CustomEvent('brainupgrade:sound', { detail: getState() }));
}

function makeImpulse(ctx, seconds = 1.8) {
  const frames = Math.ceil(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, frames, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < frames; i += 1) {
      const decay = Math.pow(1 - i / frames, 2.6);
      data[i] = (Math.random() * 2 - 1) * decay;
    }
  }
  return buffer;
}

function makeSend(ctx, destination, level) {
  const gain = ctx.createGain();
  gain.gain.value = level;
  gain.connect(destination);
  return gain;
}

function ensureContext() {
  if (!primed) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      context = new AudioCtx();
      compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;
      ceilingGain = context.createGain();
      ceilingGain.gain.value = prefs.enabled ? 0.9 : 0;
      compressor.connect(ceilingGain).connect(context.destination);

      fxGain = context.createGain();
      fxGain.gain.value = prefs.volume / 100;
      fxGain.connect(compressor);

      reverb = context.createConvolver();
      reverb.buffer = makeImpulse(context);
      const reverbReturn = context.createGain();
      reverbReturn.gain.value = 0.5;
      reverb.connect(reverbReturn).connect(compressor);
      fxReverbSend = makeSend(context, reverb, 0.22);
      ambientReverbSend = makeSend(context, reverb, 0.25);

      crisp = createSynth(context, fxGain);
      soft = createSoftSynth(context, fxGain, fxReverbSend);
      soundscape = new Soundscape(context, compressor, {
        fade: prefs.fade,
        reverbSend: ambientReverbSend,
        assets: AMBIENT_ASSETS,
      });
      soundscape.on('change', () => { updateVisual(); emit(); });
      soundscape.on('stop', () => { updateVisual(); emit(); });
      soundscape.on('sleep', () => {
        sleepStopped = true;
        if (context && context.state === 'running') context.suspend().catch(() => {});
        updateVisual();
        emit();
      });
      primed = true;
    } catch {
      context = null;
      return false;
    }
  }
  if (context?.state === 'suspended') context.resume().catch(() => {});
  return Boolean(context);
}

function prime() {
  if (!ensureContext()) return;
  syncAmbient();
}

function canPlay() {
  if (!prefs.enabled || prefs.theme === SOUND_THEMES.off || !prefs.sfx) return false;
  if (!primed || !context) return false;
  return activeVoices.size < MAX_VOICES;
}

function reserveVoice(duration = 0.6) {
  if (!canPlay()) return false;
  const id = Symbol('voice');
  activeVoices.add(id);
  setTimeout(() => activeVoices.delete(id), Math.ceil(duration * 1000) + 80);
  return true;
}

function playAsset(entry, key, options, rate) {
  try {
    const audio = new Audio(entry.src);
    audio.volume = Math.min(1, (prefs.volume / 100) * (options.volume ?? 1));
    audio.playbackRate = rate;
    audio.preload = 'auto';
    const fallback = () => synthFor()?.[key]?.(options);
    audio.addEventListener('error', fallback, { once: true });
    const result = audio.play();
    if (result && typeof result.catch === 'function') result.catch(fallback);
  } catch {
    synthFor()?.[key]?.(options);
  }
}

function synthFor() {
  return prefs.theme === SOUND_THEMES.crisp ? crisp : soft;
}

function playNow(key, options = {}, force = false) {
  const canonical = SOUND_ALIASES[key] || key;
  if (!SOUND_REGISTRY[canonical]) return;
  if (!force && !canPlay()) return;
  const now = Date.now();
  if (!force && now - (lastPlayed.get(canonical) || 0) < RATE_MS) return;
  if (!reserveVoice(canonical === 'timer-end' || canonical === 'perfect-day' ? 2.8 : 0.8)) return;
  lastPlayed.set(canonical, now);

  const volume = Number.isFinite(options.volume) ? Math.max(0, options.volume) : 1;
  const baseRate = Number.isFinite(options.rate) ? options.rate : 1;
  const crispOptions = {
    volume: volume * (prefs.theme === SOUND_THEMES.crisp ? 0.92 + Math.random() * 0.16 : 1),
    rate: baseRate * (prefs.theme === SOUND_THEMES.crisp ? 0.98 + Math.random() * 0.04 : 1),
  };

  if (DUCK_KEYS.has(canonical)) soundscape?.duck({ amount: 0.7, duration: 1.5 });

  if (SOUND_ASSETS_AVAILABLE.has(canonical) && canonical !== 'timer-end') {
    playAsset(SOUND_REGISTRY[canonical], canonical, crispOptions, crispOptions.rate);
    return;
  }
  try { synthFor()?.[canonical]?.(crispOptions); } catch { /* audio is optional */ }
}

export function play(key, options = {}) {
  playNow(key, options, Boolean(options.force));
}

export function isEnabled() {
  return prefs.enabled;
}

export function setEnabled(value, { silent = false } = {}) {
  prefs.enabled = Boolean(value);
  save(KEYS.enabled, prefs.enabled ? '1' : '0');
  if (ceilingGain && context) {
    ceilingGain.gain.cancelScheduledValues(context.currentTime);
    ceilingGain.gain.setValueAtTime(prefs.enabled ? 0.9 : 0, context.currentTime);
  }
  if (prefs.enabled && sleepStopped) wake();
  emit();
  syncAmbient(!prefs.enabled);
  if (prefs.enabled && !silent) play('toggle-on');
  return prefs.enabled;
}

export function toggle() {
  const next = !prefs.enabled;
  if (!next) playNow('toggle-off', {}, true);
  setEnabled(next, { silent: true });
  if (next) play('toggle-on');
  return prefs.enabled;
}

export function setTheme(value) {
  prefs.theme = THEMES.has(value) ? value : SOUND_THEMES.soft;
  save(KEYS.theme, prefs.theme);
  syncAmbient(prefs.theme === SOUND_THEMES.off);
  emit();
  return prefs.theme;
}

export function setVolume(value) {
  prefs.volume = numberIn(value, SOUND_PREF_DEFAULTS.volume, 0, 100);
  save(KEYS.volume, prefs.volume);
  if (fxGain && context) fxGain.gain.setTargetAtTime(prefs.volume / 100, context.currentTime, 0.02);
  emit();
  return prefs.volume;
}

export function setAmbientVolume(value) {
  prefs.ambientVolume = numberIn(value, SOUND_PREF_DEFAULTS.ambientVolume, 0, 100);
  save(KEYS.ambientVolume, prefs.ambientVolume);
  soundscape?.setMasterVolume(prefs.ambientVolume / 100);
  emit();
  return prefs.ambientVolume;
}

export function setSfxEnabled(value) {
  prefs.sfx = Boolean(value);
  save(KEYS.sfx, prefs.sfx ? '1' : '0');
  emit();
  return prefs.sfx;
}

export function setAmbientEnabled(value) {
  prefs.ambient = Boolean(value);
  save(KEYS.ambient, prefs.ambient ? '1' : '0');
  syncAmbient();
  emit();
  return prefs.ambient;
}

export function setFade(value) {
  prefs.fade = numberIn(value, SOUND_PREF_DEFAULTS.fade, 1, 3);
  save(KEYS.fade, prefs.fade);
  soundscape?.setFade(prefs.fade);
  emit();
  return prefs.fade;
}

export function setSleepMinutes(value) {
  prefs.sleepMinutes = [0, 15, 30, 60].includes(Number(value)) ? Number(value) : 0;
  save(KEYS.sleep, prefs.sleepMinutes);
  soundscape?.setSleepTimer(prefs.sleepMinutes);
  emit();
  return prefs.sleepMinutes;
}

export function setPauseHidden(value) {
  prefs.pauseHidden = Boolean(value);
  save(KEYS.pauseHidden, prefs.pauseHidden ? '1' : '0');
  if (document.hidden) {
    if (prefs.pauseHidden) scheduleHiddenStop(); else clearHiddenStop();
  }
  emit();
  return prefs.pauseHidden;
}

export function setVisualAmbience(value) {
  prefs.visualAmbience = Boolean(value);
  save(KEYS.visual, prefs.visualAmbience ? '1' : '0');
  updateVisual();
  emit();
  return prefs.visualAmbience;
}

export function setFocusAuto(value) {
  prefs.focusAuto = Boolean(value);
  save(KEYS.focusAuto, prefs.focusAuto ? '1' : '0');
  emit();
  return prefs.focusAuto;
}

export function setFocusScene(value) {
  prefs.focusScene = SCENE_IDS.has(value) ? value : 'brown';
  save(KEYS.focusScene, prefs.focusScene);
  emit();
  return prefs.focusScene;
}

export function setBreakScene(value) {
  prefs.breakScene = SCENE_IDS.has(value) ? value : 'pad';
  save(KEYS.breakScene, prefs.breakScene);
  emit();
  return prefs.breakScene;
}

function persistLayers() {
  save(KEYS.layers, JSON.stringify(prefs.layers));
  if (prefs.layers.length === 1) save(KEYS.legacyChoice, prefs.layers[0].id);
  else if (!prefs.layers.length) save(KEYS.legacyChoice, 'none');
}

export function setLayers(desired = []) {
  const seen = new Set();
  prefs.layers = (Array.isArray(desired) ? desired : [])
    .filter((item) => item && SCENE_IDS.has(item.id) && !seen.has(item.id) && seen.add(item.id))
    .slice(0, 3)
    .map((item) => ({ id: item.id, volume: numberIn(item.volume, 0.6, 0, 1) }));
  persistLayers();
  if (prefs.layers.length && sleepStopped) wake();
  syncAmbient();
  emit();
  return prefs.layers;
}

export function addScene(id, volume = 0.6) {
  if (!SCENE_IDS.has(id) || prefs.layers.some((item) => item.id === id) || prefs.layers.length >= 3) return false;
  setLayers([...prefs.layers, { id, volume }]);
  return true;
}

export function removeScene(id) {
  if (!prefs.layers.some((item) => item.id === id)) return false;
  setLayers(prefs.layers.filter((item) => item.id !== id));
  return true;
}

export function setSceneVolume(id, volume) {
  if (!prefs.layers.some((item) => item.id === id)) return false;
  prefs.layers = prefs.layers.map((item) => (item.id === id
    ? { id, volume: numberIn(volume, 0.6, 0, 1) } : item));
  persistLayers();
  soundscape?.setLayerVolume(id, prefs.layers.find((item) => item.id === id).volume);
  emit();
  return true;
}

// Round 2 compatibility: a single focus ambience choice.
export function setAmbienceChoice(value) {
  const id = value === 'none' || !SCENE_IDS.has(value) ? null : value;
  setLayers(id ? [{ id, volume: 0.6 }] : []);
  return id || 'none';
}

export function pauseAmbience(reason, value) {
  if (reason === 'hidden') {
    if (value) scheduleHiddenStop(); else clearHiddenStop();
  }
  emit();
}

function clearHiddenStop() {
  if (hiddenTimer) clearTimeout(hiddenTimer);
  hiddenTimer = null;
  syncAmbient();
}

function scheduleHiddenStop() {
  clearHiddenStop();
  hiddenTimer = setTimeout(() => {
    hiddenTimer = null;
    soundscape?.stopAll();
    updateVisual();
    emit();
  }, 60000);
}

function ambientAllowed() {
  return Boolean(prefs.enabled && prefs.ambient && prefs.theme !== SOUND_THEMES.off
    && !(focusState.calm && !prefs.focusAuto));
}

function wake() {
  sleepStopped = false;
  if (context?.state === 'suspended') context.resume().catch(() => {});
}

function syncAmbient(immediate = false) {
  if (!soundscape) return;
  soundscape.setMasterVolume(prefs.ambientVolume / 100);
  if (sleepStopped) {
    updateVisual();
    return;
  }
  if (!ambientAllowed()) {
    soundscape.stopAll({ fade: immediate ? 0 : undefined });
    updateVisual();
    return;
  }
  soundscape.setLayers(prefs.layers.map((item) => ({ id: item.id, volume: item.volume })));
  updateVisual();
}

function visualSceneFor(layers) {
  const ids = layers.map((item) => item.id);
  if (ids.includes('rain') || ids.includes('storm')) return 'rain';
  if (ids.includes('fireplace')) return 'fireplace';
  if (ids.includes('ocean')) return 'ocean';
  if (ids.includes('forest')) return 'forest';
  if (ids.includes('crickets') || ids.includes('sanctuary')) return 'night';
  return '';
}

function updateVisual() {
  const html = document.documentElement;
  const layers = soundscape?.getState().layers || prefs.layers;
  const playing = Boolean(soundscape?.getState().playing);
  const scene = prefs.visualAmbience && playing && ambientAllowed() ? visualSceneFor(layers) : '';
  html.dataset.visualScene = scene;
  html.dataset.visualAmbience = prefs.visualAmbience && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'on' : 'off';
}

export function getState() {
  const engine = soundscape?.getState() || {
    layers: prefs.layers.map((item) => ({ ...item, playing: false })),
    master: prefs.ambientVolume / 100,
    fade: prefs.fade,
    sleepMinutes: prefs.sleepMinutes,
    playing: false,
    contextState: 'closed',
  };
  return {
    ...prefs,
    layers: prefs.layers.map((item) => ({ ...item })),
    preselect: eveningPreselect(),
    engine,
    playing: Boolean(engine.playing && prefs.enabled && prefs.ambient),
    contextState: context?.state || 'closed',
  };
}

['pointerdown', 'keydown', 'touchstart'].forEach((eventName) => {
  window.addEventListener(eventName, prime, { once: true, passive: true });
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (prefs.pauseHidden) scheduleHiddenStop();
  } else {
    clearHiddenStop();
    if (context?.state === 'suspended' && !prefs.sleepMinutes) context.resume().catch(() => {});
  }
  syncAmbient();
  emit();
});

window.addEventListener('brainupgrade:motion', (event) => {
  focusState.calm = Boolean(event.detail?.calm && event.detail?.focusRunning && !event.detail?.hidden);
  syncAmbient();
  emit();
});

window.addEventListener('brainupgrade:focus', (event) => {
  focusState = {
    running: Boolean(event.detail?.running),
    phase: event.detail?.phase || 'focus',
    calm: Boolean(event.detail?.calm),
  };
  if (!primed || !prefs.focusAuto || !prefs.enabled || prefs.theme === SOUND_THEMES.off) return;
  clearTimeout(timerEndTimer);
  const inBreak = focusState.phase !== 'focus';
  if (focusState.running || inBreak) {
    setLayers([{
      id: inBreak ? prefs.breakScene : prefs.focusScene,
      volume: inBreak ? 0.3 : 0.25,
    }]);
  } else {
    syncAmbient();
  }
});

function stopFocusScene() {
  timerEndTimer = setTimeout(() => {
    timerEndTimer = null;
    soundscape?.stopAll();
    updateVisual();
    emit();
  }, 10000);
}

window.addEventListener('brainupgrade:timer-finish', (event) => {
  if (!prefs.focusAuto) return;
  clearTimeout(timerEndTimer);
  if (event.detail?.phase === 'focus') {
    timerEndTimer = setTimeout(() => {
      timerEndTimer = null;
      if (!prefs.focusAuto) return;
      setLayers([{ id: prefs.breakScene, volume: 0.3 }]);
      stopFocusScene();
    }, 340);
  } else {
    stopFocusScene();
  }
});
