// A hand-written rule engine. No model, no network, no clock reads.
// All times are kept as minutes from the user's day start so a day that
// crosses midnight stays in order.
import { TASK_LIBRARY, taskById } from '../data/taskLibrary.js';
import { CAREER_ANSWERS, careerProfileFor } from '../data/careerProfiles.js';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const pad2 = (value) => String(value).padStart(2, '0');

export const CHRONOTYPES = Object.freeze([
  'Right after waking',
  'Late morning',
  'Afternoon',
  'Evening / night',
  'It changes a lot',
]);

export const OBSTACLES = Object.freeze([
  'I get distracted',
  'I put things off',
  'I start strong then quit',
  'I feel stressed and tired',
  'I sleep badly',
]);

export const GOALS = Object.freeze([
  'Stronger and fitter',
  'Calmer',
  'Sharper memory',
  'Better English or another language',
  'More time to rest and see people',
  'Finish a big project',
]);

export const FOCUS_HOURS = Object.freeze([2, 3, 4, 5, 6]);

const WINDOW_OFFSETS = Object.freeze({
  'Right after waking': { from: 30, earliest: 70 },
  'Late morning': { from: 210, earliest: 210 },
  Afternoon: { from: 480, earliest: 480 },
  'Evening / night': { from: 750, earliest: 750 },
  'It changes a lot': { from: 60, earliest: 90 },
});

const SCREEN_HEAVY = new Set(['Focus', 'Coding', 'Study', 'Project', 'Learning', 'Work', 'Career']);
const CLOSE_IDS = Object.freeze([46, 47, 48, 49]);
const PROTECTED_IDS = new Set([1, 3, 9, 38, 39, 46, 47, 48, 49, 50]);
const TRIM_RANK = [
  15, 42, 40, 43, 44, 31, 25, 26, 16, 19, 27, 28, 20, 22, 21,
  35, 45, 14, 13, 30, 18, 17, 7, 6, 5, 4, 36, 37,
];

export function toMinutes(time) {
  const match = String(time || '').match(TIME_RE);
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function clockFromOffset(offset, startMin) {
  const total = ((startMin + Math.round(offset)) % 1440 + 1440) % 1440;
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

export function spokenTime(time) {
  const minutes = toMinutes(time);
  const hour24 = Math.floor(minutes / 60);
  const minute = minutes % 60;
  const hour12 = hour24 % 12 || 12;
  return `${hour12}${minute ? ` ${pad2(minute)}` : ''} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

export function formatDuration(minutes) {
  const whole = Math.max(0, Math.round(minutes));
  return `${Math.floor(whole / 60)}h ${pad2(whole % 60)}m`;
}

export function dayLength(start, end) {
  const difference = toMinutes(end) - toMinutes(start);
  return difference > 0 ? difference : difference + 1440;
}

export function sleepMinutes(start, end) {
  return 1440 - dayLength(start, end);
}

export function validateDayWindow(start, end) {
  if (!TIME_RE.test(String(start)) || !TIME_RE.test(String(end))) {
    return { ok: false, message: 'Use a 24-hour time, like 06:00 and 22:00.' };
  }
  const length = dayLength(start, end);
  if (length < 480) {
    return { ok: false, message: "That's a very short day. Give yourself at least 8 hours." };
  }
  if (length > 1200) {
    return { ok: false, message: "That's a very long day. Leave at least 4 hours for sleep." };
  }
  return { ok: true, message: '' };
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const snap5 = (value) => Math.round(value / 5) * 5;

function hashSeed(seed) {
  const text = String(seed ?? 1);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function normalizeAnswers(raw = {}) {
  const pick = (...keys) => keys
    .map((key) => raw[key])
    .find((value) => value !== undefined && value !== null && value !== '');

  const career = pick('career', 'profession', 'job', 'role') || CAREER_ANSWERS[0];
  const chronotype = CHRONOTYPES.includes(pick('chronotype', 'peak', 'sharpest'))
    ? pick('chronotype', 'peak', 'sharpest')
    : CHRONOTYPES[0];
  const obstacle = OBSTACLES.includes(pick('obstacle', 'blocker'))
    ? pick('obstacle', 'blocker')
    : '';
  const dayStartValue = String(pick('dayStart', 'start') || '06:00');
  const dayEndValue = String(pick('dayEnd', 'end') || '22:00');
  const dayStart = TIME_RE.test(dayStartValue) ? dayStartValue : '06:00';
  const dayEnd = TIME_RE.test(dayEndValue) ? dayEndValue : '22:00';
  const focusNumber = Number(pick('focusHours', 'focus', 'hours') || 3);
  const focusHours = FOCUS_HOURS.includes(focusNumber) ? focusNumber : clamp(Math.round(focusNumber) || 3, 2, 6);
  const rawGoals = pick('goals', 'monthGoals', 'want') || [];
  const goalList = Array.isArray(rawGoals) ? rawGoals : [rawGoals];
  const goals = goalList.filter((goal) => GOALS.includes(goal)).slice(0, 2);
  const seed = pick('seed', 'shuffle') ?? 1;

  return { career, chronotype, obstacle, dayStart, dayEnd, focusHours, goals, seed };
}

function deepShape(focusHours, obstacle, rng) {
  const distracted = obstacle === OBSTACLES[0];
  const duration = distracted ? 50 : 90;
  const breakMin = distracted ? 10 : (rng() < 0.35 ? 20 : 15);
  let cycles = Math.max(1, Math.round((focusHours * 60) / duration));
  if (focusHours < 3) cycles = 1;
  if (focusHours === 6) cycles = 4;
  else cycles = Math.min(cycles, 3);
  if (obstacle === OBSTACLES[3]) cycles = Math.max(1, cycles - 1);

  return {
    duration,
    breakMin,
    cycles,
    setup: distracted ? 5 : 0,
    mini: obstacle === OBSTACLES[1] ? 10 : 0,
  };
}

function deepNeed(shape, cycles = shape.cycles) {
  return cycles * shape.duration + cycles * shape.breakMin + shape.setup + shape.mini;
}

export function peakWindow(start, end, chronotype, focusHours = 3, obstacle = '') {
  const startMin = toMinutes(start);
  const length = dayLength(start, end);
  const window = WINDOW_OFFSETS[chronotype] || WINDOW_OFFSETS[CHRONOTYPES[0]];
  const sleepBad = obstacle === OBSTACLES[4];
  const hardEnd = Math.max(150, length - (sleepBad ? 110 : 95));
  const from = snap5(clamp(window.from, 0, Math.max(0, hardEnd - 150)));
  const earliest = Math.max(from, window.earliest);
  const shape = deepShape(focusHours, obstacle, () => 0.5);
  const wanted = Math.max(180, earliest - from + deepNeed(shape) + 25);
  const to = Math.min(Math.max(from + wanted, from + 180), Math.max(from + 150, hardEnd));

  return {
    from,
    to: snap5(to),
    label: `${clockFromOffset(from, startMin)} to ${clockFromOffset(to, startMin)}`,
  };
}

function makeBlock(task, offset, duration, options, startMin) {
  const start = snap5(offset);
  const minutes = Math.max(5, snap5(duration));
  const where = options.where || 'where you already are';
  const range = `${clockFromOffset(start, startMin)}–${clockFromOffset(start + minutes, startMin)}`;
  const description = `${range} · ${where}. ${task.why || ''}`.trim();

  return {
    taskId: task.id ?? null,
    title: options.title || task.name,
    startTime: clockFromOffset(start, startMin),
    endTime: clockFromOffset(start + minutes, startMin),
    durationMin: minutes,
    category: task.category || options.category || 'Rest',
    art: task.art || options.art || 'personal-rest',
    description,
    details: Array.isArray(options.details) ? options.details : [],
    why: task.why || description,
    where,
    reason: options.reason || '',
    whereLine: where,
    offset: start,
    energy: task.energy || 'low',
    window: task.window || 'any',
    screenHeavy: options.screenHeavy ?? SCREEN_HEAVY.has(task.category || options.category),
    essential: Boolean(options.essential),
    minimumDay: Boolean(options.minimumDay),
    kind: options.kind || 'task',
    dayOffset: 0,
  };
}

function activeMinutes(blocks) {
  return blocks.reduce((sum, block) => sum + (block.kind === 'sleep' ? 0 : block.durationMin), 0);
}

function trimRank(block) {
  if (block.essential || PROTECTED_IDS.has(block.taskId)) return Infinity;
  const byId = TRIM_RANK.indexOf(block.taskId);
  if (byId >= 0) return byId;
  const byKind = { goal: 0, buffer: 2, setup: 3, career: 4, break: 5, task: 6 };
  return 20 + (byKind[block.kind] ?? 6);
}

function trimPlan(blocks, reasons, warnings, cap = 0) {
  let guard = 0;
  while (guard < 80) {
    guard += 1;
    const tooMany = blocks.length > 22;
    const tooLong = cap > 0 && activeMinutes(blocks) > cap;
    if (!tooMany && !tooLong) return;

    if (blocks.length <= 10) {
      warnings.push('I kept ten blocks. Less than that would lose the shape of the day.');
      return;
    }

    const candidate = blocks
      .map((block, index) => ({ block, index, rank: trimRank(block) }))
      .filter((entry) => Number.isFinite(entry.rank))
      .sort((a, b) => a.rank - b.rank || b.index - a.index)[0];

    if (!candidate) {
      warnings.push('I kept the essential blocks even though the day is tight.');
      return;
    }

    const [removed] = blocks.splice(candidate.index, 1);
    const title = removed.title.toLowerCase();
    warnings.push(`I trimmed ${title} to keep the day fit.`);
    reasons.push(`I trimmed ${title} so the plan still fits your day.`);
  }
}

function defaultCloseBlocks(library) {
  return CLOSE_IDS.map((id) => {
    const task = taskById(id, library);
    return makeBlock(task, 0, task.minutes, { kind: 'close', essential: true }, 0);
  });
}

export function buildPlan(answers = {}, library = TASK_LIBRARY) {
  const input = normalizeAnswers(answers);
  const rng = mulberry32(hashSeed(input.seed));
  const profile = careerProfileFor(input.career);
  const reasons = [];
  const warnings = [];
  const blocks = [];
  const used = new Set();
  const startMin = toMinutes(input.dayStart);
  const at = (offset) => clockFromOffset(offset, startMin);
  const windowCheck = validateDayWindow(input.dayStart, input.dayEnd);
  const rawLength = dayLength(input.dayStart, input.dayEnd);
  const length = windowCheck.ok ? rawLength : clamp(rawLength, 480, 1200);
  if (!windowCheck.ok) warnings.push(windowCheck.message);

  const sleepBad = input.obstacle === OBSTACLES[4];
  const stressed = input.obstacle === OBSTACLES[3];
  const distracted = input.obstacle === OBSTACLES[0];
  const putOff = input.obstacle === OBSTACLES[1];
  const fadeFast = input.obstacle === OBSTACLES[2];
  const windDown = sleepBad ? 60 : 45;
  const closeTotal = 15 + 15 + 10 + windDown;
  const closeStart = length - closeTotal;
  const dinnerStart = closeStart - 45 - 15;
  const eveningEnd = dinnerStart - 10;
  const hardEndMax = length - 180;
  const peak = peakWindow(input.dayStart, input.dayEnd, input.chronotype, input.focusHours, input.obstacle);
  const shape = deepShape(input.focusHours, input.obstacle, rng);
  const breakId = rng() < 0.5 ? 36 : 37;
  const alternateExercise = rng() < 0.5;
  const adminId = rng() < 0.5 ? 21 : 22;

  let cursor = 0;
  let lunchStart = 0;
  let morningBuffer = false;
  let afternoonBuffer = false;
  let didCardio = false;

  function push(task, options = {}) {
    if (!task) return null;
    const minutes = Math.max(5, snap5(options.duration ?? task.minutes));
    const offset = snap5(options.offset ?? cursor);
    const defaultMax = options.allowLate
      ? length
      : (lunchStart > 0 && cursor >= lunchStart ? dinnerStart : closeStart);
    const maxEnd = options.maxEnd ?? defaultMax;
    if (!options.allowLate && offset + minutes > maxEnd) return null;

    const block = makeBlock(task, offset, minutes, options, startMin);
    blocks.push(block);
    cursor = Math.max(cursor, offset + minutes);
    if (task.id && !options.repeat) used.add(task.id);
    if (options.reason) reasons.push(options.reason);
    return block;
  }

  const pushId = (id, durationOrOptions, options = {}) => {
    const settings = typeof durationOrOptions === 'number'
      ? { ...options, duration: durationOrOptions }
      : (durationOrOptions || {});
    return push(taskById(id, library), settings);
  };
  const pushCustom = (title, duration, options = {}) => push({
    id: null,
    name: title,
    minutes: duration,
    category: options.category || 'Rest',
    energy: 'low',
    window: 'any',
    art: options.art || 'personal-rest',
    why: options.why || title,
  }, options);

  reasons.push(`I set your day from ${at(0)} to ${at(length)}, with ${formatDuration(1440 - length)} for sleep.`);
  reasons.push(`Your sharpest hours look like ${peak.label}, so the first hard work goes there.`);
  if (input.chronotype === 'It changes a lot') {
    reasons.push('Your peak changes a lot, so keep a note of when your focus feels best this week.');
  }

  const wake = pushId(1, {
    where: 'by the kitchen sink',
    essential: true,
    reason: `At ${at(cursor)}, by the kitchen sink, you start with water before anything else.`,
  });
  pushId(3, {
    where: 'outside on the short loop',
    essential: true,
    reason: `At ${at(cursor)}, outside on the short loop, daylight sets your body clock inside the first hour.`,
  });

  if (wake && input.goals.includes(GOALS[0]) && alternateExercise) {
    const cardio = pushId(33, {
      where: 'on the flat route near home',
      reason: `At ${at(cursor)}, on the flat route near home, easy cardio takes the exercise slot today.`,
    });
    didCardio = Boolean(cardio);
    if (cardio) reasons.push('Cardio takes the exercise slot today. Strength still follows a three-day week.');
  }

  pushId(8, 15, {
    where: 'in the bathroom',
    reason: `At ${at(cursor)}, in the bathroom, a short shower marks the line between sleeping and working.`,
  });
  pushId(9, 25, {
    where: 'at the kitchen table',
    essential: true,
    reason: `At ${at(cursor)}, at the kitchen table, protein keeps you steady until lunch.`,
  });

  if (sleepBad || stressed) {
    pushId(5, 10, {
      where: 'in a quiet corner',
      reason: `At ${at(cursor)}, in a quiet corner, breathing lowers the noise before the day gets loud.`,
    });
  }
  if (putOff) {
    pushId(7, 10, {
      where: 'on one sheet of paper',
      reason: `At ${at(cursor)}, on one sheet of paper, three wins replace a long list you never finish.`,
    });
  }

  if (distracted) {
    reasons.push('Five minutes to put the phone away comes before each deep block. Blocks are 50 minutes with 10-minute breaks.');
  }
  if (putOff) {
    reasons.push('A ten-minute "just start" step opens the first block, so the first move is small.');
  }
  if (stressed) {
    reasons.push('Breathing, yoga and a walk are in the plan, and I took one deep block away.');
  }
  if (sleepBad) {
    reasons.push('Wind-down starts a full hour before sleep. No caffeine after midday goes in the notes.');
  }
  if (fadeFast) {
    reasons.push('Today is capped at 70 percent of your waking hours. Five blocks are marked as your minimum day.');
  }

  let cycles = shape.cycles;
  let deepStart = Math.max(cursor, peak.from);
  const deepRoom = Math.max(0, Math.min(peak.to, closeStart) - deepStart);
  while (cycles > 1 && deepNeed(shape, cycles) > deepRoom) cycles -= 1;
  if (deepNeed(shape, cycles) > deepRoom) {
    warnings.push('Your focus window is tight today, so I kept one shorter deep block inside it.');
  }
  cursor = deepStart;

  for (let index = 0; index < cycles; index += 1) {
    if (shape.setup) {
      pushCustom('Phone away, tab closed', shape.setup, {
        kind: 'setup',
        art: 'personal-rest',
        why: 'One small setup step removes the first distraction.',
        where: 'at your desk',
        reason: `At ${at(cursor)}, at your desk, the phone goes away before the work begins.`,
      });
    }
    if (index === 0 && shape.mini) {
      pushCustom('Just start', shape.mini, {
        kind: 'setup',
        art: 'personal-rest',
        why: 'The first ten minutes only need to start.',
        where: 'at your desk',
        reason: `At ${at(cursor)}, at your desk, you only have to start. The rest usually follows.`,
      });
    }

    const focusId = index === 0
      ? profile.focusTask
      : (index % 2 === 0 ? profile.focusTask : profile.secondFocusTask);
    const deepBlock = pushId(focusId, shape.duration, {
      kind: 'deep',
      where: 'at your desk, with one tab open',
      essential: index === 0,
      minimumDay: index === 0,
      repeat: true,
      reason: `At ${at(cursor)}, at your desk with one tab open, I put hard work inside your sharpest hours.`,
    });
    if (deepBlock) used.add(focusId);
    pushId(breakId, shape.breakMin, {
      kind: 'break',
      where: 'away from the screen',
      repeat: true,
      reason: `At ${at(cursor)}, away from the screen, a short break keeps the next block steady.`,
    });
  }

  const candidates = profile.mustHave
    .filter((id) => id !== 50 && !used.has(id))
    .map((id) => taskById(id, library))
    .filter(Boolean);
  const peakRoom = Math.min(peak.to, dinnerStart) - cursor;
  const peakCareerIndex = candidates.findIndex((task) => task.minutes <= peakRoom);
  if (peakCareerIndex >= 0) {
    const [task] = candidates.splice(peakCareerIndex, 1);
    push(task, {
      kind: 'career',
      where: 'at your desk',
      reason: `At ${at(cursor)}, at your desk, ${task.name.toLowerCase()} fits in the tail of your peak.`,
    });
  }

  const lunchLatest = Math.max(cursor, dinnerStart - 55);
  const lunchTarget = snap5(clamp(Math.min(260, dinnerStart - 60), 0, lunchLatest));
  lunchStart = Math.max(cursor, lunchTarget);
  if (lunchStart - cursor >= 15) {
    morningBuffer = Boolean(pushCustom('Buffer: things run late', 15, {
      kind: 'buffer',
      where: 'in your calendar',
      why: 'A small gap absorbs the delays that always turn up.',
      reason: `At ${at(cursor)}, in your calendar, a 15-minute buffer absorbs the small delays.`,
    }));
  }
  pushId(38, 45, {
    offset: Math.max(cursor, lunchStart),
    maxEnd: dinnerStart,
    kind: 'meal',
    essential: true,
    where: 'at the table, away from the screen',
    reason: `At ${at(cursor)}, at the table away from the screen, lunch gives the afternoon a clear start.`,
  });
  pushId(35, 15, {
    kind: 'movement',
    where: 'outside the building',
    reason: `At ${at(cursor)}, outside the building, a short walk settles your blood sugar and wakes your eyes.`,
  });

  for (const task of candidates.slice(0, 2)) {
    push(task, {
      kind: 'career',
      where: 'at your desk',
      reason: `At ${at(cursor)}, at your desk, ${task.name.toLowerCase()} follows lunch while the day is still moving.`,
    });
  }

  const slumpTarget = Math.min(420, Math.max(0, eveningEnd - 30));
  const slumpStart = Math.max(cursor, snap5(slumpTarget));
  if (slumpStart + 30 <= eveningEnd) {
    const admin = taskById(adminId, library);
    push(admin, {
      offset: slumpStart,
      kind: 'admin',
      where: 'in one quiet batch',
      reason: `At ${at(slumpStart)}, in one quiet batch, ${admin.name.toLowerCase()} sits in the afternoon dip.`,
    });
  } else {
    reasons.push('The day is short, so the small jobs sit close to lunch instead of having their own slump block.');
  }

  const wantsNap = length >= 840 && (sleepBad || stressed);
  if (wantsNap && cursor + 20 <= eveningEnd && toMinutes(at(cursor)) <= 16 * 60) {
    pushId(41, 20, {
      kind: 'rest',
      where: 'in a dim room',
      reason: `At ${at(cursor)}, in a dim room, the nap stops at 20 minutes so you do not wake up groggy.`,
    });
  } else if (wantsNap) {
    warnings.push('I left the nap out. It would have run too late or too close to sleep.');
  }

  if (!afternoonBuffer && cursor + 15 <= eveningEnd) {
    afternoonBuffer = Boolean(pushCustom('Buffer: things run late', 15, {
      kind: 'buffer',
      where: 'in your calendar',
      why: 'A small gap absorbs the delays that always turn up.',
      reason: `At ${at(cursor)}, in your calendar, an afternoon buffer keeps the evening honest.`,
    }));
  }
  if (!morningBuffer && cursor + 15 <= eveningEnd) {
    morningBuffer = Boolean(pushCustom('Buffer: things run late', 15, {
      kind: 'buffer',
      where: 'in your calendar',
      why: 'A small gap absorbs the delays that always turn up.',
      reason: `At ${at(cursor)}, in your calendar, a morning buffer keeps the work from pressing into lunch.`,
    }));
  }

  if (!didCardio && input.goals.includes(GOALS[0])) {
    const latest = Math.min(hardEndMax - 60, eveningEnd - 60);
    const start = Math.max(cursor, snap5(Math.min(600, latest)));
    if (start >= cursor && start + 60 <= latest) {
      pushId(32, 60, {
        offset: start,
        kind: 'movement',
        where: 'with your kit laid out',
        reason: `At ${at(start)}, with your kit laid out, strength lands well away from sleep. Three days a week is the pattern.`,
      });
    } else {
      warnings.push('I left strength out today. There was no safe slot more than three hours before sleep.');
    }
  }

  if (stressed || input.goals.includes(GOALS[1])) {
    if (!used.has(5)) {
      pushId(5, 10, {
        kind: 'mind',
        where: 'in a quiet corner',
        reason: `At ${at(cursor)}, in a quiet corner, a second breathing block keeps the afternoon calm.`,
      });
    }
    if (!used.has(6)) {
      pushId(6, 10, {
        kind: 'mind',
        where: 'on one sheet of paper',
        reason: `At ${at(cursor)}, on one sheet of paper, three lines clear your head before the evening.`,
      });
    }
  }
  if (stressed && !used.has(34)) {
    pushId(34, 30, {
      kind: 'movement',
      where: 'on a mat at home',
      reason: `At ${at(cursor)}, on a mat at home, slow movement tells your body the day is winding down.`,
    });
  }

  if (input.goals.includes(GOALS[2])) {
    pushId(27, 20, {
      kind: 'memory',
      where: 'with yesterday\'s cards',
      reason: `At ${at(cursor)}, with yesterday's cards, a short review beats another long cram.`,
    });
    pushId(28, 20, {
      kind: 'memory',
      where: 'out loud to an empty room',
      reason: `At ${at(cursor)}, out loud to an empty room, teach-back shows what you really know.`,
    });
  }
  if (input.goals.includes(GOALS[3])) {
    pushId(20, 30, {
      kind: 'learning',
      where: 'with your notes beside you',
      reason: `At ${at(cursor)}, with your notes beside you, language practice gets thirty spoken minutes.`,
    });
  }
  if (input.goals.includes(GOALS[4])) {
    pushId(42, 60, {
      kind: 'rest',
      where: 'anywhere away from your desk',
      reason: `At ${at(cursor)}, away from your desk, free time is in the plan, not in the leftovers.`,
    });
    pushId(43, 45, {
      kind: 'social',
      where: 'on a call or across a table',
      reason: `At ${at(cursor)}, on a call or across a table, one friend gets a proper slot.`,
    });
  }
  if (input.goals.includes(GOALS[5])) {
    pushId(15, 90, {
      kind: 'goal',
      where: 'at your project desk',
      reason: `At ${at(cursor)}, at your project desk, one extra project block moves the big piece forward.`,
    });
  }

  pushId(39, 45, {
    offset: Math.max(cursor, dinnerStart),
    maxEnd: closeStart,
    kind: 'meal',
    essential: true,
    where: 'at the table, no screen',
    reason: `At ${at(dinnerStart)}, at the table with no screen, dinner gives you a pause before the close of the day.`,
  });
  pushId(46, 15, {
    offset: closeStart,
    allowLate: true,
    maxEnd: length,
    kind: 'close',
    essential: true,
    where: 'in the room you are in',
    reason: `At ${at(closeStart)}, in the room you are in, a short reset makes tomorrow feel lighter.`,
  });
  pushId(47, 15, {
    allowLate: true,
    maxEnd: length,
    kind: 'close',
    essential: true,
    where: 'by the door',
    reason: `At ${at(cursor)}, by the door, you set out the first step so morning you do not have to decide.`,
  });
  pushId(48, 10, {
    allowLate: true,
    maxEnd: length,
    kind: 'close',
    essential: true,
    where: 'in a quiet seat',
    reason: `At ${at(cursor)}, in a quiet seat, one good thing gets named before bed.`,
  });
  pushId(49, windDown, {
    allowLate: true,
    maxEnd: length,
    kind: 'close',
    essential: true,
    where: 'with the screens put away',
    reason: `At ${at(cursor)}, with the screens put away, wind-down starts ${windDown} minutes before sleep.`,
  });

  const sleepTask = taskById(50, library);
  push({ ...sleepTask, minutes: 1440 - length }, {
    offset: length,
    duration: 1440 - length,
    allowLate: true,
    maxEnd: 1440,
    kind: 'sleep',
    essential: true,
    where: 'in bed',
    reason: `At ${at(length)}, in bed, sleep runs until ${at(1440)}. That is ${formatDuration(1440 - length)}.`,
  });

  const sleepBlock = blocks.find((block) => block.kind === 'sleep');
  if (sleepBlock && sleepBlock.durationMin < 450) {
    warnings.push('Under 7 hours. Your focus pays for it tomorrow.');
  }

  const cap = fadeFast ? length * 0.7 : 0;
  trimPlan(blocks, reasons, warnings, cap);

  if (fadeFast) {
    const marked = blocks
      .filter((block) => block.essential && block.kind !== 'sleep' && block.kind !== 'close')
      .slice(0, 4)
      .concat(blocks.filter((block) => block.kind === 'close').slice(0, 1));
    marked.forEach((block) => { block.minimumDay = true; });
  }

  if (blocks.length < 10) {
    warnings.push('This day is very short. I kept the essential blocks first.');
  }

  return { blocks, reasons, warnings };
}

export function fitDay(blocks, oldWindow, newWindow, library = TASK_LIBRARY) {
  const newStart = String(newWindow?.dayStart || newWindow?.start || '06:00');
  const newEnd = String(newWindow?.dayEnd || newWindow?.end || '22:00');
  const check = validateDayWindow(newStart, newEnd);
  const warnings = [];
  if (!check.ok) warnings.push(check.message);

  const rawNewLength = dayLength(newStart, newEnd);
  const length = check.ok ? rawNewLength : clamp(rawNewLength, 480, 1200);
  const startMin = toMinutes(newStart);
  const source = (blocks || []).filter((block) => block.kind !== 'sleep');
  const closeSource = source.filter((block) => CLOSE_IDS.includes(block.taskId) || block.kind === 'close');
  const mainSource = source.filter((block) => !CLOSE_IDS.includes(block.taskId) && block.kind !== 'close');
  const closeBlocks = CLOSE_IDS.map((id) => closeSource.find((block) => block.taskId === id))
    .filter(Boolean);
  if (closeBlocks.length === 0) closeBlocks.push(...defaultCloseBlocks(library));
  const closeTotal = closeBlocks.reduce((sum, block) => sum + block.durationMin, 0);
  const usedSpan = mainSource.reduce((max, block) => Math.max(max, (block.offset || 0) + block.durationMin), 0);
  const offsets = new Map();
  const reasons = [];

  if (length >= usedSpan + closeTotal + 5) {
    mainSource.forEach((block) => offsets.set(block, Math.max(0, block.offset || 0)));
    reasons.push('I moved your blocks to the new day start and kept their order and lengths.');
  } else {
    let cursor = 0;
    const mainLimit = Math.max(0, length - closeTotal);
    mainSource
      .map((block, index) => ({ block, index, rank: trimRank(block) }))
      .sort((a, b) => a.rank - b.rank || a.index - b.index)
      .forEach(({ block }) => {
        if (cursor + block.durationMin <= mainLimit) {
          offsets.set(block, cursor);
          cursor += block.durationMin;
        } else {
          warnings.push(`I trimmed ${block.title.toLowerCase()} to fit the new day.`);
        }
      });
    reasons.push('I repacked your blocks in the same order and trimmed the optional ones to fit.');
  }

  let closeCursor = Math.max(0, length - closeTotal);
  closeBlocks.forEach((block) => {
    offsets.set(block, closeCursor);
    closeCursor += block.durationMin;
  });

  const rebuilt = [];
  const ordered = [...mainSource, ...closeBlocks]
    .filter((block) => offsets.has(block))
    .sort((a, b) => offsets.get(a) - offsets.get(b));

  ordered.forEach((block) => {
    const task = block.taskId ? taskById(block.taskId, library) : null;
    const base = task || {
      id: null,
      name: block.title,
      minutes: block.durationMin,
      category: block.category,
      energy: block.energy,
      window: block.window,
      art: block.art,
      why: block.why,
    };
    rebuilt.push(makeBlock(base, offsets.get(block), block.durationMin, {
      title: block.title,
      where: block.where,
      reason: block.reason,
      kind: block.kind,
      essential: block.essential,
      minimumDay: block.minimumDay,
      screenHeavy: block.screenHeavy,
    }, startMin));
    if (block.reason) reasons.push(block.reason);
  });

  const sleepTask = taskById(50, library);
  const sleepMin = 1440 - length;
  rebuilt.push(makeBlock({ ...sleepTask, minutes: sleepMin }, length, sleepMin, {
    kind: 'sleep',
    essential: true,
    where: 'in bed',
    reason: `At ${clockFromOffset(length, startMin)}, in bed, sleep runs until ${clockFromOffset(1440, startMin)}. That is ${formatDuration(sleepMin)}.`,
  }, startMin));

  if (sleepMin < 450) warnings.push('Under 7 hours. Your focus pays for it tomorrow.');

  return { blocks: rebuilt, reasons, warnings };
}

export function findOverlap(blocks, offset, durationMin) {
  const start = snap5(offset);
  const end = start + Math.max(5, snap5(durationMin));
  return (blocks || []).find((block) => {
    const blockStart = block.offset ?? toMinutes(block.startTime);
    return start < blockStart + block.durationMin && end > blockStart;
  }) || null;
}
