import { describe, expect, it } from 'vitest';
import { addDays, type DayString } from './dates.js';
import type { TaskSchedule } from './recurrence.js';
import {
  averageScore,
  computeStreak,
  dailyScore,
  goalProgress,
  rankLeaderboard,
  scoreForDay,
  summarizeParticipant,
  type ParticipantScoreInput,
} from './scoring.js';

/** Deterministic PRNG (Mulberry32) so property checks are 100% reproducible in CI. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomSchedule(rand: () => number, startDate: DayString): TaskSchedule {
  const roll = rand();
  if (roll < 0.25) {
    return { recurrenceType: 'EVERY_DAY', recurrenceConfig: {}, startDate, endDate: null };
  }
  if (roll < 0.55) {
    const timesPerWeek = 1 + Math.floor(rand() * 6);
    return { recurrenceType: 'TIMES_PER_WEEK', recurrenceConfig: { timesPerWeek }, startDate, endDate: null };
  }
  if (roll < 0.8) {
    const weekdays = [0, 1, 2, 3, 4, 5, 6].filter(() => rand() < 0.45);
    return {
      recurrenceType: 'SPECIFIC_WEEKDAYS',
      recurrenceConfig: { weekdays: weekdays.length ? weekdays : [1, 3, 5] },
      startDate,
      endDate: null,
    };
  }
  const intervalDays = 2 + Math.floor(rand() * 5);
  return { recurrenceType: 'EVERY_X_DAYS', recurrenceConfig: { intervalDays }, startDate, endDate: null };
}

describe('scoring property-based invariants (1,000 deterministic randomized trials)', () => {
  it('historical day scores never mutate as today advances without new completions', () => {
    const rand = mulberry32(0x5eed1001);
    const start: DayString = '2026-08-10'; // Monday

    for (let trial = 0; trial < 500; trial++) {
      const taskCount = 1 + Math.floor(rand() * 4);
      const tasks = Array.from({ length: taskCount }, (_, i) => ({
        taskId: `t${i}`,
        schedule: randomSchedule(rand, start),
      }));

      const completions: Array<{ taskId: string; day: DayString }> = [];
      for (let offset = 0; offset < 21; offset++) {
        const day = addDays(start, offset);
        for (const t of tasks) {
          if (rand() < 0.45) completions.push({ taskId: t.taskId, day });
        }
      }

      // Ongoing goal (eligibilityEnd: null) or fixed deadline in the future.
      const eligibilityEnd = rand() < 0.5 ? null : addDays(start, 28);
      const t1 = addDays(start, 14);
      const t2 = addDays(start, 20);

      const input1: ParticipantScoreInput = { tasks, completions, from: start, to: t1, eligibilityEnd };
      const input2: ParticipantScoreInput = { tasks, completions, from: start, to: t2, eligibilityEnd };

      // Every day in the first 14 days must have the exact same score at t1 and t2.
      for (let offset = 0; offset < 14; offset++) {
        const day = addDays(start, offset);
        expect(scoreForDay(input2, day)).toEqual(scoreForDay(input1, day));
      }
    }
  });

  it('single-pass summarizeParticipant matches all four independent scoring functions across 500 trials', () => {
    const rand = mulberry32(0x5eed2002);
    const start: DayString = '2026-08-03';

    for (let trial = 0; trial < 500; trial++) {
      const taskCount = 1 + Math.floor(rand() * 5);
      const tasks = Array.from({ length: taskCount }, (_, i) => ({
        taskId: `t${i}`,
        schedule: randomSchedule(rand, start),
      }));

      const span = 1 + Math.floor(rand() * 35);
      const today = addDays(start, span);
      const completions: Array<{ taskId: string; day: DayString }> = [];
      for (let offset = 0; offset <= span; offset++) {
        const day = addDays(start, offset);
        for (const t of tasks) {
          if (rand() < 0.5) completions.push({ taskId: t.taskId, day });
        }
      }

      const eligibilityEnd = rand() < 0.6 ? null : addDays(start, span + Math.floor(rand() * 14));
      const to = eligibilityEnd && eligibilityEnd < today ? eligibilityEnd : today;
      const input: ParticipantScoreInput = { tasks, completions, from: start, to, eligibilityEnd };

      const summary = summarizeParticipant(input, today);
      expect(summary.today).toEqual(dailyScore(input, today));
      expect(summary.average).toEqual(averageScore(input, today));
      expect(summary.streak).toEqual(computeStreak(input, today));
      expect(summary.progress).toEqual(goalProgress(input, today));
    }
  });

  it('rankLeaderboard is invariant under arbitrary input permutations', () => {
    const rand = mulberry32(0x5eed3003);
    for (let trial = 0; trial < 100; trial++) {
      const entries = Array.from({ length: 12 }, (_, i) => ({
        participantId: `p-${String(i).padStart(2, '0')}`,
        userId: `u-${i}`,
        name: `User ${i}`,
        avatarEmoji: '🐱',
        percent: rand() < 0.2 ? null : Math.round(rand() * 10) * 10,
        completed: Math.floor(rand() * 5),
        required: 5,
        currentStreak: Math.floor(rand() * 6),
        totalCompleted: Math.floor(rand() * 40),
      }));

      const baseline = rankLeaderboard(entries);
      const shuffled = [...entries].sort(() => rand() - 0.5);
      expect(rankLeaderboard(shuffled)).toEqual(baseline);
    }
  });
});
