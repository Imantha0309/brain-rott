// Short Web Audio effects. No files, no external URLs, no thrown errors.
function envelope(ctx, gain, at, duration, peak, attack = 0.008) {
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0001, peak), at + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
}

function tone(ctx, destination, {
  frequency, endFrequency, duration, type = 'sine', volume = 0.08, delay = 0, detune = 0, glide = 0,
}) {
  const at = ctx.currentTime + delay;
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.detune.setValueAtTime(detune, at);
  oscillator.frequency.setValueAtTime(frequency, at);
  if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, at + (glide > 0 ? Math.min(glide, duration) : duration));
  envelope(ctx, gain, at, duration, volume);
  oscillator.connect(gain).connect(destination);
  oscillator.start(at);
  oscillator.stop(at + duration + 0.03);
}

function noise(ctx, destination, {
  duration, volume = 0.05, filter = 'lowpass', frequency = 1200,
  endFrequency, q = 1, delay = 0,
}) {
  const at = ctx.currentTime + delay;
  const frames = Math.max(1, Math.ceil(ctx.sampleRate * duration));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) samples[i] = Math.random() * 2 - 1;

  const source = ctx.createBufferSource();
  const biquad = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  source.buffer = buffer;
  biquad.type = filter;
  biquad.Q.value = q;
  biquad.frequency.setValueAtTime(frequency, at);
  if (endFrequency) biquad.frequency.exponentialRampToValueAtTime(endFrequency, at + duration);
  envelope(ctx, gain, at, duration, volume, 0.005);
  source.connect(biquad).connect(gain).connect(destination);
  source.start(at);
  source.stop(at + duration + 0.03);
}

export function createSynth(ctx, destination) {
  const make = (fn) => (options = {}) => {
    const volume = Number.isFinite(options.volume) ? Math.max(0, options.volume) : 1;
    const rate = Number.isFinite(options.rate) ? Math.max(0.5, options.rate) : 1;
    const detune = (rate - 1) * 1200;
    const scaled = { volume, rate, detune };
    try { fn(ctx, destination, scaled); } catch { /* audio is optional */ }
  };

  return {
    hover: make((c, out, o) => tone(c, out, {
      frequency: 1480 * o.rate, duration: 0.02, type: 'triangle', volume: 0.022 * o.volume, detune: o.detune,
    })),
    click: make((c, out, o) => {
      noise(c, out, { duration: 0.018, volume: 0.045 * o.volume, filter: 'highpass', frequency: 900 * o.rate });
      tone(c, out, { frequency: 190 * o.rate, duration: 0.03, volume: 0.04 * o.volume, detune: o.detune });
    }),
    nav: make((c, out, o) => {
      tone(c, out, { frequency: 140 * o.rate, endFrequency: 220 * o.rate, duration: 0.09, volume: 0.075 * o.volume, detune: o.detune });
      noise(c, out, { duration: 0.03, volume: 0.03 * o.volume, filter: 'lowpass', frequency: 420 * o.rate });
    }),
    'toggle-on': make((c, out, o) => {
      tone(c, out, { frequency: 440 * o.rate, duration: 0.06, volume: 0.05 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 660 * o.rate, duration: 0.09, volume: 0.05 * o.volume, delay: 0.05, detune: o.detune });
    }),
    'toggle-off': make((c, out, o) => {
      tone(c, out, { frequency: 660 * o.rate, duration: 0.06, volume: 0.05 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 440 * o.rate, duration: 0.09, volume: 0.05 * o.volume, delay: 0.05, detune: o.detune });
    }),
    tick: make((c, out, o) => {
      noise(c, out, { duration: 0.018, volume: 0.05 * o.volume, filter: 'highpass', frequency: 1800 * o.rate });
      tone(c, out, { frequency: 900 * o.rate, endFrequency: 1200 * o.rate, duration: 0.035, type: 'triangle', volume: 0.05 * o.volume, detune: o.detune });
    }),
    untick: make((c, out, o) => {
      noise(c, out, { duration: 0.02, volume: 0.035 * o.volume, filter: 'lowpass', frequency: 700 * o.rate });
      tone(c, out, { frequency: 420 * o.rate, endFrequency: 340 * o.rate, duration: 0.05, volume: 0.04 * o.volume, detune: o.detune });
    }),
    complete: make((c, out, o) => {
      tone(c, out, { frequency: 660 * o.rate, duration: 0.14, volume: 0.06 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 880 * o.rate, duration: 0.18, volume: 0.05 * o.volume, delay: 0.09, detune: o.detune });
    }),
    loaded: make((c, out, o) => {
      [659, 880, 1175].forEach((frequency, index) => {
        tone(c, out, {
          frequency: frequency * o.rate, duration: 0.34, volume: 0.026 * o.volume,
          delay: index * 0.075, detune: o.detune,
        });
      });
      noise(c, out, { duration: 0.3, volume: 0.012 * o.volume, filter: 'highpass', frequency: 3400 * o.rate });
    }),
    'perfect-day': make((c, out, o) => {
      [523, 659, 784, 1047].forEach((frequency, index) => {
        tone(c, out, {
          frequency: frequency * o.rate, duration: 0.3, volume: 0.055 * o.volume, delay: index * 0.11, detune: o.detune,
        });
      });
      noise(c, out, { duration: 0.7, volume: 0.018 * o.volume, filter: 'highpass', frequency: 4200 * o.rate, delay: 0.35 });
    }),
    save: make((c, out, o) => {
      noise(c, out, { duration: 0.04, volume: 0.045 * o.volume, filter: 'lowpass', frequency: 900 * o.rate });
      tone(c, out, { frequency: 260 * o.rate, duration: 0.03, volume: 0.03 * o.volume, detune: o.detune });
    }),
    add: make((c, out, o) => tone(c, out, {
      frequency: 520 * o.rate, endFrequency: 760 * o.rate, duration: 0.08, volume: 0.055 * o.volume, detune: o.detune,
    })),
    pop: make((c, out, o) => tone(c, out, {
      frequency: 400 * o.rate, endFrequency: 800 * o.rate, glide: 0.07,
      duration: 0.15, volume: 0.018 * o.volume, detune: o.detune,
    })),
    delete: make((c, out, o) => noise(c, out, {
      duration: 0.16, volume: 0.05 * o.volume, filter: 'bandpass', frequency: 1200 * o.rate, q: 0.7,
    })),
    error: make((c, out, o) => {
      tone(c, out, { frequency: 150 * o.rate, duration: 0.12, volume: 0.07 * o.volume, detune: o.detune });
      noise(c, out, { duration: 0.04, volume: 0.03 * o.volume, filter: 'lowpass', frequency: 220 * o.rate });
    }),
    'timer-start': make((c, out, o) => {
      noise(c, out, {
        duration: 0.18, volume: 0.035 * o.volume, filter: 'bandpass', frequency: 400 * o.rate, endFrequency: 1800 * o.rate, q: 0.8,
      });
      tone(c, out, { frequency: 220 * o.rate, duration: 0.04, volume: 0.04 * o.volume, detune: o.detune });
    }),
    'timer-tick': make((c, out, o) => tone(c, out, {
      frequency: 1100 * o.rate, duration: 0.018, type: 'square', volume: 0.018 * o.volume, detune: o.detune,
    })),
    'timer-end': make((c, out, o) => {
      [660, 880, 990].forEach((frequency, index) => {
        tone(c, out, {
          frequency: frequency * o.rate, duration: index === 2 ? 0.6 : 0.5,
          volume: (index === 2 ? 0.06 : 0.07) * o.volume, delay: index * 0.13, detune: o.detune,
        });
      });
    }),
    'break-start': make((c, out, o) => {
      tone(c, out, { frequency: 660 * o.rate, endFrequency: 520 * o.rate, duration: 0.16, volume: 0.05 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 440 * o.rate, duration: 0.2, volume: 0.045 * o.volume, delay: 0.14, detune: o.detune });
    }),
    'modal-open': make((c, out, o) => noise(c, out, {
      duration: 0.12, volume: 0.03 * o.volume, filter: 'bandpass', frequency: 500 * o.rate, endFrequency: 1600 * o.rate, q: 0.9,
    })),
    'modal-close': make((c, out, o) => noise(c, out, {
      duration: 0.12, volume: 0.03 * o.volume, filter: 'bandpass', frequency: 1600 * o.rate, endFrequency: 500 * o.rate, q: 0.9,
    })),
    toast: make((c, out, o) => {
      tone(c, out, { frequency: 880 * o.rate, duration: 0.12, volume: 0.035 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 1320 * o.rate, duration: 0.14, volume: 0.025 * o.volume, delay: 0.06, detune: o.detune });
    }),
    badge: make((c, out, o) => {
      [784, 988, 1175].forEach((frequency, index) => {
        tone(c, out, {
          frequency: frequency * o.rate, duration: 0.18, volume: 0.035 * o.volume, delay: index * 0.07, detune: o.detune,
        });
      });
      noise(c, out, { duration: 0.4, volume: 0.016 * o.volume, filter: 'highpass', frequency: 5000 * o.rate, delay: 0.18 });
    }),
    streak: make((c, out, o) => {
      [392, 494, 587].forEach((frequency, index) => {
        tone(c, out, {
          frequency: frequency * o.rate, duration: 0.32, volume: 0.04 * o.volume, delay: index * 0.045, detune: o.detune,
        });
      });
    }),
    'memory-correct': make((c, out, o) => {
      tone(c, out, { frequency: 784 * o.rate, duration: 0.12, volume: 0.045 * o.volume, detune: o.detune });
      tone(c, out, { frequency: 1047 * o.rate, duration: 0.14, volume: 0.03 * o.volume, delay: 0.07, detune: o.detune });
    }),
    'memory-wrong': make((c, out, o) => {
      tone(c, out, { frequency: 180 * o.rate, duration: 0.14, type: 'square', volume: 0.035 * o.volume, detune: o.detune });
      noise(c, out, { duration: 0.1, volume: 0.025 * o.volume, filter: 'lowpass', frequency: 300 * o.rate });
    }),
  };
}
