/**
 * Reproducible PostgreSQL benchmark comparing:
 *   - Legacy N+1 leaderboard scoring (1 unbounded query per participant + 4x scoreRange passes)
 *   - Batched leaderboard scoring (1 batched query + composite index + single-pass summarizeParticipant)
 *
 * Usage:
 *   DATABASE_URL="postgresql://..." npx tsx apps/api/scripts/bench-leaderboard.ts [participants=500] [days=60]
 */
import { PrismaClient } from '@prisma/client';
import { performance } from 'node:perf_hooks';
import { addDays, todayIn } from '../src/domain/dates.js';
import {
  averageScore,
  computeStreak,
  dailyScore,
  goalProgress,
  rankLeaderboard,
  summarizeParticipant,
} from '../src/domain/scoring.js';
import { buildScoreInputFromCompletions, scheduleOf, scoringWindow } from '../src/services/occurrences.js';

const PARTICIPANTS = Number(process.argv[2] ?? 500);
const HISTORY_DAYS = Number(process.argv[3] ?? 60);
const ITERATIONS = Number(process.argv[4] ?? 15);

let queryCount = 0;
const prisma = new PrismaClient({
  log: [{ emit: 'event', level: 'query' }],
});
prisma.$on('query', () => {
  queryCount++;
});

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx]!.toFixed(2));
}

function summarizeTimings(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((s, x) => s + x, 0) / samples.length;
  return {
    meanMs: Number(mean.toFixed(2)),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
  };
}

async function main() {
  const tag = `bench-${Date.now()}`;
  const today = todayIn('UTC');
  const startDate = addDays(today, -(HISTORY_DAYS - 1));

  console.log(`Seeding ${PARTICIPANTS} participants x 5 tasks x ${HISTORY_DAYS} days...`);
  const userIds: string[] = [];
  const usersData = Array.from({ length: PARTICIPANTS }, (_, i) => {
    const id = `${tag}-u-${i}`;
    userIds.push(id);
    return {
      id,
      email: `${tag}-${i}@bench.local`,
      passwordHash: '$2a$10$CwTycUXWue0Thq9StjUM0uJ8u1uC6oF7dY2G0p2y9W4zQ7bP5y8iG',
      name: `Bench User ${i}`,
    };
  });
  await prisma.user.createMany({ data: usersData });
  await prisma.profile.createMany({
    data: userIds.map((userId) => ({ userId, timezone: 'UTC' })),
  });

  const goal = await prisma.goal.create({
    data: {
      ownerId: userIds[0]!,
      title: `Benchmark Challenge (${PARTICIPANTS} users)`,
      category: 'FITNESS',
      visibility: 'PUBLIC',
      targetType: 'HABIT',
      timezone: 'UTC',
      startDate,
      tasks: {
        create: [
          { title: 'Daily Walk', recurrenceType: 'EVERY_DAY', recurrenceConfig: '{}', startDate, reward: 10 },
          { title: 'Hydration', recurrenceType: 'EVERY_DAY', recurrenceConfig: '{}', startDate, reward: 10 },
          { title: 'Gym 3x/wk', recurrenceType: 'TIMES_PER_WEEK', recurrenceConfig: '{"timesPerWeek":3}', startDate, reward: 15 },
          { title: 'MWF Stretch', recurrenceType: 'SPECIFIC_WEEKDAYS', recurrenceConfig: '{"weekdays":[1,3,5]}', startDate, reward: 10 },
          { title: 'Read 20m', recurrenceType: 'EVERY_DAY', recurrenceConfig: '{}', startDate, reward: 10 },
        ],
      },
    },
    include: { tasks: true },
  });

  const participantRows = userIds.map((userId, i) => ({
    id: `${tag}-p-${i}`,
    goalId: goal.id,
    userId,
    role: i === 0 ? 'OWNER' : 'MEMBER',
    status: 'ACTIVE',
    joinedOn: startDate,
  }));
  await prisma.goalParticipant.createMany({ data: participantRows });

  // Seed ~50% completed occurrences across the history window in chunks.
  const occBatch: Array<{
    taskDefinitionId: string;
    participantId: string;
    dueDate: string;
    status: string;
  }> = [];
  for (let pIdx = 0; pIdx < participantRows.length; pIdx++) {
    const participantId = participantRows[pIdx]!.id;
    for (let d = 0; d < HISTORY_DAYS; d++) {
      const dueDate = addDays(startDate, d);
      for (let tIdx = 0; tIdx < goal.tasks.length; tIdx++) {
        if ((pIdx + d + tIdx) % 2 === 0) {
          occBatch.push({
            taskDefinitionId: goal.tasks[tIdx]!.id,
            participantId,
            dueDate,
            status: 'COMPLETED',
          });
        }
      }
    }
  }
  for (let i = 0; i < occBatch.length; i += 10_000) {
    await prisma.taskOccurrence.createMany({ data: occBatch.slice(i, i + 10_000) });
  }
  console.log(`Seeded ${occBatch.length.toLocaleString()} completed TaskOccurrence rows.`);

  try {
    async function runLegacyNPlusOne() {
      const g = await prisma.goal.findUniqueOrThrow({
        where: { id: goal.id },
        include: {
          participants: { where: { status: 'ACTIVE' }, include: { user: { include: { profile: true } } } },
          tasks: { where: { archivedAt: null } },
        },
      });
      const rows = await Promise.all(
        g.participants.map(async (participant) => {
          const completed = await prisma.taskOccurrence.findMany({
            where: { participantId: participant.id, status: 'COMPLETED' },
            select: { taskDefinitionId: true, dueDate: true },
          });
          const { from, to, eligibilityEnd } = scoringWindow(g, participant, today);
          const input = {
            tasks: g.tasks.map((task) => ({ taskId: task.id, schedule: scheduleOf(task) })),
            completions: completed.map((o) => ({ taskId: o.taskDefinitionId, day: o.dueDate })),
            from,
            to,
            eligibilityEnd,
          };
          const day = dailyScore(input, today);
          const avg = averageScore(input, today);
          const streak = computeStreak(input, today);
          const progress = goalProgress(input, today);
          return {
            participantId: participant.id,
            userId: participant.userId,
            name: participant.user.name,
            avatarEmoji: participant.user.profile?.avatarEmoji ?? '🐱',
            percent: avg.percent,
            completed: day.completed,
            required: day.required,
            currentStreak: streak.current,
            totalCompleted: progress.completedOccurrences,
          };
        }),
      );
      return rankLeaderboard(rows);
    }

    async function runOptimizedBatched() {
      const g = await prisma.goal.findUniqueOrThrow({
        where: { id: goal.id },
        include: {
          participants: { where: { status: 'ACTIVE' }, include: { user: { include: { profile: true } } } },
          tasks: { where: { archivedAt: null } },
        },
      });
      const completedRows = await prisma.taskOccurrence.findMany({
        where: {
          participantId: { in: g.participants.map((p) => p.id) },
          status: 'COMPLETED',
          dueDate: { gte: g.startDate, lte: today },
        },
        select: { participantId: true, taskDefinitionId: true, dueDate: true },
      });
      const byP = new Map<string, Array<{ taskDefinitionId: string; dueDate: string }>>();
      for (const row of completedRows) {
        let list = byP.get(row.participantId);
        if (!list) { list = []; byP.set(row.participantId, list); }
        list.push({ taskDefinitionId: row.taskDefinitionId, dueDate: row.dueDate });
      }
      const rows = g.participants.map((participant) => {
        const input = buildScoreInputFromCompletions(g, participant, today, g.tasks, byP.get(participant.id) ?? []);
        const { today: day, average: avg, streak, progress } = summarizeParticipant(input, today);
        return {
          participantId: participant.id,
          userId: participant.userId,
          name: participant.user.name,
          avatarEmoji: participant.user.profile?.avatarEmoji ?? '🐱',
          percent: avg.percent,
          completed: day.completed,
          required: day.required,
          currentStreak: streak.current,
          totalCompleted: progress.completedOccurrences,
        };
      });
      return rankLeaderboard(rows);
    }

    // Warmup + verify identical ranking output
    const legacyOut = await runLegacyNPlusOne();
    const optOut = await runOptimizedBatched();
    if (JSON.stringify(legacyOut) !== JSON.stringify(optOut)) {
      throw new Error('Parity mismatch between legacy and optimized leaderboard!');
    }

    const legacyTimes: number[] = [];
    let legacyQueriesPerRun = 0;
    for (let i = 0; i < ITERATIONS; i++) {
      queryCount = 0;
      const t0 = performance.now();
      await runLegacyNPlusOne();
      legacyTimes.push(performance.now() - t0);
      legacyQueriesPerRun = queryCount;
    }

    const optTimes: number[] = [];
    let optQueriesPerRun = 0;
    for (let i = 0; i < ITERATIONS; i++) {
      queryCount = 0;
      const t0 = performance.now();
      await runOptimizedBatched();
      optTimes.push(performance.now() - t0);
      optQueriesPerRun = queryCount;
    }

    const legacyStats = summarizeTimings(legacyTimes);
    const optStats = summarizeTimings(optTimes);
    console.log(
      JSON.stringify(
        {
          dataset: { participants: PARTICIPANTS, tasks: 5, historyDays: HISTORY_DAYS, completedRows: occBatch.length, iterations: ITERATIONS },
          legacyNPlusOne: { sqlQueries: legacyQueriesPerRun, ...legacyStats },
          optimizedBatched: { sqlQueries: optQueriesPerRun, ...optStats },
          speedupMean: Number((legacyStats.meanMs / optStats.meanMs).toFixed(2)),
          speedupP95: Number((legacyStats.p95Ms / optStats.p95Ms).toFixed(2)),
          queryReductionPct: Number((((legacyQueriesPerRun - optQueriesPerRun) / legacyQueriesPerRun) * 100).toFixed(2)),
          parityVerified: true,
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.goal.delete({ where: { id: goal.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
