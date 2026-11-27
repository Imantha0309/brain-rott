// Calm Web Audio effects for the Soft theme. No files, no external URLs, no thrown errors.
const FLOOR = 0.0001;

function envelope(param, at, duration, peak, attack = 0.006) {
  const rise = Math.min(Math.max(0.001, attack), duration * 0.45);
  param.setValueAtTime(FLOOR, at);
  param.exponentialRampToValueAtTime(Math.max(FLOOR, peak), at + rise);
  param.exponentialRampToValueAtTime(FLOOR, at + duration);
}

// One envelope gain, connected dry and (optionally) to the reverb send.
function voice(ctx, out, send, at, duration, peak, attack, sendAmount = 0) {
  const gain = ctx.createGain();
  envelope(gain.gain, at, duration, peak, attack);
  gain.connect(out);
  const nodes = [gain];
  if (sendAmount > 0 && send && typeof send.connect === 'function') {
    const sendGain = ctx.createGain();
    sendGain.gain.value = sendAmount;
    gain.connect(sendGain);
    sendGain.connect(send);
    nodes.push(sendGain);
  }
  return { gain, nodes };
}

function start(source, nodes, at, duration) {
  const connected = [source, ...nodes];
  source.onended = () => {
    try { connected.forEach((node) => node.disconnect()); } catch { /* audio is optional */ }
  };
  source.start(at);
  source.stop(at + duration + 0.02);
}

function tone(ctx, out, send, {
  frequency, endFrequency, duration, volume, type = 'sine',
  attack = 0.006, glide = 0, delay = 0, detune = 0, lowpass = 0, sendAmount = 0,
}) {
  const at = ctx.currentTime + delay;
  const oscillator = ctx.createOscillator();
  oscillator.type = type;
  oscillator.detune.setValueAtTime(detune, at);
  oscillator.frequency.setValueAtTime(Math.max(1, frequency), at);
  if (endFrequency) {
    const ramp = glide > 0 ? Math.min(glide, duration) : duration;
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), at + ramp);
  }
  const v = voice(ctx, out, send, at, duration, volume, attack, sendAmount);
  if (lowpass > 0) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(lowpass, at);
    oscillator.connect(filter);
    filter.connect(v.gain);
    v.nodes.push(filter);
  } else {
    oscillator.connect(v.gain);
  }
  start(oscillator, v.nodes, at, duration);
}

// Short white-noise buffer through a filter with a soft gain envelope.
function noise(ctx, out, send, {
  duration, volume, filter = 'bandpass', frequency, endFrequency,
  q = 0.7, delay = 0, sendAmount = 0,
}) {
  const at = ctx.currentTime + delay;
  const frames = Math.max(1, Math.ceil(ctx.sampleRate * (duration + 0.02)));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < frames; i += 1) samples[i] = Math.random() * 2 - 1;

  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const biquad = ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.Q.value = q;
  biquad.frequency.setValueAtTime(Math.max(1, frequency), at);
  if (endFrequency) {
    biquad.frequency.exponentialRampToValueAtTime(Math.max(1, endFrequency), at + duration);
  }
  const v = voice(ctx, out, send, at, duration, volume, 0.004, sendAmount);
  source.connect(biquad);
  biquad.connect(v.gain);
  start(source, [biquad, ...v.nodes], at, duration);
}

// Bell / singing bowl: inharmonic sine partials, longer fundamental, reverb tail.
function bell(ctx, out, send, {
  frequency, duration = 0.7, volume = 0.04, delay = 0, rise = 1, sendAmount = 0.24,
}) {
  const ratios = [1, 2.76, 5.4, 8.9];
  const levels = [1, 0.38, 0.16, 0.07];
  ratios.forEach((ratio, index) => {
    tone(ctx, out, send, {
      frequency: frequency * ratio,
      endFrequency: rise === 1 ? 0 : frequency * ratio * rise,
      duration: duration * (index === 0 ? 1 : 0.62 - index * 0.1),
      volume: volume * levels[index],
      attack: index === 0 ? 0.014 : 0.006,
      delay,
      sendAmount,
    });
  });
}

// Marimba / wood: sine body plus a short harmonic triangle, low-passed.
function wood(ctx, out, send, {
  frequency, duration = 0.06, volume = 0.05, rise = 1,
  delay = 0, lowpass = 1400, harmonic = 4,
}) {
  tone(ctx, out, send, {
    frequency, endFrequency: frequency * rise, duration, volume,
    attack: 0.003, delay, lowpass,
  });
  tone(ctx, out, send, {
    frequency: frequency * harmonic, duration: Math.min(duration, 0.035),
    volume: volume * 0.22, type: 'triangle', attack: 0.002, delay, lowpass: lowpass * 1.8,
  });
}

// Droplet: quick upward sine glide, then a short decay.
function droplet(ctx, out, send, { frequency = 400, endFrequency = 900, volume = 0.05, delay = 0 }) {
  tone(ctx, out, send, {
    frequency, endFrequency, glide: 0.06, duration: 0.16, volume, attack: 0.004, delay,
  });
  tone(ctx, out, send, {
    frequency: endFrequency * 2, duration: 0.05, volume: volume * 0.1, delay: delay + 0.05,
  });
}

export function createSoftSynth(context, destination, reverbSend = null) {
  // Caller values first, then the Soft theme's gentle ±2% pitch / ±8% level drift.
  const make = (fn) => (options = {}) => {
    try {
      const settings = options && typeof options === 'object' ? options : {};
      const requestedVolume = Number.isFinite(settings.volume) ? Math.max(0, settings.volume) : 1;
      const requestedRate = Number.isFinite(settings.rate) ? Math.max(0.25, settings.rate) : 1;
      const o = {
        volume: requestedVolume * (0.92 + Math.random() * 0.16),
        pitch: Math.max(0.25, requestedRate * (0.98 + Math.random() * 0.04)),
      };
      fn(context, destination, reverbSend, o);
    } catch { /* audio is optional */ }
  };

  const tick = make((ctx, out, send, o) => {
    wood(ctx, out, send, {
      frequency: 620 * o.pitch, duration: 0.045, volume: 0.045 * o.volume,
      rise: 1.03, lowpass: 1700 * o.pitch,
    });
  });

  const untick = make((ctx, out, send, o) => {
    wood(ctx, out, send, {
      frequency: 460 * o.pitch, duration: 0.05, volume: 0.03 * o.volume,
      rise: 1.012, lowpass: 1300 * o.pitch,
    });
  });

  const complete = make((ctx, out, send, o) => {
    bell(ctx, out, send, {
      frequency: 587.33 * o.pitch, duration: 0.85, volume: 0.042 * o.volume, sendAmount: 0.3,
    });
    bell(ctx, out, send, {
      frequency: 881 * o.pitch, duration: 0.95, volume: 0.034 * o.volume,
      delay: 0.13, sendAmount: 0.3,
    });
  });

  const error = make((ctx, out, send, o) => {
    tone(ctx, out, send, {
      frequency: 130 * o.pitch, endFrequency: 90 * o.pitch, duration: 0.2,
      volume: 0.06 * o.volume, attack: 0.01, lowpass: 420 * o.pitch,
    });
    tone(ctx, out, send, {
      frequency: 65 * o.pitch, duration: 0.14, volume: 0.018 * o.volume,
      attack: 0.008, lowpass: 220 * o.pitch,
    });
  });

  const badge = make((ctx, out, send, o) => {
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((frequency, index) => {
      wood(ctx, out, send, {
        frequency: frequency * o.pitch, duration: 0.18, volume: 0.028 * o.volume,
        delay: index * 0.055, lowpass: 3200 * o.pitch, harmonic: 2,
      });
    });
  });

  return {
    click: make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.04, volume: 0.05 * o.volume, filter: 'lowpass',
        frequency: 1200 * o.pitch, q: 0.7,
      });
      tone(ctx, out, send, {
        frequency: 150 * o.pitch, duration: 0.035, volume: 0.016 * o.volume,
        lowpass: 500 * o.pitch,
      });
    }),
    hover: make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.015, volume: 0.05 * o.volume, filter: 'bandpass',
        frequency: 1700 * o.pitch, q: 0.6,
      });
    }),
    nav: make((ctx, out, send, o) => {
      wood(ctx, out, send, {
        frequency: 392 * o.pitch, duration: 0.08, volume: 0.055 * o.volume,
        rise: 1.01, lowpass: 1100 * o.pitch,
      });
      tone(ctx, out, send, {
        frequency: 196 * o.pitch, duration: 0.2, volume: 0.014 * o.volume,
        lowpass: 600 * o.pitch,
      });
    }),
    tick,
    untick,
    complete,
    loaded: make((ctx, out, send, o) => {
      [523.25, 659.25, 783.99].forEach((frequency, index) => {
        bell(ctx, out, send, {
          frequency: frequency * o.pitch, duration: 0.58, volume: 0.026 * o.volume,
          delay: index * 0.11, rise: 1.01, sendAmount: 0.28,
        });
      });
    }),
    'perfect-day': make((ctx, out, send, o) => {
      [261.63, 329.63, 392, 523.25].forEach((frequency, index) => {
        bell(ctx, out, send, {
          frequency: frequency * o.pitch, duration: 1.15, volume: 0.024 * o.volume,
          delay: index * 0.45, rise: 1.02, sendAmount: 0.25,
        });
      });
    }),
    save: make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.035, volume: 0.04 * o.volume, filter: 'lowpass',
        frequency: 1400 * o.pitch, q: 0.7,
      });
      bell(ctx, out, send, {
        frequency: 1760 * o.pitch, duration: 0.24, volume: 0.012 * o.volume,
        delay: 0.02, sendAmount: 0.2,
      });
    }),
    add: make((ctx, out, send, o) => {
      droplet(ctx, out, send, {
        frequency: 400 * o.pitch, endFrequency: 900 * o.pitch, volume: 0.05 * o.volume,
      });
    }),
    pop: make((ctx, out, send, o) => {
      tone(ctx, out, send, {
        frequency: 400 * o.pitch, endFrequency: 800 * o.pitch, glide: 0.07,
        duration: 0.15, volume: 0.018 * o.volume, attack: 0.004, sendAmount: 0.12,
      });
    }),
    delete: make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.22, volume: 0.035 * o.volume, filter: 'bandpass',
        frequency: 1500 * o.pitch, endFrequency: 380 * o.pitch, q: 0.7,
      });
    }),
    error,
    'timer-start': make((ctx, out, send, o) => {
      bell(ctx, out, send, {
        frequency: 440 * o.pitch, duration: 0.9, volume: 0.045 * o.volume,
        rise: 1.05, sendAmount: 0.26,
      });
      noise(ctx, out, send, {
        duration: 0.12, volume: 0.012 * o.volume, filter: 'bandpass',
        frequency: 900 * o.pitch, endFrequency: 1800 * o.pitch, q: 0.7,
      });
    }),
    'timer-end': make((ctx, out, send, o) => {
      [783.99, 659.25, 523.25].forEach((frequency, index) => {
        bell(ctx, out, send, {
          frequency: frequency * o.pitch, duration: 0.76,
          volume: (index === 2 ? 0.04 : 0.036) * o.volume,
          delay: index * 0.42, sendAmount: 0.3,
        });
      });
    }),
    'break-start': make((ctx, out, send, o) => {
      const pool = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98, 1760];
      const count = 3 + Math.floor(Math.random() * 2);
      let delay = 0;
      for (let i = 0; i < count; i += 1) {
        const [frequency] = pool.splice(Math.floor(Math.random() * pool.length), 1);
        bell(ctx, out, send, {
          frequency: frequency * o.pitch, duration: 0.55,
          volume: 0.02 * o.volume, delay, sendAmount: 0.22,
        });
        delay += 0.08 + Math.random() * 0.22;
      }
    }),
    toast: make((ctx, out, send, o) => {
      bell(ctx, out, send, {
        frequency: 1760 * o.pitch, duration: 0.14, volume: 0.02 * o.volume, sendAmount: 0.18,
      });
    }),
    badge,
    streak: badge,
    'toggle-on': tick,
    'toggle-off': untick,
    'timer-tick': make((ctx, out, send, o) => {
      wood(ctx, out, send, {
        frequency: 720 * o.pitch, duration: 0.03, volume: 0.012 * o.volume,
        rise: 1.015, lowpass: 1500 * o.pitch,
      });
    }),
    'memory-correct': complete,
    'memory-wrong': error,
    'modal-open': make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.14, volume: 0.02 * o.volume, filter: 'bandpass',
        frequency: 500 * o.pitch, endFrequency: 1400 * o.pitch, q: 0.6,
      });
    }),
    'modal-close': make((ctx, out, send, o) => {
      noise(ctx, out, send, {
        duration: 0.14, volume: 0.02 * o.volume, filter: 'bandpass',
        frequency: 1400 * o.pitch, endFrequency: 500 * o.pitch, q: 0.6,
      });
    }),
  };
}
