import { addDays } from './dates.js';

export function roundProgress(completed, total) {
  if (!total || total <= 0) return 0;
  return Math.round((completed / total) * 100);
}

export function levelFor(progress) {
  if (progress <= 0) return 'none';
  if (progress <= 33) return 'low';
  if (progress <= 66) return 'medium';
  if (progress <= 99) return 'high';
  return 'full';
}

export function isProductive(completed, total) {
  return completed > 0 && roundProgress(completed, total) >= 50;
}

export function summaryFor(completed, total) {
  const progress = roundProgress(completed, total);
  return {
    total,
    completed,
    progress,
    level: levelFor(progress),
    productive: isProductive(completed, total),
  };
}

export function streakEndingOn(map, today) {
  const todayRow = map[today];
  let cursor = todayRow?.productive ? today : addDays(today, -1);
  let streak = 0;

  while (map[cursor]?.productive) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }

  return streak;
}

export function bestStreak(map) {
  const dates = Object.keys(map).filter((date) => map[date].productive).sort();
  let best = 0;
  let run = 0;
  let previous = null;

  for (const date of dates) {
    run = previous && date === addDays(previous, 1) ? run + 1 : 1;
    best = Math.max(best, run);
    previous = date;
  }

  return best;
}
