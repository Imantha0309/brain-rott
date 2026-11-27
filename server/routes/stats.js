import { Router } from 'express';
import { db } from '../db.js';
import { validate } from '../middleware/validate.js';
import { dateSchema } from '../schemas.js';
import { z } from 'zod';
import { ensureDay, allDayMap } from '../services/days.js';
import { weekDates, monthOf } from '../services/dates.js';
import { bestStreak, streakEndingOn, summaryFor } from '../services/streaks.js';
import { earnedBadges } from '../services/badges.js';

const router = Router();
const statsQuery = z.object({ date: dateSchema });
const STUDY = ['Study', 'Coding', 'Language', 'Memory', 'Project'];

function studyMinutes(dates) {
  if (!dates.length) return 0;
  const marks = dates.map(() => '?').join(', ');
  const row = db.prepare(`
    SELECT COALESCE(SUM(duration_min), 0) AS minutes FROM completions
    WHERE user_id = 1 AND category IN (${STUDY.map(() => '?').join(', ')}) AND date IN (${marks})
  `).get(...STUDY, ...dates);
  return row.minutes;
}

function minutesToHours(minutes) {
  return Math.round((minutes / 60) * 10) / 10;
}

router.get('/stats', validate(statsQuery, 'query'), (req, res) => {
  const today = req.query.date;
  ensureDay(today);
  const week = weekDates(today);
  const month = monthOf(today);
  const map = allDayMap();
  const day = map[today] || summaryFor(0, 0);
  const monthDays = Object.entries(map).filter(([date]) => date.startsWith(month));
  const productiveMonth = monthDays.filter(([, row]) => row.productive).length;

  const totalCompletions = db.prepare('SELECT COUNT(*) AS count FROM completions WHERE user_id = 1').get().count;
  const learningSessions = db.prepare('SELECT COUNT(*) AS count FROM focus_sessions WHERE user_id = 1').get().count;
  const trainingDone = db.prepare('SELECT COUNT(*) AS count FROM train_entries WHERE user_id = 1 AND date = ? AND passed = 1').get(today).count;

  const weekly = week.map((date) => {
    const row = map[date] || summaryFor(0, 0);
    return {
      date,
      completed: row.completed,
      progress: row.progress,
      level: row.level,
      studyHours: minutesToHours(studyMinutes([date])),
    };
  });

  res.json({
    date: today,
    tasksToday: day.completed,
    totalToday: day.total,
    progressToday: day.progress,
    totalStudyHours: minutesToHours(studyMinutes(Object.keys(map))),
    weeklyStudyHours: minutesToHours(studyMinutes(week)),
    streak: streakEndingOn(map, today),
    bestStreak: bestStreak(map),
    monthlyProductivity: monthDays.length ? Math.round((productiveMonth / monthDays.length) * 100) : 0,
    productiveDays: productiveMonth,
    totalCompleted: totalCompletions,
    learningSessions,
    trainingDone,
    weekly,
    badges: earnedBadges(),
  });
});

export default router;
