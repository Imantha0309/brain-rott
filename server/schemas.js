import { z } from 'zod';
import { isDate, isMonth } from './services/dates.js';
import { CAREER_ANSWERS } from '../src/data/careerProfiles.js';
import {
  CHRONOTYPES,
  FOCUS_HOURS,
  GOALS,
  OBSTACLES,
  validateDayWindow,
} from '../src/planner/engine.js';

export const dateSchema = z.string().refine(isDate, 'Use a local date like 2026-11-27.');
export const monthSchema = z.string().refine(isMonth, 'Use a month like 2026-11.');
export const idSchema = z.coerce.number().int().positive();
export const clientIdSchema = z.string().min(1).max(120).optional();
export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour time, like 13:00.');
export const timeStepSchema = timeSchema.refine(
  (value) => /:(00|15|30|45)$/.test(value),
  'Use 15-minute steps, like 06:15.',
);

export const plannerAnswersSchema = z.object({
  career: z.string().refine((value) => CAREER_ANSWERS.includes(value), 'Choose one of the eight paths.').default(CAREER_ANSWERS[0]),
  chronotype: z.string().refine((value) => CHRONOTYPES.includes(value), 'Choose when you think best.').default(CHRONOTYPES[0]),
  dayStart: timeStepSchema.default('06:00'),
  dayEnd: timeStepSchema.default('22:00'),
  focusHours: z.number().int().refine((value) => FOCUS_HOURS.includes(value), 'Choose 2 to 6 hours.').default(3),
  obstacle: z.string().refine((value) => value === '' || OBSTACLES.includes(value), 'Choose one obstacle, or none.').default(''),
  goals: z.array(z.string().refine((value) => GOALS.includes(value), 'Choose from the listed goals.')).max(2).default([]),
  seed: z.number().int().min(1).max(2147483647).default(1),
}).superRefine((value, ctx) => {
  const check = validateDayWindow(value.dayStart, value.dayEnd);
  if (!check.ok) ctx.addIssue({ code: 'custom', path: ['dayEnd'], message: check.message });
});

export const planBody = plannerAnswersSchema.extend({ date: dateSchema });
export const planApplyBody = z.object({
  date: dateSchema.optional(),
  mode: z.enum(['full', 'fill', 'today']).default('full'),
  keepTicks: z.boolean().default(false),
}).default({});
export const planUndoBody = z.object({ date: dateSchema.optional() }).default({});
export const paramsPlanId = z.object({ id: idSchema });

const importRow = z.record(z.string(), z.unknown());
export const planImportRow = z.object({
  id: z.number().int().positive().optional(),
  date: dateSchema,
  answers: importRow,
  blocks: z.array(importRow).max(100),
  reasons: z.array(z.string().max(600)).max(200),
  warnings: z.array(z.string().max(600)).max(200),
  createdAt: z.string().max(40).optional(),
  appliedAt: z.string().max(40).nullable().optional(),
  mode: z.enum(['full', 'fill', 'today']).optional(),
  keepTicks: z.boolean().optional(),
});

export const dayOverrideImportRow = z.object({
  date: dateSchema,
  blocks: z.array(importRow).max(100),
  createdAt: z.string().max(40).optional(),
  updatedAt: z.string().max(40).optional(),
});

export const dayOverridePut = z.object({ blocks: z.array(importRow).max(100) });

export const taskBody = z.object({
  title: z.string().trim().min(1).max(120),
  startTime: timeSchema,
  durationMin: z.number().int().min(1).max(600),
  category: z.string().trim().min(1).max(60),
  art: z.string().trim().min(1).max(60),
  description: z.string().trim().max(600).default(''),
  details: z.array(z.string().trim().max(300)).max(5).default([]),
  clientId: clientIdSchema,
  date: dateSchema.optional(),
});

export const taskPatch = taskBody.partial().omit({ clientId: true, date: true });

export const settingsPatch = z.object({
  name: z.string().trim().min(1).max(60).nullable().optional(),
  theme: z.enum(['light', 'dark']).optional(),
  taskSound: z.boolean().optional(),
  timerSound: z.boolean().optional(),
  focusMin: z.number().int().min(1).max(180).optional(),
  shortMin: z.number().int().min(1).max(60).optional(),
  longMin: z.number().int().min(1).max(90).optional(),
  timezone: z.string().trim().min(1).max(80).optional(),
  dayStart: timeStepSchema.optional(),
  dayEnd: timeStepSchema.optional(),
}).refine((value) => Object.keys(value).length > 0, 'Nothing to save.');

export const dayTaskIdSchema = z.coerce.number().int().refine((value) => value !== 0, 'Use a block id.');
export const paramsDate = z.object({ date: dateSchema });
export const paramsTask = z.object({ taskId: dayTaskIdSchema });
export const paramsId = z.object({ id: idSchema });
export const paramsKind = z.object({
  date: dateSchema,
  kind: z.enum(['memory', 'focus', 'reading', 'learn', 'reflect']),
});

export const trainBody = z.object({
  payload: z.union([z.record(z.string(), z.unknown()), z.array(z.unknown()), z.string()]),
  passed: z.boolean().default(false),
});

export const focusBody = z.object({
  date: dateSchema,
  minutes: z.number().int().min(1).max(180),
  clientId: clientIdSchema,
});

export const goalBody = z.object({
  date: dateSchema,
  text: z.string().trim().min(1).max(300),
  clientId: clientIdSchema,
});

export const goalPatch = z.object({
  text: z.string().trim().min(1).max(300).optional(),
  done: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, 'Nothing to save.');

export const noteBody = z.object({
  text: z.string().trim().min(1).max(4000),
  createdAt: z.string().max(40).optional(),
  clientId: clientIdSchema,
});

export const importBody = z.object({
  version: z.literal(1),
  profile: z.object({
    name: z.string().trim().max(60).nullable().default(null),
    theme: z.enum(['light', 'dark']).default('light'),
    taskSound: z.boolean().default(true),
    timerSound: z.boolean().default(true),
    focusMin: z.number().int().min(1).max(180).default(25),
    shortMin: z.number().int().min(1).max(60).default(5),
    longMin: z.number().int().min(1).max(90).default(15),
    timezone: z.string().trim().max(80).default('local'),
    dayStart: timeStepSchema.default('06:00'),
    dayEnd: timeStepSchema.default('22:00'),
  }),
  tasks: z.array(importRow).max(500),
  completions: z.array(importRow).max(20000),
  dayTotals: z.array(importRow).max(20000),
  focusSessions: z.array(importRow).max(20000),
  trainEntries: z.array(importRow).max(20000),
  goals: z.array(importRow).max(20000),
  notes: z.array(importRow).max(20000),
  badges: z.array(importRow).max(100),
  plannerAnswers: plannerAnswersSchema.nullable().optional(),
  plans: z.array(planImportRow).max(10).default([]),
  dayOverrides: z.array(dayOverrideImportRow).max(400).default([]),
});
