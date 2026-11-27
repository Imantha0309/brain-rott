// Generated, loopable ambience. All nodes belong to Web Audio; no JS draw loop.
const CHOICES = new Set(['rain', 'cafe', 'brown']);
const SECONDS = 2;
const CROSSFADE = 0.06;

function makeBuffer(ctx, choice) {
  const frames = Math.ceil(ctx.sampleRate * SECONDS);
  const fadeFrames = Math.ceil(ctx.sampleRate * CROSSFADE);
  const scratch = new Float32Array(frames + fadeFrames);
  let last = 0;

  for (let i = 0; i < scratch.length; i += 1) {
    const white = Math.random() * 2 - 1;
    if (choice === 'brown') {
      last = (last + 0.02 * white) / 1.02;
      scratch[i] = last * 3.5;
    } else if (choice === 'cafe') {
      last = (last + 0.06 * white) / 1.06;
      scratch[i] = last * 2.6 + white * 0.12;
    } else {
      scratch[i] = white * 0.7;
    }
  }

  for (let i = 0; i < fadeFrames; i += 1) {
    const ratio = i / fadeFrames;
    scratch[i] = scratch[i] * ratio + scratch[frames + i] * (1 - ratio);
  }

  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  buffer.copyToChannel(scratch.subarray(0, frames), 0);
  return buffer;
}

export function createAmbience(ctx, destination) {
  let current = null;
  let choice = 'none';

  function stop() {
    if (!current) return;
    const { source, gain, nodes } = current;
    const now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
    gain.gain.linearRampToValueAtTime(0.0001, now + SECONDS);
    source.stop(now + SECONDS + 0.05);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      nodes.forEach((node) => { try { node.disconnect(); } catch { /* already gone */ } });
    };
    current = null;
  }

  function start(nextChoice) {
    const wanted = CHOICES.has(nextChoice) ? nextChoice : 'none';
    stop();
    choice = wanted;
    if (wanted === 'none' || !ctx) return;

    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    const nodes = [filter];
    source.buffer = makeBuffer(ctx, wanted);
    source.loop = true;

    if (wanted === 'rain') {
      filter.type = 'bandpass';
      filter.frequency.value = 2400;
      filter.Q.value = 0.5;
    } else if (wanted === 'cafe') {
      filter.type = 'bandpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.6;
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 0.16;
      depth.gain.value = 0.08;
      lfo.connect(depth).connect(gain.gain);
      lfo.start();
      nodes.push(lfo, depth);
    } else {
      filter.type = 'lowpass';
      filter.frequency.value = 420;
    }

    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.28, ctx.currentTime + SECONDS);
    source.connect(filter).connect(gain).connect(destination);
    source.start();
    current = { source, gain, nodes };
  }

  return {
    start,
    stop,
    get choice() { return choice; },
    get playing() { return Boolean(current); },
  };
}
