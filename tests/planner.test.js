import { describe, it, expect } from 'vitest';
import { CAREER_ANSWERS } from '../src/data/careerProfiles.js';
import {
  CHRONOTYPES,
  GOALS,
  OBSTACLES,
  buildPlan,
  dayLength,
  fitDay,
  peakWindow,
} from '../src/planner/engine.js';

const answersFor = (overrides = {}) => ({
  career: 'Software developer',
  chronotype: 'Right after waking',
  dayStart: '06:00',
  dayEnd: '22:00',
  focusHours: 3,
  obstacle: '',
  goals: [],
  seed: 1,
  ...overrides,
});

function addClock(time, minutes) {
  const [hour, minute] = time.split(':').map(Number);
  const total = (hour * 60 + minute + minutes) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function assertValid(plan, answers) {
  expect(plan.blocks.length).toBeGreaterThanOrEqual(10);
  expect(plan.blocks.length).toBeLessThanOrEqual(22);

  const sorted = [...plan.blocks].sort((a, b) => a.offset - b.offset);
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    expect(previous.offset + previous.durationMin).toBeLessThanOrEqual(sorted[index].offset);
  }

  const sleep = plan.blocks.find((block) => block.kind === 'sleep');
  expect(sleep).toBeTruthy();
  expect(sleep.taskId).toBe(50);
  expect(sleep.offset).toBe(dayLength(answers.dayStart, answers.dayEnd));
  expect(sleep.offset + sleep.durationMin).toBe(1440);
  if (sleep.durationMin < 450) {
    expect(plan.warnings.some((warning) => /7 hours/i.test(warning))).toBe(true);
  }

  const peak = peakWindow(answers.dayStart, answers.dayEnd, answers.chronotype, answers.focusHours, answers.obstacle);
  plan.blocks
    .filter((block) => block.kind === 'deep')
    .forEach((block) => {
      expect(block.offset).toBeGreaterThanOrEqual(peak.from);
      expect(block.offset + block.durationMin).toBeLessThanOrEqual(peak.to);
    });

  const hardEnd = dayLength(answers.dayStart, answers.dayEnd) - 180;
  plan.blocks
    .filter((block) => block.taskId === 32 || block.taskId === 33)
    .forEach((block) => {
      expect(block.offset + block.durationMin).toBeLessThanOrEqual(hardEnd);
    });
}

describe('planner engine', () => {
  it('builds a valid plan for 8 careers × 5 chronotypes × 5 obstacles', () => {
    for (const career of CAREER_ANSWERS) {
      for (const chronotype of CHRONOTYPES) {
        for (const obstacle of OBSTACLES) {
          const answers = answersFor({ career, chronotype, obstacle });
          assertValid(buildPlan(answers), answers);
        }
      }
    }
  });

  it('fits a short 08:00–20:00 day and trims optional blocks in order', () => {
    const answers = answersFor({
      dayStart: '08:00',
      dayEnd: '20:00',
      focusHours: 6,
      obstacle: OBSTACLES[0],
      goals: [GOALS[5], GOALS[4]],
      seed: 2,
    });
    const plan = buildPlan(answers);
    assertValid(plan, answers);

    const trimmed = plan.warnings.filter((warning) => warning.startsWith('I trimmed'));
    expect(trimmed.length).toBeGreaterThan(0);
    const projectIndex = trimmed.findIndex((warning) => warning.includes('build your project'));
    const freeIndex = trimmed.findIndex((warning) => warning.includes('free time'));
    if (projectIndex >= 0 && freeIndex >= 0) expect(projectIndex).toBeLessThan(freeIndex);
  });

  it('schedules a night-shift day across midnight', () => {
    const answers = answersFor({
      career: 'Medical / health student',
      chronotype: 'Afternoon',
      dayStart: '22:00',
      dayEnd: '10:00',
      focusHours: 4,
      obstacle: OBSTACLES[4],
      goals: [GOALS[1]],
    });
    const plan = buildPlan(answers);
    assertValid(plan, answers);

    const sleep = plan.blocks.find((block) => block.kind === 'sleep');
    expect(sleep.startTime).toBe('10:00');
    expect(sleep.endTime).toBe('22:00');
    expect(sleep.durationMin).toBe(720);
    expect(plan.blocks.every((block) => block.offset >= 0 && block.offset + block.durationMin <= 1440)).toBe(true);
  });

  it('keeps deep work inside the sharpest-hours window', () => {
    for (const chronotype of CHRONOTYPES) {
      for (const focusHours of [2, 4, 6]) {
        const answers = answersFor({ chronotype, focusHours, career: 'University student' });
        const plan = buildPlan(answers);
        const peak = peakWindow(answers.dayStart, answers.dayEnd, chronotype, focusHours, answers.obstacle);
        const deep = plan.blocks.filter((block) => block.kind === 'deep');
        expect(deep.length).toBeGreaterThan(0);
        deep.forEach((block) => {
          expect(block.offset).toBeGreaterThanOrEqual(peak.from);
          expect(block.offset + block.durationMin).toBeLessThanOrEqual(peak.to);
        });
      }
    }
  });

  it('never puts hard exercise within three hours of sleep', () => {
    for (const career of CAREER_ANSWERS) {
      for (const chronotype of CHRONOTYPES) {
        const answers = answersFor({ career, chronotype, goals: [GOALS[0], GOALS[1]] });
        assertValid(buildPlan(answers), answers);
      }
    }
  });

  it('caps a minimum-day plan at 70 percent of waking hours', () => {
    const windows = [
      { dayStart: '06:00', dayEnd: '22:00' },
      { dayStart: '08:00', dayEnd: '20:00' },
      { dayStart: '22:00', dayEnd: '10:00' },
    ];
    for (const window of windows) {
      const answers = answersFor({
        ...window,
        obstacle: OBSTACLES[2],
        goals: [GOALS[5], GOALS[4]],
        focusHours: 5,
      });
      const plan = buildPlan(answers);
      assertValid(plan, answers);

      const active = plan.blocks
        .filter((block) => block.kind !== 'sleep')
        .reduce((sum, block) => sum + block.durationMin, 0);
      expect(active).toBeLessThanOrEqual(dayLength(window.dayStart, window.dayEnd) * 0.7);
      expect(plan.blocks.filter((block) => block.minimumDay)).toHaveLength(5);
    }
  });

  it('repeats a seed and changes with a new seed', () => {
    const answers = answersFor({ seed: 7, goals: [GOALS[0], GOALS[2]] });
    const first = buildPlan(answers);
    const repeat = buildPlan({ ...answers, seed: 7 });
    const other = buildPlan({ ...answers, seed: 8 });
    expect(repeat).toEqual(first);
    expect(other).not.toEqual(first);
  });

  it('fits blocks to a new day window with Fit my day', () => {
    const original = buildPlan(answersFor());
    const shifted = fitDay(
      original.blocks,
      { dayStart: '06:00', dayEnd: '22:00' },
      { dayStart: '07:00', dayEnd: '23:00' },
    );

    expect(shifted.blocks).toHaveLength(original.blocks.length);
    shifted.blocks.forEach((block, index) => {
      expect(block.startTime).toBe(addClock(original.blocks[index].startTime, 60));
    });
    expect(shifted.blocks.at(-1).startTime).toBe('23:00');

    const shorter = fitDay(
      original.blocks,
      { dayStart: '06:00', dayEnd: '22:00' },
      { dayStart: '08:00', dayEnd: '20:00' },
    );
    const sorted = [...shorter.blocks].sort((a, b) => a.offset - b.offset);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index - 1].offset + sorted[index - 1].durationMin).toBeLessThanOrEqual(sorted[index].offset);
    }
    expect(sorted.at(-1).startTime).toBe('20:00');
    expect(sorted[0].offset).toBe(0);
  });
});
