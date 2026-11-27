import * as sound from './sound-manager.js';

// The whole add-on is driven by this object. Nothing below reads hidden constants.
const CONFIG = Object.freeze({
  storageKey: 'brain-upgrade:bubbles',
  layerSelector: '.bubbles',
  maxTotal: 24,
  defaults: Object.freeze({ enabled: true, density: 'normal', speed: 'calm', pop: false, pauseFocus: true }),
  densityCounts: Object.freeze({ few: 8, normal: 14, many: 20 }),
  viewport: Object.freeze({ tabletWidth: 1100, phoneWidth: 640, tabletCap: 12, phoneCap: 8 }),
  staticCount: 8,
  size: Object.freeze({ min: 6, max: 140, small: 30, medium: 70, smallShare: .6, mediumShare: .3 }),
  opacity: Object.freeze({ min: .12, max: .35, sizeFade: .2, jitter: .03, farScale: .85, nearScale: .78 }),
  depth: Object.freeze({ farShare: .35, nearShare: .06, maxNear: 3 }),
  duration: Object.freeze({ far: [40, 70], mid: [25, 45], near: [18, 30], wave: 7, cluster: [9, 13], task: [6, 9] }),
  sway: Object.freeze({ amount: [12, 40], duration: [6, 14] }),
  breathe: Object.freeze({ duration: [5, 9] }),
  drift: Object.freeze({ far: 2, mid: 6, near: 12 }),
  blur: Object.freeze({ cap: 6, far: [1, 2], near: [2, 4] }),
  tones: Object.freeze([['sage', .5], ['paper', .3], ['yellow', .1], ['outline', .1]]),
  speedMultiplier: Object.freeze({ slow: 1.4, calm: 1, normal: .75 }),
  waterSpeed: .85,
  waterScenes: Object.freeze(['rain', 'ocean', 'storm']),
  cluster: Object.freeze({ minGap: 20, maxGap: 40, min: 3, max: 5, spread: 3 }),
  reactive: Object.freeze({ taskCount: 3, taskDelay: .18, respawn: 2000, focusBoost: 4000, waveCount: 12, waveGap: .18 }),
  pointer: Object.freeze({ fps: 30, range: 12 }),
  themeFade: 400,
});

const random = (min, max) => min + Math.random() * (max - min);
const between = (range) => random(range[0], range[1]);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const fixed = (value, places = 2) => Number(value.toFixed(places));

function readSettings() {
  const fallback = { ...CONFIG.defaults };
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG.storageKey) || 'null');
    if (!raw || typeof raw !== 'object') return fallback;
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled,
      density: CONFIG.densityCounts[raw.density] ? raw.density : fallback.density,
      speed: CONFIG.speedMultiplier[raw.speed] ? raw.speed : fallback.speed,
      pop: Boolean(raw.pop),
      pauseFocus: raw.pauseFocus === undefined ? fallback.pauseFocus : Boolean(raw.pauseFocus),
    };
  } catch {
    return fallback;
  }
}

let settings = readSettings();
let layer = null;
let records = [];
let hidden = typeof document === 'undefined' ? false : document.hidden;
let focusRunning = false;
let waterScene = false;
let currentBucket = '';
let yellowUsed = 0;
let blurUsed = 0;
let nearUsed = 0;
let clusterTimer = null;
let waveTimer = null;
let resizeTimer = null;
let lastPointerMove = 0;
let started = false;

const reducedQuery = typeof window === 'undefined' ? null : window.matchMedia?.('(prefers-reduced-motion: reduce)');
const finePointer = typeof window === 'undefined' ? null : window.matchMedia?.('(hover: hover) and (pointer: fine)');

const reducedMotion = () => Boolean(reducedQuery?.matches);
const pausedNow = () => !settings.enabled || hidden || reducedMotion() || (settings.pauseFocus && focusRunning);

function persist() {
  try { localStorage.setItem(CONFIG.storageKey, JSON.stringify(settings)); } catch { /* storage may be blocked */ }
}

function viewportBucket() {
  if (window.innerWidth <= CONFIG.viewport.phoneWidth) return 'phone';
  if (window.innerWidth <= CONFIG.viewport.tabletWidth) return 'tablet';
  return 'desktop';
}

function targetCount() {
  const base = CONFIG.densityCounts[settings.density];
  if (currentBucket === 'phone') return Math.min(base, CONFIG.viewport.phoneCap);
  if (currentBucket === 'tablet') return Math.min(base, CONFIG.viewport.tabletCap);
  return base;
}

function randomSize() {
  const roll = Math.random();
  if (roll < CONFIG.size.smallShare) return Math.round(random(CONFIG.size.min, CONFIG.size.small));
  if (roll < CONFIG.size.smallShare + CONFIG.size.mediumShare) return Math.round(random(CONFIG.size.small, CONFIG.size.medium));
  return Math.round(random(CONFIG.size.medium, CONFIG.size.max));
}

function chooseDepth(size, countUsage) {
  if (size >= CONFIG.size.medium) {
    if (countUsage && nearUsed < CONFIG.depth.maxNear && Math.random() < CONFIG.depth.nearShare) return 'near';
    return 'mid';
  }
  const farShare = size < CONFIG.size.small ? CONFIG.depth.farShare : CONFIG.depth.farShare * .6;
  return Math.random() < farShare ? 'far' : 'mid';
}

function chooseTone(allowYellow, total) {
  const cap = Math.floor(total * .1);
  if (allowYellow && yellowUsed < cap && Math.random() < .1) {
    yellowUsed += 1;
    return 'yellow';
  }
  const roll = Math.random();
  if (roll < CONFIG.tones[0][1]) return CONFIG.tones[0][0];
  if (roll < CONFIG.tones[0][1] + CONFIG.tones[1][1]) return CONFIG.tones[1][0];
  return CONFIG.tones[3][0];
}

function bubbleOpacity(size, depth) {
  const span = CONFIG.size.max - CONFIG.size.min;
  const sizeRatio = clamp((size - CONFIG.size.min) / span, 0, 1);
  let value = CONFIG.opacity.max - sizeRatio * CONFIG.opacity.sizeFade - Math.random() * CONFIG.opacity.jitter;
  if (depth === 'far') value *= CONFIG.opacity.farScale;
  if (depth === 'near') value *= CONFIG.opacity.nearScale;
  return fixed(clamp(value, CONFIG.opacity.min, CONFIG.opacity.max), 3);
}

function makeBubble(options = {}) {
  const total = options.total ?? Math.max(targetCount(), CONFIG.staticCount);
  const size = options.size ?? randomSize();
  const depth = options.depth ?? chooseDepth(size, options.countUsage !== false);
  const tone = options.tone ?? chooseTone(options.allowYellow !== false, total);
  const duration = options.duration ?? between(CONFIG.duration[depth]);
  const delay = options.delay ?? -Math.random() * duration;
  const swayAmount = options.sway ?? between(CONFIG.sway.amount) * (Math.random() < .5 ? -1 : 1);
  const swayDuration = options.swayDuration ?? between(CONFIG.sway.duration);
  const swayDelay = options.swayDelay ?? -Math.random() * swayDuration;
  const breatheDuration = options.breatheDuration ?? between(CONFIG.breathe.duration);
  const breatheDelay = options.breatheDelay ?? -Math.random() * breatheDuration;
  const glintDuration = options.glintDuration ?? between(CONFIG.breathe.duration);
  const glintDelay = options.glintDelay ?? -Math.random() * glintDuration;
  const x = options.x ?? random(2, 96);
  const opacity = options.opacity ?? bubbleOpacity(size, depth);
  const canBlur = options.blur !== false && (depth === 'far' || depth === 'near') && blurUsed < CONFIG.blur.cap;
  const blur = options.blur === false ? null : (canBlur ? between(CONFIG.blur[depth]) : null);
  const startBottom = options.startBottom ?? null;

  if (canBlur) blurUsed += 1;
  if (depth === 'near' && options.countUsage !== false) nearUsed += 1;

  const node = document.createElement('span');
  node.className = `bubble bubble--${depth} bubble--${tone}${blur ? ' has-blur' : ''}`;
  node.setAttribute('aria-hidden', 'true');
  node.dataset.depth = depth;
  node.dataset.size = String(size);
  if (options.temporary) node.dataset.temporary = 'true';
  node.style.setProperty('--size', `${size}px`);
  node.style.setProperty('--x', `${fixed(x)}%`);
  node.style.setProperty('--dur', `${fixed(duration, 1)}s`);
  node.style.setProperty('--delay', `${fixed(delay, 1)}s`);
  node.style.setProperty('--sway', `${fixed(swayAmount, 1)}px`);
  node.style.setProperty('--sway-dur', `${fixed(swayDuration, 1)}s`);
  node.style.setProperty('--sway-delay', `${fixed(swayDelay, 1)}s`);
  node.style.setProperty('--breathe-dur', `${fixed(breatheDuration, 1)}s`);
  node.style.setProperty('--breathe-delay', `${fixed(breatheDelay, 1)}s`);
  node.style.setProperty('--glint-dur', `${fixed(glintDuration, 1)}s`);
  node.style.setProperty('--glint-delay', `${fixed(glintDelay, 1)}s`);
  node.style.setProperty('--op', String(opacity));
  node.style.setProperty('--drift', fixed(CONFIG.drift[depth] / CONFIG.pointer.range, 3));
  node.style.setProperty('--static-y', `${Math.round(random(8, 84))}vh`);
  if (blur) node.style.setProperty('--blur', `${fixed(blur, 1)}px`);
  if (startBottom !== null) node.style.bottom = `${fixed(startBottom, 1)}vh`;
  node.innerHTML = '<span class="bubble__float"><span class="bubble__core"></span></span>';

  return {
    node,
    meta: { size, depth, tone, duration, delay, opacity, temporary: Boolean(options.temporary) },
  };
}

function applySpeed() {
  if (!layer) return;
  const multiplier = CONFIG.speedMultiplier[settings.speed] * (waterScene ? CONFIG.waterSpeed : 1);
  layer.style.setProperty('--speed', fixed(multiplier, 3));
}

function scheduleCluster() {
  if (clusterTimer) clearTimeout(clusterTimer);
  clusterTimer = null;
  if (!layer || pausedNow() || reducedMotion()) return;
  clusterTimer = setTimeout(() => {
    clusterTimer = null;
    releaseCluster();
    scheduleCluster();
  }, between(CONFIG.cluster.minGap, CONFIG.cluster.maxGap) * 1000);
}

function releaseCluster() {
  const live = layer.querySelectorAll('.bubble').length;
  const capacity = CONFIG.maxTotal - live;
  if (capacity < CONFIG.cluster.min) return;
  const count = Math.min(Math.round(random(CONFIG.cluster.min, CONFIG.cluster.max)), capacity);
  const origin = random(8, 92);
  const duration = between(CONFIG.duration.cluster);
  const created = [];
  for (let index = 0; index < count; index += 1) {
    const record = makeBubble({
      size: Math.round(random(CONFIG.size.min, CONFIG.size.small * .5)),
      depth: 'far', tone: 'sage', blur: false, countUsage: false, allowYellow: false,
      duration, delay: -index * .24, x: clamp(origin + random(-CONFIG.cluster.spread, CONFIG.cluster.spread), 1, 99),
      temporary: true, sway: random(-8, 8), swayDuration: between(CONFIG.sway.duration),
    });
    record.node.classList.add('bubble--cluster');
    layer.append(record.node);
    records.push(record);
    created.push(record);
  }
  const lifetime = (duration / Math.max(CONFIG.waterSpeed, CONFIG.speedMultiplier[settings.speed])) * 1000 + 900;
  setTimeout(() => created.forEach(removeRecord), lifetime);
}

function removeRecord(record) {
  record.node.remove();
  const index = records.indexOf(record);
  if (index >= 0) records.splice(index, 1);
}

function applyState() {
  if (!layer) return;
  const isReduced = reducedMotion();
  const paused = pausedNow();
  layer.classList.toggle('paused', paused);
  layer.classList.toggle('is-static', isReduced && settings.enabled);
  document.documentElement.dataset.bubbles = settings.enabled ? 'on' : 'off';
  document.documentElement.dataset.bubblePop = settings.pop ? '1' : '0';
  document.documentElement.dataset.bubblePauseFocus = settings.pauseFocus ? '1' : '0';
  applySpeed();
  if (paused || isReduced) {
    if (clusterTimer) clearTimeout(clusterTimer);
    clusterTimer = null;
  } else {
    scheduleCluster();
  }
}

function rebuild() {
  if (!layer) return;
  if (clusterTimer) clearTimeout(clusterTimer);
  if (waveTimer) clearTimeout(waveTimer);
  clusterTimer = null;
  waveTimer = null;
  layer.replaceChildren();
  records = [];
  yellowUsed = 0;
  blurUsed = 0;
  nearUsed = 0;
  currentBucket = viewportBucket();
  if (settings.enabled) {
    const count = reducedMotion() ? CONFIG.staticCount : targetCount();
    const total = count;
    for (let index = 0; index < count; index += 1) {
      const record = makeBubble({ total, countUsage: true, allowYellow: true });
      records.push(record);
      layer.append(record.node);
    }
  }
  applyState();
}

function canReact() {
  return Boolean(layer) && settings.enabled && !reducedMotion() && !pausedNow();
}

function releaseTaskBubbles(x, y) {
  if (!canReact()) return;
  const capacity = CONFIG.maxTotal - layer.querySelectorAll('.bubble').length;
  const count = Math.min(CONFIG.reactive.taskCount, capacity);
  const startX = Number.isFinite(x) ? x : window.innerWidth / 2;
  const startY = Number.isFinite(y) ? y : window.innerHeight / 2;
  const created = [];
  for (let index = 0; index < count; index += 1) {
    const record = makeBubble({
      size: Math.round(random(CONFIG.size.min, CONFIG.size.small * .6)),
      depth: 'far', tone: 'sage', blur: false, countUsage: false, allowYellow: false,
      duration: between(CONFIG.duration.task), delay: -index * CONFIG.reactive.taskDelay,
      x: clamp((startX / window.innerWidth) * 100 + random(-4, 4), 1, 99),
      startBottom: clamp((1 - startY / window.innerHeight) * 100, 0, 100),
      temporary: true, sway: random(-10, 10), swayDuration: between(CONFIG.sway.duration),
    });
    layer.append(record.node);
    records.push(record);
    created.push(record);
  }
  setTimeout(() => created.forEach(removeRecord), CONFIG.duration.task[1] * 1000 + 600);
}

function boostNearestLarge() {
  if (!canReact()) return;
  const large = records.filter((record) => !record.meta.temporary && record.meta.size >= CONFIG.size.medium);
  if (!large.length) return;
  const centreX = window.innerWidth / 2;
  const centreY = window.innerHeight / 2;
  const distance = (record) => {
    const rect = record.node.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - centreX;
    const dy = rect.top + rect.height / 2 - centreY;
    return dx * dx + dy * dy;
  };
  const nearest = large.sort((a, b) => distance(a) - distance(b))[0];
  nearest.node.classList.add('is-boosted');
  setTimeout(() => {
    if (nearest.node.isConnected) nearest.node.classList.remove('is-boosted');
  }, CONFIG.reactive.focusBoost);
}

function perfectWave() {
  if (!canReact()) return;
  const permanent = records.filter((record) => !record.meta.temporary);
  const largeFirst = permanent.slice().sort((a, b) => b.meta.size - a.meta.size);
  const chosen = largeFirst.slice(0, CONFIG.reactive.waveCount);
  if (!chosen.length) return;
  chosen.forEach((record, index) => {
    record.node.style.setProperty('--wave-delay', `${fixed(index * CONFIG.reactive.waveGap)}s`);
    record.node.classList.add('is-wave');
  });
  if (waveTimer) clearTimeout(waveTimer);
  const tail = CONFIG.duration.wave + chosen.length * CONFIG.reactive.waveGap + 1;
  waveTimer = setTimeout(() => {
    chosen.forEach((record) => {
      if (!record.node.isConnected) return;
      record.node.classList.remove('is-wave');
      record.node.style.removeProperty('--wave-delay');
      record.meta.delay = -record.meta.duration;
      record.node.style.setProperty('--delay', `${fixed(record.meta.delay, 1)}s`);
    });
    waveTimer = null;
  }, tail * 1000 / Math.max(CONFIG.waterSpeed, CONFIG.speedMultiplier[settings.speed], .5));
}

function popBubble(record) {
  const rect = record.node.getBoundingClientRect();
  const centreX = rect.left + rect.width / 2;
  const centreY = rect.top + rect.height / 2;
  const ring = document.createElement('span');
  ring.className = 'bubble-ring';
  ring.setAttribute('aria-hidden', 'true');
  ring.style.setProperty('--ring-x', `${fixed(centreX, 1)}px`);
  ring.style.setProperty('--ring-y', `${fixed(centreY, 1)}px`);
  ring.style.setProperty('--ring-size', `${fixed(Math.max(rect.width, 18), 1)}px`);
  layer.append(ring);
  setTimeout(() => ring.remove(), 320);

  record.node.classList.add('is-popping');
  sound.play('pop');
  setTimeout(() => {
    if (!layer || !record.node.isConnected) return;
    const fresh = makeBubble({
      size: record.meta.size, depth: record.meta.depth, tone: record.meta.tone,
      duration: record.meta.duration, delay: 0, opacity: record.meta.opacity,
      x: clamp((centreX / window.innerWidth) * 100, 1, 99), blur: false,
      countUsage: false, allowYellow: false,
    });
    record.node.replaceWith(fresh.node);
    const index = records.indexOf(record);
    if (index >= 0) records[index] = fresh;
  }, CONFIG.reactive.respawn);
}

function handlePopClick(event) {
  if (!settings.pop || !canReact() || (event.clientX === 0 && event.clientY === 0)) return;
  const candidates = records.slice().reverse();
  const hit = candidates.find((record) => {
    const rect = record.node.getBoundingClientRect();
    const radius = rect.width / 2;
    if (radius < 3) return false;
    const dx = event.clientX - (rect.left + radius);
    const dy = event.clientY - (rect.top + radius);
    return dx * dx + dy * dy <= radius * radius;
  });
  if (hit) popBubble(hit);
}

function handlePointerMove(event) {
  if (!layer || !finePointer?.matches || !canReact()) return;
  const now = performance.now();
  if (now - lastPointerMove < 1000 / CONFIG.pointer.fps) return;
  lastPointerMove = now;
  const x = (event.clientX / window.innerWidth - .5) * 2;
  const y = (event.clientY / window.innerHeight - .5) * 2;
  layer.style.setProperty('--px', `${fixed(x * CONFIG.pointer.range, 1)}px`);
  layer.style.setProperty('--py', `${fixed(y * CONFIG.pointer.range, 1)}px`);
}

function handleSound(event) {
  const detail = event.detail || {};
  waterScene = Boolean(detail.playing && detail.engine?.layers?.some((entry) => entry.playing && CONFIG.waterScenes.includes(entry.id)));
  applySpeed();
}

function handleResize() {
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = null;
    const next = viewportBucket();
    if (next !== currentBucket) rebuild();
  }, 180);
}

function bindEvents() {
  document.addEventListener('visibilitychange', () => {
    hidden = document.hidden;
    applyState();
  });
  window.addEventListener('brainupgrade:focus', (event) => {
    focusRunning = Boolean(event.detail?.running);
    applyState();
  });
  window.addEventListener('brainupgrade:timer-finish', (event) => {
    if (event.detail?.phase === 'focus') boostNearestLarge();
  });
  window.addEventListener('brainupgrade:bubbles', (event) => {
    const detail = event.detail || {};
    if (detail.type === 'task') releaseTaskBubbles(detail.x, detail.y);
    if (detail.type === 'perfect') perfectWave();
  });
  window.addEventListener('brainupgrade:sound', handleSound);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  document.addEventListener('click', handlePopClick);
  window.addEventListener('resize', handleResize, { passive: true });
  reducedQuery?.addEventListener?.('change', rebuild);
}

export function initBubbles() {
  if (started) return;
  layer = document.querySelector(CONFIG.layerSelector);
  if (!layer) return;
  started = true;
  hidden = document.hidden;
  bindEvents();
  rebuild();
}

export function getBubbleSettings() {
  return { ...settings };
}

export function setBubbleSetting(key, value) {
  if (!(key in settings)) return getBubbleSettings();
  if (key === 'density') settings.density = CONFIG.densityCounts[value] ? value : settings.density;
  else if (key === 'speed') settings.speed = CONFIG.speedMultiplier[value] ? value : settings.speed;
  else settings[key] = Boolean(value);
  persist();
  if (key === 'density' || key === 'enabled') rebuild();
  else {
    applyState();
    if (key === 'speed') applySpeed();
  }
  return getBubbleSettings();
}

export function getBubbleDebug() {
  return {
    count: layer ? layer.querySelectorAll('.bubble').length : 0,
    permanent: records.filter((record) => !record.meta.temporary).length,
    temporary: records.filter((record) => record.meta.temporary).length,
    yellow: records.filter((record) => record.meta.tone === 'yellow').length,
    blurred: layer ? layer.querySelectorAll('.has-blur').length : 0,
    near: records.filter((record) => record.meta.depth === 'near').length,
    paused: Boolean(layer?.classList.contains('paused')),
    static: Boolean(layer?.classList.contains('is-static')),
    speed: layer ? Number(layer.style.getPropertyValue('--speed')) || 1 : 1,
    bucket: currentBucket,
    settings: getBubbleSettings(),
  };
}
