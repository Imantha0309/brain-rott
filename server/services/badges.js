import { db } from '../db.js';
import { allDayMap } from './days.js';
import { bestStreak, streakEndingOn } from './streaks.js';

export const BADGES = {
  'first-tick': { label: 'First tick', note: 'One block down. That is the hard part.' },
  'streak-7': { label: 'Seven straight', note: 'Seven productive days in a row.' },
  'hundred-blocks': { label: 'Hundred blocks', note: 'One hundred blocks finished.' },
  'first-focus': { label: 'One round', note: 'A focus session reached the end.' },
  'train-sweep': { label: 'Full set', note: 'All five brain exercises in one day.' },
};

export function earnedBadges() {
  return db.prepare('SELECT badge_id, unlocked_on FROM badges WHERE user_id = 1 ORDER BY unlocked_on')
    .all()
    .map((row) => ({ id: row.badge_id, ...BADGES[row.badge_id], earnedOn: row.unlocked_on }))
    .filter((badge) => badge.label);
}

function award(badgeId, found, today) {
  if (!found) return null;
  const result = db.prepare(`
    INSERT OR IGNORE INTO badges (user_id, badge_id, unlocked_on) VALUES (1, ?, ?)
  `).run(badgeId, today);
  if (!result.changes) return null;
  return { id: badgeId, ...BADGES[badgeId], earnedOn: today };
}

export function evaluateBadges(today) {
  const map = allDayMap();
  const completions = db.prepare('SELECT COUNT(*) AS count FROM completions WHERE user_id = 1').get().count;
  const focusSessions = db.prepare('SELECT COUNT(*) AS count FROM focus_sessions WHERE user_id = 1').get().count;
  const trainedToday = db.prepare(`
    SELECT COUNT(*) AS count FROM train_entries WHERE user_id = 1 AND date = ? AND passed = 1
  `).get(today).count;

  const checks = [
    ['first-tick', completions >= 1],
    ['streak-7', Math.max(streakEndingOn(map, today), bestStreak(map)) >= 7],
    ['hundred-blocks', completions >= 100],
    ['first-focus', focusSessions >= 1],
    ['train-sweep', trainedToday >= 5],
  ];

  return checks.map(([id, found]) => award(id, found, today)).filter(Boolean);
}
