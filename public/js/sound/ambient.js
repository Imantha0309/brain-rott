// Layered, generated ambience. Web Audio only: no timers drive audio samples,
// and no network requests are made unless the caller supplies an asset URL.
import { SCENES } from './scenes.js';

export { SCENES } from './scenes.js';

const MAX_LAYERS = 3;
const MAX_VOICES = 24;
const DEFAULT_FADE = 2;
const MASTER_LEVEL = 0.35;
const NOISE_SECONDS = 11;
const SEAM_SECONDS = 1;
const CHORD_SECONDS = 24;
const EVENTS = new Set(['change', 'sleep', 'stop']);
const SCENE_IDS = new Set(SCENES.map((scene) => scene.id));

// One set of crossfaded loop buffers per AudioContext, shared by every layer.
const noiseCache = new WeakMap();

function finite(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, finite(value, min)));
}

function between(min, max) {
  return min + Math.random() * (max - min);
}

function betweenInt(min, max) {
  return Math.floor(between(min, max + 1));
}

function owns(object, key) {
  return object !== null && typeof object === 'object'
    && Object.prototype.hasOwnProperty.call(object, key);
}

function generateNoise(ctx, kind) {
  const sampleRate = Math.max(8000, finite(ctx.sampleRate, 44100));
  const frames = Math.ceil(sampleRate * NOISE_SECONDS);
  const seam = Math.min(frames, Math.max(1, Math.ceil(sampleRate * SEAM_SECONDS)));
  const scratch = new Float32Array(frames + seam);

  // Standard pink (Paul Kellet) and brown (leaky integrator) noise.
  let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
  let brown = 0;

  for (let i = 0; i < scratch.length; i += 1) {
    const white = Math.random() * 2 - 1;
    let sample = white;
    if (kind === 'pink') {
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    } else if (kind === 'brown') {
      brown = (brown + 0.02 * white) / 1.02;
      sample = brown * 3.5;
    }
    scratch[i] = sample;
  }

  // The first second blends into the samples just past the loop point, so the
  // end of the loop flows into its beginning without a click.
  for (let i = 0; i < seam; i += 1) {
    const ratio = i / seam;
    scratch[i] = scratch[i] * ratio + scratch[frames + i] * (1 - ratio);
  }

  let peak = 0;
  for (let i = 0; i < frames; i += 1) peak = Math.max(peak, Math.abs(scratch[i]));
  const scale = peak > 0.000001 ? 0.9 / peak : 1;
  if (scale !== 1) {
    for (let i = 0; i < frames; i += 1) scratch[i] *= scale;
  }

  const buffer = ctx.createBuffer(1, frames, sampleRate);
  buffer.getChannelData(0).set(scratch.subarray(0, frames));
  return buffer;
}

function getNoise(ctx, kind) {
  if (!ctx || (typeof ctx !== 'object' && typeof ctx !== 'function')
    || typeof ctx.createBuffer !== 'function') return null;
  let cache = noiseCache.get(ctx);
  if (!cache) {
    cache = { white: undefined, pink: undefined, brown: undefined };
    noiseCache.set(ctx, cache);
  }
  if (cache[kind] === undefined) {
    try { cache[kind] = generateNoise(ctx, kind); } catch { cache[kind] = null; }
  }
  return cache[kind] || null;
}

export class Soundscape {
  constructor(context, destination, options = {}) {
    const settings = options && typeof options === 'object' ? options : {};
    const ctx = context && typeof context.createGain === 'function' ? context : null;

    this.context = ctx;
    this.destination = destination || null;
    this.assets = settings.assets && typeof settings.assets === 'object' ? settings.assets : null;
    this.reverbSend = settings.reverbSend && typeof settings.reverbSend.connect === 'function'
      ? settings.reverbSend : null;

    this.fade = Math.max(0, finite(settings.fade, DEFAULT_FADE));
    this.masterVolume = MASTER_LEVEL;
    this.master = null;
    if (ctx) {
      try {
        this.master = ctx.createGain();
        this.master.gain.value = MASTER_LEVEL;
        if (this.destination) this.master.connect(this.destination);
      } catch { this.master = null; }
    }

    this.layers = new Map();
    this.pending = new Set();
    this.voices = new Set();
    this.cleanupTimers = new Set();
    this.duckTimer = null;
    this.sleepTimer = null;
    this.sleepFadeTimer = null;
    this.sleepMinutes = 0;
    this.sleepFading = new Map();
    this.events = new Map();
    this.disposed = false;
  }

  // ---- events and state -------------------------------------------------

  on(event, handler) {
    if (!EVENTS.has(event) || typeof handler !== 'function') return this;
    if (!this.events.has(event)) this.events.set(event, new Set());
    this.events.get(event).add(handler);
    return this;
  }

  off(event, handler) {
    const handlers = this.events.get(event);
    if (handlers && typeof handler === 'function') handlers.delete(handler);
    return this;
  }

  _emit(event) {
    const handlers = this.events.get(event);
    if (!handlers || handlers.size === 0) return;
    let state = null;
    try { state = this.getState(); } catch { /* observers are optional */ }
    for (const handler of [...handlers]) {
      try { handler(state); } catch { /* observers are optional */ }
    }
  }

  getState() {
    const layers = [...this.layers.values()].map((layer) => ({
      id: layer.id,
      volume: layer.volume,
      playing: Boolean(layer.playing && !layer.stopped),
    }));
    return {
      layers,
      master: this.masterVolume,
      fade: this.fade,
      sleepMinutes: this.sleepMinutes,
      playing: layers.some((layer) => layer.playing),
      contextState: this.context && typeof this.context.state === 'string'
        ? this.context.state : 'unknown',
    };
  }

  // ---- small audio and timer helpers ------------------------------------

  _ramp(param, target, seconds) {
    if (!param) return;
    try {
      const now = this.context ? this.context.currentTime : 0;
      const current = Number.isFinite(param.value) ? param.value : 0;
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
      if (typeof param.setValueAtTime === 'function') param.setValueAtTime(current, now);
      if (seconds > 0 && typeof param.linearRampToValueAtTime === 'function') {
        param.linearRampToValueAtTime(target, now + seconds);
      } else if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(target, now);
      } else {
        param.value = target;
      }
    } catch {
      try { param.value = target; } catch { /* audio is optional */ }
    }
  }

  _node(layer, node) {
    layer.nodes.push(node);
    return node;
  }

  _gain(layer, value) {
    const gain = this._node(layer, this.context.createGain());
    gain.gain.value = value;
    return gain;
  }

  _filter(layer, type, frequency, q) {
    const filter = this._node(layer, this.context.createBiquadFilter());
    filter.type = type;
    if (Number.isFinite(frequency)) filter.frequency.value = frequency;
    if (Number.isFinite(q)) filter.Q.value = q;
    return filter;
  }

  _startSource(layer, source, ...args) {
    layer.sources.push(source);
    try { source.start(...args); } catch { /* already started or stopped */ }
    return source;
  }

  _noiseBed(layer, kind) {
    const buffer = getNoise(this.context, kind);
    if (!buffer) return null;
    const source = this._node(layer, this.context.createBufferSource());
    source.buffer = buffer;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = finite(buffer.duration, NOISE_SECONDS);
    const duration = Math.max(0.01, source.loopEnd);
    this._startSource(layer, source, this.context.currentTime, Math.random() * (duration - 0.01));
    return source;
  }

  _lfo(layer, frequency, depth, target, type = 'sine') {
    const oscillator = this._node(layer, this.context.createOscillator());
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    const amount = this._gain(layer, depth);
    oscillator.connect(amount);
    amount.connect(target);
    this._startSource(layer, oscillator);
    return oscillator;
  }

  _schedule(layer, fn, delayMs) {
    if (layer.stopped || this.disposed) return null;
    const id = setTimeout(() => {
      layer.timers.delete(id);
      if (layer.stopped || this.disposed) return;
      try { fn(); } catch { /* audio is optional */ }
    }, Math.max(0, finite(delayMs, 1000)));
    layer.timers.add(id);
    return id;
  }

  _every(layer, minMs, maxMs, fn) {
    const tick = () => {
      this._schedule(layer, () => {
        tick();
        try { fn(); } catch { /* audio is optional */ }
      }, between(minMs, maxMs));
    };
    tick();
  }

  _drift(layer, param, min, max) {
    if (!param || typeof param.linearRampToValueAtTime !== 'function') return;
    const step = () => {
      this._schedule(layer, () => {
        this._ramp(param, between(min, max), between(5, 15));
        step();
      }, between(5000, 15000));
    };
    step();
  }

  // One-shot voices are capped across all layers and clean themselves up.
  _voice(layer, until, build) {
    if (this.disposed || layer.stopped || this.voices.size >= MAX_VOICES) return null;
    const voice = {
      layer,
      nodes: [],
      sources: [],
      done: false,
      guard: null,
      out: layer.gain,
    };
    const finish = () => {
      if (voice.done) return;
      voice.done = true;
      this.voices.delete(voice);
      if (voice.guard !== null) {
        clearTimeout(voice.guard);
        layer.timers.delete(voice.guard);
      }
      for (const source of voice.sources) {
        try { source.onended = null; } catch { /* already gone */ }
      }
      for (const node of voice.sources.concat(voice.nodes)) {
        try { node.disconnect(); } catch { /* already gone */ }
      }
    };
    voice.finish = finish;
    voice.node = (node) => { voice.nodes.push(node); return node; };
    voice.source = (source) => {
      voice.sources.push(source);
      source.onended = finish;
      return source;
    };
    this.voices.add(voice);
    try { build(voice); } catch { finish(); return null; }
    const remaining = Math.max(0.1, finite(until, this.context.currentTime + 1)
      - this.context.currentTime + 0.5);
    voice.guard = setTimeout(finish, remaining * 1000);
    layer.timers.add(voice.guard);
    if (voice.done) {
      clearTimeout(voice.guard);
      layer.timers.delete(voice.guard);
    }
    return voice;
  }

  _grain(layer, {
    kind = 'white', filter = 'bandpass', frequency = 2000, q = 1,
    duration = 0.05, volume = 0.05, delay = 0, attack = 0.005,
  } = {}) {
    const ctx = this.context;
    const buffer = getNoise(ctx, kind);
    if (!buffer) return null;
    const at = ctx.currentTime + Math.max(0, delay);
    const end = at + duration;
    return this._voice(layer, end + 0.2, (voice) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const biquad = voice.node(ctx.createBiquadFilter());
      biquad.type = filter;
      biquad.frequency.value = frequency;
      biquad.Q.value = q;
      const gain = voice.node(ctx.createGain());
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, volume), at + Math.min(attack, duration / 2));
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      source.connect(biquad);
      biquad.connect(gain);
      gain.connect(voice.out);
      voice.source(source);
      const span = Math.max(0.01, finite(buffer.duration, NOISE_SECONDS) - duration - 0.1);
      source.start(at, Math.random() * span, duration + 0.02);
    });
  }

  _tone(layer, {
    frequency, endFrequency, duration = 0.2, type = 'sine', volume = 0.05,
    delay = 0, attack = 0.005, detune = 0, filter = null, filterFrequency = 0,
  } = {}) {
    const ctx = this.context;
    if (!Number.isFinite(frequency) || frequency <= 0) return null;
    const at = ctx.currentTime + Math.max(0, delay);
    const end = at + duration;
    return this._voice(layer, end + 0.2, (voice) => {
      const oscillator = ctx.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, at);
      oscillator.detune.setValueAtTime(detune, at);
      if (Number.isFinite(endFrequency) && endFrequency > 0) {
        oscillator.frequency.exponentialRampToValueAtTime(endFrequency, end);
      }
      let tail = oscillator;
      if (filter) {
        const biquad = voice.node(ctx.createBiquadFilter());
        biquad.type = filter;
        biquad.frequency.value = filterFrequency || frequency;
        tail.connect(biquad);
        tail = biquad;
      }
      const gain = voice.node(ctx.createGain());
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(Math.max(0.0001, volume), at + Math.min(attack, duration / 2));
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      tail.connect(gain);
      gain.connect(voice.out);
      voice.source(oscillator);
      oscillator.start(at);
      oscillator.stop(end + 0.03);
    });
  }

  _clearLayerTimers(layer) {
    for (const id of layer.timers) clearTimeout(id);
    layer.timers.clear();
    for (const voice of [...this.voices]) {
      if (voice.layer === layer) voice.finish();
    }
  }

  _destroyLayer(layer) {
    if (layer.destroyed) return;
    layer.destroyed = true;
    layer.stopped = true;
    this._clearLayerTimers(layer);
    for (const source of layer.sources) {
      try { source.onended = null; } catch { /* already gone */ }
      try { source.stop(); } catch { /* already stopped */ }
    }
    for (const node of layer.nodes.concat([layer.gain])) {
      try { node.disconnect(); } catch { /* already gone */ }
    }
  }

  _scheduleCleanup(layer, delay) {
    this.pending.add(layer);
    const timer = setTimeout(() => {
      this.cleanupTimers.delete(timer);
      this.pending.delete(layer);
      this._destroyLayer(layer);
    }, (Math.max(0, delay) + 0.05) * 1000);
    this.cleanupTimers.add(timer);
  }

  // ---- asset support ----------------------------------------------------

  async _loadAsset(layer, url) {
    if (typeof fetch !== 'function' || !this.context
      || typeof this.context.decodeAudioData !== 'function') return false;
    const response = await fetch(url);
    if (!response || response.ok === false) return false;
    const data = await response.arrayBuffer();
    if (!data || layer.destroyed) return false;
    const decoded = await new Promise((resolve, reject) => {
      let settled = false;
      const done = (value) => { if (!settled) { settled = true; resolve(value); } };
      const failed = (error) => { if (!settled) { settled = true; reject(error); } };
      try {
        const result = this.context.decodeAudioData(data, done, failed);
        if (result && typeof result.then === 'function') result.then(done, failed);
      } catch (error) { failed(error); }
    });
    if (!decoded || layer.destroyed) return false;
    const source = this.context.createBufferSource();
    source.buffer = decoded;
    source.loop = true;
    source.loopStart = 0;
    source.loopEnd = finite(decoded.duration, NOISE_SECONDS);
    source.connect(layer.gain);
    layer.nodes.push(source);
    layer.sources.push(source);
    source.start(this.context.currentTime);
    return true;
  }

  // ---- layer API --------------------------------------------------------

  async addLayer(id, { volume = 1, fade } = {}) {
    if (this.disposed || !this.context || !this.master || !SCENE_IDS.has(id)) return false;
    const existing = this.layers.get(id);
    if (existing && !existing.stopped) {
      this.setLayerVolume(id, volume, { fade });
      return true;
    }
    if (this.layers.size >= MAX_LAYERS) return false;

    const target = clamp(volume, 0, 1);
    const duration = Math.max(0, finite(fade, this.fade));
    let layer;
    try {
      const gain = this.context.createGain();
      layer = {
        id, gain, volume: target, playing: true, stopped: false, destroyed: false,
        sources: [], nodes: [], timers: new Set(),
      };
      const now = this.context.currentTime;
      gain.gain.setValueAtTime(0, now);
      if (duration > 0 && typeof gain.gain.linearRampToValueAtTime === 'function') {
        gain.gain.linearRampToValueAtTime(target, now + duration);
      } else {
        gain.gain.setValueAtTime(target, now);
      }
      gain.connect(this.master);
    } catch { return false; }

    this.layers.set(id, layer);
    this._emit('change');

    let loaded = false;
    const url = owns(this.assets, id) ? this.assets[id] : null;
    if (typeof url === 'string' && url) {
      try { loaded = Boolean(await this._loadAsset(layer, url)); } catch { loaded = false; }
    }
    if (this.disposed || layer.stopped || this.layers.get(id) !== layer) {
      this._destroyLayer(layer);
      return false;
    }
    if (!loaded) {
      try { this._buildScene(layer, id); } catch { /* leave the layer silent */ }
    }
    return true;
  }

  removeLayer(id, { fade } = {}) {
    const layer = this.layers.get(id);
    if (!layer || layer.stopped || this.disposed) return false;
    layer.playing = false;
    layer.stopped = true;
    this.layers.delete(id);
    this.sleepFading.delete(id);
    this._clearLayerTimers(layer);
    const duration = Math.max(0, finite(fade, this.fade));
    this._ramp(layer.gain.gain, 0, duration);
    this._scheduleCleanup(layer, duration);
    this._emit('change');
    return true;
  }

  setLayerVolume(id, volume, { fade } = {}) {
    const layer = this.layers.get(id);
    if (!layer || layer.stopped || this.disposed) return false;
    layer.volume = clamp(volume, 0, 1);
    this._ramp(layer.gain.gain, layer.volume, Math.max(0, finite(fade, this.fade)));
    this._emit('change');
    return true;
  }

  setLayers(desired, { fade } = {}) {
    if (this.disposed) return false;
    const wanted = new Map();
    if (Array.isArray(desired)) {
      for (const entry of desired.slice(0, MAX_LAYERS)) {
        if (!entry || typeof entry !== 'object') continue;
        if (!SCENE_IDS.has(entry.id) || wanted.has(entry.id)) continue;
        wanted.set(entry.id, clamp(entry.volume ?? 1, 0, 1));
      }
    }
    for (const id of [...this.layers.keys()]) {
      if (!wanted.has(id)) this.removeLayer(id, { fade });
    }
    const tasks = [];
    for (const [id, volume] of wanted) {
      if (this.layers.has(id)) {
        tasks.push(Promise.resolve(this.setLayerVolume(id, volume, { fade })));
      } else {
        tasks.push(Promise.resolve(this.addLayer(id, { volume, fade })));
      }
    }
    this._emit('change');
    return Promise.all(tasks).then(() => true, () => true);
  }

  // ---- master, ducking, sleep, shutdown ---------------------------------

  setMasterVolume(value, { fade } = {}) {
    this.masterVolume = clamp(value, 0, 1);
    if (this.master && !this.disposed) {
      this._ramp(this.master.gain, this.masterVolume, Math.max(0, finite(fade, 0.05)));
    }
    this._emit('change');
    return this.masterVolume;
  }

  setFade(seconds) {
    if (Number.isFinite(Number(seconds))) this.fade = clamp(seconds, 1, 3);
    this._emit('change');
    return this.fade;
  }

  duck({ amount = 0.7, duration = 1.5 } = {}) {
    if (this.disposed || !this.master || !this.context) return this;
    if (this.duckTimer) {
      clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
    const target = this.masterVolume * clamp(amount, 0, 1);
    const hold = Math.max(0, finite(duration, 1.5));
    try {
      const now = this.context.currentTime;
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setValueAtTime(Number.isFinite(this.master.gain.value)
        ? this.master.gain.value : this.masterVolume, now);
      this.master.gain.linearRampToValueAtTime(target, now + 0.06);
    } catch { /* audio is optional */ }
    this.duckTimer = setTimeout(() => {
      this.duckTimer = null;
      if (!this.disposed && this.master) this._ramp(this.master.gain, this.masterVolume, 0.25);
    }, (hold + 0.06) * 1000);
    return this;
  }

  _cancelSleep() {
    this.sleepMinutes = 0;
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    if (this.sleepFadeTimer) {
      clearTimeout(this.sleepFadeTimer);
      this.sleepFadeTimer = null;
    }
    for (const id of this.sleepFading.keys()) {
      const layer = this.layers.get(id);
      if (layer && !layer.stopped) this._ramp(layer.gain.gain, layer.volume, this.fade);
    }
    this.sleepFading.clear();
  }

  setSleepTimer(minutes) {
    const value = Number(minutes);
    if (this.disposed || ![0, 15, 30, 60].includes(value)) return false;
    this._cancelSleep();
    this.sleepMinutes = value;
    if (value > 0) {
      const total = value * 60 * 1000;
      this.sleepFadeTimer = setTimeout(() => {
        this.sleepFadeTimer = null;
        for (const layer of this.layers.values()) {
          this.sleepFading.set(layer.id, layer.volume);
          this._ramp(layer.gain.gain, 0, 30);
        }
      }, Math.max(0, total - 30000));
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.sleepMinutes = 0;
        this.sleepFading.clear();
        this.stopAll();
        this._emit('sleep');
        this._emit('change');
      }, total);
    }
    this._emit('change');
    return true;
  }

  stopAll({ fade } = {}) {
    if (this.disposed) return false;
    this._cancelSleep();
    for (const id of [...this.layers.keys()]) this.removeLayer(id, { fade });
    this._emit('stop');
    return true;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._cancelSleep();
    if (this.duckTimer) {
      clearTimeout(this.duckTimer);
      this.duckTimer = null;
    }
    for (const timer of this.cleanupTimers) clearTimeout(timer);
    this.cleanupTimers.clear();
    for (const layer of [...this.layers.values(), ...this.pending]) this._destroyLayer(layer);
    for (const voice of [...this.voices]) voice.finish();
    this.layers.clear();
    this.pending.clear();
    try { if (this.master) this.master.disconnect(); } catch { /* already gone */ }
    this.events.clear();
  }

  // ---- scene recipes ----------------------------------------------------

  _buildScene(layer, id) {
    switch (id) {
      case 'rain': return this._sceneRain(layer);
      case 'storm': return this._sceneStorm(layer);
      case 'forest': return this._sceneForest(layer);
      case 'ocean': return this._sceneOcean(layer);
      case 'fireplace': return this._sceneFireplace(layer);
      case 'cafe': return this._sceneCafe(layer);
      case 'crickets': return this._sceneCrickets(layer);
      case 'wind': return this._sceneWind(layer);
      case 'brown': return this._sceneBrown(layer);
      case 'pink': return this._scenePink(layer);
      case 'pad': return this._scenePad(layer);
      case 'bowls': return this._sceneBowls(layer);
      case 'focus-tone': return this._sceneFocusTone(layer);
      case 'sanctuary': return this._sceneSanctuary(layer);
      default: return undefined;
    }
  }

  _sceneRain(layer) {
    const hiss = this._filter(layer, 'highpass', 1000, 0.7);
    const hissGain = this._gain(layer, 0.13);
    hiss.connect(hissGain);
    hissGain.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(hiss);

    const rumble = this._filter(layer, 'lowpass', 180, 0.7);
    const rumbleGain = this._gain(layer, 0.05);
    rumble.connect(rumbleGain);
    rumbleGain.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(rumble);

    this._drift(layer, hiss.frequency, 850, 1600);
    this._drift(layer, hissGain.gain, 0.1, 0.17);

    // Roughly 20-60 short grains per second, emitted in small batches.
    this._every(layer, 300, 300, () => {
      const count = betweenInt(6, 18);
      for (let i = 0; i < count; i += 1) {
        this._grain(layer, {
          filter: 'highpass', frequency: between(1200, 5000), q: 0.7,
          duration: between(0.02, 0.06), volume: between(0.015, 0.045),
          delay: between(0, 0.3),
        });
      }
    });
  }

  _sceneStorm(layer) {
    const rain = this._filter(layer, 'highpass', 800, 0.7);
    const rainGain = this._gain(layer, 0.2);
    rain.connect(rainGain);
    rainGain.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(rain);

    const spray = this._filter(layer, 'highpass', 2200, 0.6);
    const sprayGain = this._gain(layer, 0.06);
    spray.connect(sprayGain);
    sprayGain.connect(layer.gain);
    this._noiseBed(layer, 'white').connect(spray);

    const rumble = this._filter(layer, 'lowpass', 200, 0.7);
    const rumbleGain = this._gain(layer, 0.07);
    rumble.connect(rumbleGain);
    rumbleGain.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(rumble);

    this._drift(layer, rain.frequency, 650, 1400);
    this._drift(layer, rainGain.gain, 0.16, 0.24);

    this._every(layer, 200, 200, () => {
      const count = betweenInt(8, 20);
      for (let i = 0; i < count; i += 1) {
        this._grain(layer, {
          filter: 'highpass', frequency: between(1000, 5500), q: 0.7,
          duration: between(0.02, 0.07), volume: between(0.02, 0.06),
          delay: between(0, 0.2),
        });
      }
    });
    this._every(layer, 25000, 70000, () => this._thunder(layer));
  }

  _thunder(layer) {
    const ctx = this.context;
    const buffer = getNoise(ctx, 'brown');
    if (!buffer) return;
    const at = ctx.currentTime + between(0, 0.4);
    const duration = between(4, 8);
    const peak = between(0.12, 0.25);
    this._voice(layer, at + duration + 0.2, (voice) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const filter = voice.node(ctx.createBiquadFilter());
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(between(180, 320), at);
      filter.frequency.exponentialRampToValueAtTime(90, at + duration);
      const gain = voice.node(ctx.createGain());
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(peak, at + between(0.6, 1.5));
      gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(voice.out);
      voice.source(source);
      const span = Math.max(0.01, finite(buffer.duration, NOISE_SECONDS) - duration - 0.2);
      source.start(at, Math.random() * span, duration + 0.05);
    });
  }

  _sceneForest(layer) {
    const wind = this._filter(layer, 'bandpass', 500, 0.8);
    const windGain = this._gain(layer, 0.06);
    wind.connect(windGain);
    windGain.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(wind);
    this._drift(layer, wind.frequency, 300, 900);
    this._drift(layer, windGain.gain, 0.03, 0.09);

    this._every(layer, 4000, 14000, () => this._bird(layer));
  }

  _bird(layer) {
    const pattern = betweenInt(0, 2);
    const count = pattern === 2 ? 3 : 2;
    for (let i = 0; i < count; i += 1) {
      const start = pattern === 1 ? between(3200, 4000) : between(2000, 3400);
      const end = pattern === 1 ? between(2100, 3000) : between(3600, 5000);
      this._tone(layer, {
        frequency: start,
        endFrequency: end,
        duration: between(0.06, 0.16),
        volume: between(0.015, 0.035),
        delay: i * between(0.08, 0.2),
        filter: 'lowpass',
        filterFrequency: 6000,
      });
    }
  }

  _sceneOcean(layer) {
    const surf = this._filter(layer, 'lowpass', 500, 0.7);
    const surfGain = this._gain(layer, 0.18);
    surf.connect(surfGain);
    surfGain.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(surf);
    this._lfo(layer, 0.09, 180, surf.frequency);
    this._lfo(layer, 0.07, 0.06, surfGain.gain);
    this._drift(layer, surfGain.gain, 0.12, 0.22);

    const foam = this._filter(layer, 'bandpass', 700, 0.6);
    const waveGain = this._gain(layer, 0);
    foam.connect(waveGain);
    waveGain.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(foam);

    this._every(layer, 8000, 12000, () => {
      try {
        const now = this.context.currentTime;
        const rise = between(1.5, 3);
        const fall = between(3, 5);
        const peak = between(0.06, 0.12);
        const param = waveGain.gain;
        param.cancelScheduledValues(now);
        param.setValueAtTime(Number.isFinite(param.value) ? param.value : 0, now);
        param.linearRampToValueAtTime(peak, now + rise);
        param.linearRampToValueAtTime(0, now + rise + fall);
      } catch { /* audio is optional */ }
    });
  }

  _sceneFireplace(layer) {
    const bed = this._filter(layer, 'lowpass', 300, 0.7);
    const bedGain = this._gain(layer, 0.08);
    bed.connect(bedGain);
    bedGain.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(bed);
    this._drift(layer, bed.frequency, 200, 400);

    // Three to fifteen crackle clusters per second, a few grains each.
    this._every(layer, 70, 330, () => {
      const count = betweenInt(1, 4);
      for (let i = 0; i < count; i += 1) {
        this._grain(layer, {
          filter: 'bandpass', frequency: between(1000, 4000), q: between(1, 3),
          duration: between(0.01, 0.05), volume: between(0.03, 0.09),
          delay: between(0, 0.25), attack: 0.002,
        });
      }
    });
  }

  _sceneCafe(layer) {
    const voices = this._filter(layer, 'bandpass', 500, 0.6);
    const murmur = this._gain(layer, 0.17);
    voices.connect(murmur);
    murmur.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(voices);
    this._lfo(layer, 0.07, 0.05, murmur.gain);
    this._lfo(layer, 0.13, 0.035, murmur.gain);
    this._lfo(layer, 0.21, 0.02, murmur.gain);
    this._drift(layer, voices.frequency, 250, 750);

    this._every(layer, 12000, 40000, () => {
      const count = betweenInt(1, 3);
      for (let i = 0; i < count; i += 1) {
        const frequency = between(1400, 2600);
        this._tone(layer, {
          frequency, duration: between(0.12, 0.25), volume: between(0.012, 0.03),
          delay: i * between(0.1, 0.25), attack: 0.004,
        });
      }
      this._grain(layer, {
        filter: 'highpass', frequency: 3000, duration: 0.03,
        volume: 0.012, delay: 0.02,
      });
    });
  }

  _sceneCrickets(layer) {
    const air = this._filter(layer, 'lowpass', 900, 0.7);
    const airGain = this._gain(layer, 0.035);
    air.connect(airGain);
    airGain.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(air);

    const group = this._gain(layer, 0);
    group.connect(layer.gain);
    const bases = [4200, 4550, 4850];
    for (let i = 0; i < bases.length; i += 1) {
      const oscillator = this._node(layer, this.context.createOscillator());
      oscillator.type = 'sine';
      oscillator.frequency.value = bases[i] + between(-40, 40);
      oscillator.detune.value = between(-12, 12);
      const level = this._gain(layer, 0.012);
      const chirp = this._gain(layer, 0.5);
      oscillator.connect(level);
      level.connect(chirp);
      chirp.connect(group);
      this._lfo(layer, between(25, 35), 0.5, chirp.gain);
      this._startSource(layer, oscillator);
    }

    this._every(layer, 700, 1500, () => {
      try {
        const now = this.context.currentTime;
        const param = group.gain;
        param.cancelScheduledValues(now);
        param.setValueAtTime(Number.isFinite(param.value) ? param.value : 0, now);
        param.linearRampToValueAtTime(1, now + 0.08);
        param.linearRampToValueAtTime(0, now + between(0.45, 0.95));
      } catch { /* audio is optional */ }
    });
  }

  _sceneWind(layer) {
    const band = this._filter(layer, 'bandpass', 600, 1.2);
    const body = this._gain(layer, 0.12);
    band.connect(body);
    body.connect(layer.gain);
    this._noiseBed(layer, 'white').connect(band);
    this._lfo(layer, 0.06, 300, band.frequency);
    this._lfo(layer, 0.037, 0.6, band.Q);
    this._lfo(layer, 0.09, 0.04, body.gain);
    this._drift(layer, band.frequency, 350, 1100);
    this._drift(layer, body.gain, 0.07, 0.16);

    const low = this._filter(layer, 'lowpass', 220, 0.7);
    const lowGain = this._gain(layer, 0.04);
    low.connect(lowGain);
    lowGain.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(low);
  }

  _sceneBrown(layer) {
    const tone = this._filter(layer, 'lowpass', 6000, 0.7);
    const level = this._gain(layer, 0.5);
    tone.connect(level);
    level.connect(layer.gain);
    this._noiseBed(layer, 'brown').connect(tone);
  }

  _scenePink(layer) {
    const level = this._gain(layer, 0.45);
    level.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(level);
  }

  _scenePad(layer) {
    const chords = [
      [261.63, 329.63, 392.00, 493.88], // Cmaj7
      [220.00, 261.63, 329.63, 392.00], // Am7
      [174.61, 220.00, 261.63, 329.63], // Fmaj7
      [196.00, 246.94, 293.66, 329.63], // G6
    ];
    const filter = this._filter(layer, 'lowpass', 900, 0.7);
    const padGain = this._gain(layer, 0.18);
    filter.connect(padGain);
    padGain.connect(layer.gain);
    if (this.reverbSend) {
      const send = this._gain(layer, 0.25);
      filter.connect(send);
      try { send.connect(this.reverbSend); } catch { /* send is optional */ }
    }

    const oscillators = chords[0].map((frequency, index) => {
      const oscillator = this._node(layer, this.context.createOscillator());
      oscillator.type = index % 2 === 0 ? 'sine' : 'triangle';
      oscillator.frequency.value = frequency;
      oscillator.detune.value = between(-8, 8);
      const level = this._gain(layer, oscillator.type === 'sine' ? 0.04 : 0.025);
      oscillator.connect(level);
      level.connect(filter);
      this._startSource(layer, oscillator);
      return oscillator;
    });

    this._lfo(layer, 0.03, 120, filter.frequency);
    this._drift(layer, filter.frequency, 600, 900);

    let chord = 0;
    this._every(layer, CHORD_SECONDS * 1000, CHORD_SECONDS * 1000, () => {
      chord = (chord + 1) % chords.length;
      const now = this.context.currentTime;
      oscillators.forEach((oscillator, index) => {
        try {
          oscillator.frequency.cancelScheduledValues(now);
          oscillator.frequency.setValueAtTime(
            Number.isFinite(oscillator.frequency.value) ? oscillator.frequency.value : chords[chord][index],
            now,
          );
          oscillator.frequency.exponentialRampToValueAtTime(chords[chord][index], now + 3.5);
        } catch { /* audio is optional */ }
      });
    });
  }

  // A calm, cinematic bed: warm choir-like chords over a soft airy floor with
  // sparse high shimmers. Entirely synthesised, with no external audio.
  _sceneSanctuary(layer) {
    const chords = [
      [130.81, 196.00, 261.63, 329.63, 392.00],
      [110.00, 164.81, 220.00, 277.18, 329.63],
      [98.00, 146.83, 196.00, 246.94, 293.66],
      [87.31, 130.81, 174.61, 220.00, 261.63],
    ];
    const air = this._filter(layer, 'lowpass', 640, 0.6);
    const airGain = this._gain(layer, 0.07);
    air.connect(airGain);
    airGain.connect(layer.gain);
    const airBed = this._noiseBed(layer, 'pink');
    if (airBed) airBed.connect(air);

    const choir = this._filter(layer, 'lowpass', 1100, 0.7);
    const choirGain = this._gain(layer, 0.16);
    choir.connect(choirGain);
    choirGain.connect(layer.gain);
    if (this.reverbSend) {
      const send = this._gain(layer, 0.28);
      choir.connect(send);
      try { send.connect(this.reverbSend); } catch { /* send is optional */ }
    }

    const voices = chords[0].map((frequency, index) => {
      const oscillator = this._node(layer, this.context.createOscillator());
      oscillator.type = index === 0 || index === 4 ? 'sine' : 'triangle';
      oscillator.frequency.value = frequency;
      oscillator.detune.value = between(-6, 6);
      const level = this._gain(layer, index === 0 ? 0.026 : 0.018);
      oscillator.connect(level);
      level.connect(choir);
      this._startSource(layer, oscillator);
      return oscillator;
    });

    this._lfo(layer, 0.024, 180, choir.frequency);
    this._drift(layer, choir.frequency, 780, 1250);
    this._drift(layer, airGain.gain, 0.05, 0.085);

    let chord = 0;
    this._every(layer, 32000, 44000, () => {
      chord = (chord + 1) % chords.length;
      const now = this.context.currentTime;
      voices.forEach((oscillator, index) => {
        try {
          oscillator.frequency.cancelScheduledValues(now);
          oscillator.frequency.setValueAtTime(
            Number.isFinite(oscillator.frequency.value) ? oscillator.frequency.value : chords[chord][index],
            now,
          );
          oscillator.frequency.exponentialRampToValueAtTime(chords[chord][index], now + 5);
        } catch { /* audio is optional */ }
      });
    });

    const shimmerNotes = [523.25, 587.33, 659.25, 783.99, 880.00];
    this._every(layer, 14000, 28000, () => {
      this._tone(layer, {
        frequency: shimmerNotes[betweenInt(0, shimmerNotes.length - 1)],
        duration: between(4.5, 7.5),
        volume: between(0.01, 0.018),
        attack: between(0.8, 1.6),
        detune: between(-5, 5),
        filter: 'lowpass',
        filterFrequency: 3200,
      });
    });
  }

  _sceneBowls(layer) {
    const drone = this._filter(layer, 'lowpass', 400, 0.7);
    const droneGain = this._gain(layer, 0.3);
    drone.connect(droneGain);
    droneGain.connect(layer.gain);
    [110, 164.81].forEach((frequency) => {
      const oscillator = this._node(layer, this.context.createOscillator());
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      const level = this._gain(layer, 0.012);
      oscillator.connect(level);
      level.connect(drone);
      this._startSource(layer, oscillator);
    });

    this._every(layer, 10000, 25000, () => this._bowlStrike(layer));
  }

  _bowlStrike(layer) {
    const base = between(180, 330);
    const partials = [
      [1, 0.05], [1.003, 0.03], [2.01, 0.022], [2.78, 0.014], [4.07, 0.008],
    ];
    for (const [ratio, volume] of partials) {
      this._tone(layer, {
        frequency: base * ratio,
        duration: 6,
        volume,
        attack: 0.01,
        detune: between(-4, 4),
        filter: 'lowpass',
        filterFrequency: 5000,
      });
    }
  }

  _sceneFocusTone(layer) {
    const filter = this._filter(layer, 'lowpass', 1200, 0.7);
    const level = this._gain(layer, 0.06);
    filter.connect(level);
    level.connect(layer.gain);
    this._noiseBed(layer, 'pink').connect(filter);
    this._lfo(layer, 40, 0.025, level.gain);

    const tone = this._node(layer, this.context.createOscillator());
    tone.type = 'sine';
    tone.frequency.value = 40;
    const toneGain = this._gain(layer, 0.0015);
    tone.connect(toneGain);
    toneGain.connect(layer.gain);
    this._startSource(layer, tone);
  }
}
