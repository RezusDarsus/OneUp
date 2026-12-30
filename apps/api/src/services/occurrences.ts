import type { Goal, GoalParticipant, TaskDefinition } from '@prisma/client';
import type { DbClient } from '../capabilities/types.js';
import { type DayString, addDays, maxDay, minDay, todayIn } from '../domain/dates.js';
import { occurrenceDays, parseRecurrenceConfig, type TaskSchedule } from '../domain/recurrence.js';
import type { ParticipantScoreInput } from '../domain/scoring.js';
import type { RecurrenceType } from '../domain/enums.js';
import { prisma } from '../lib/prisma.js';
import { stampForNewOccurrence } from './progression.js';

/** How far ahead of today occurrences are materialised. */
const LOOKAHEAD_DAYS = 14;

export function scheduleOf(task: TaskDefinition): TaskSchedule {
  return {
    recurrenceType: task.recurrenceType as RecurrenceType,
    recurrenceConfig: parseRecurrenceConfig(task.recurrenceConfig),
    startDate: task.startDate,
    endDate: task.endDate,
  };
}

/** The current challenge day for a goal, in the goal's own timezone. */
export function goalToday(goal: Pick<Goal, 'timezone'>, now = new Date()): DayString {
  return todayIn(goal.timezone, now);
}

/**
 * The window a participant is scored over: never before the goal started or
 * before they joined, never after they left or after the deadline.
 *
 * `to` caps the *reported* range at `today`, while `eligibilityEnd` records the
 * participant's true last eligible day (`leftOn` / `deadline`, or `null` while
 * ongoing) so weekly-quota tasks keep their full Mon–Sun horizon.
 */
export function scoringWindow(
  goal: Pick<Goal, 'startDate' | 'deadline'>,
  participant: Pick<GoalParticipant, 'joinedOn' | 'leftOn'>,
  today: DayString,
): { from: DayString; to: DayString; eligibilityEnd: DayString | null } {
  const from = maxDay(goal.startDate, participant.joinedOn);
  let eligibilityEnd: DayString | null = null;
  if (participant.leftOn) eligibilityEnd = participant.leftOn;
  if (goal.deadline) {
    eligibilityEnd = eligibilityEnd ? minDay(eligibilityEnd, goal.deadline) : goal.deadline;
  }
  const to = eligibilityEnd ? minDay(today, eligibilityEnd) : today;
  return { from, to, eligibilityEnd };
}

/**
 * Materialise the TaskOccurrence rows a participant should have.
 *
 * Occurrences are generated lazily (on read) rather than by a cron job, so the
 * app has no background scheduler to keep alive and a participant who joins mid
 * challenge immediately gets their own rows — never anyone else's.
 */
export async function ensureOccurrences(
  goalId: string,
  participantIds?: string[],
  now = new Date(),
  client: DbClient = prisma,
): Promise<void> {
  const goal = await client.goal.findUnique({
    where: { id: goalId },
    include: {
      // The progression plan comes along for the ride so each new day can be born
      // with its stage target already stamped on it.
      tasks: {
        where: { archivedAt: null },
        include: { progression: { include: { stages: true } } },
      },
      participants: participantIds
        ? { where: { id: { in: participantIds }, status: 'ACTIVE' } }
        : { where: { status: 'ACTIVE' } },
    },
  });
  if (!goal || goal.tasks.length === 0 || goal.participants.length === 0) return;

  const today = goalToday(goal, now);
  const horizon = addDays(today, LOOKAHEAD_DAYS);

  const rows: Array<{
    taskDefinitionId: string;
    participantId: string;
    dueDate: DayString;
    progressionStageIndex?: number;
    progressionTarget?: number;
  }> = [];

  for (const participant of goal.participants) {
    const from = maxDay(goal.startDate, participant.joinedOn);
    let to = horizon;
    if (participant.leftOn) to = minDay(to, participant.leftOn);
    if (goal.deadline) to = minDay(to, goal.deadline);
    if (to < from) continue;

    for (const task of goal.tasks) {
      const stamp = stampForNewOccurrence(task.progression);
      for (const dueDate of occurrenceDays(scheduleOf(task), from, to)) {
        rows.push({
          taskDefinitionId: task.id,
          participantId: participant.id,
          dueDate,
          ...(stamp ?? {}),
        });
      }
    }
  }

  if (rows.length === 0) return;

  // Bound the lookup to the exact date range we are materialising rather than
  // loading every historical occurrence ever created, and pass
  // `skipDuplicates: true` so concurrent reads racing on the same day or join
  // never collide on the (taskDefinitionId, participantId, dueDate) unique index.
  let minDue = rows[0]!.dueDate;
  let maxDue = rows[0]!.dueDate;
  for (const r of rows) {
    if (r.dueDate < minDue) minDue = r.dueDate;
    if (r.dueDate > maxDue) maxDue = r.dueDate;
  }

  const existing = await client.taskOccurrence.findMany({
    where: {
      participantId: { in: goal.participants.map((p) => p.id) },
      taskDefinitionId: { in: goal.tasks.map((t) => t.id) },
      dueDate: { gte: minDue, lte: maxDue },
    },
    select: { taskDefinitionId: true, participantId: true, dueDate: true },
  });
  const seen = new Set(
    existing.map((o) => `${o.taskDefinitionId}|${o.participantId}|${o.dueDate}`),
  );

  const missing = rows.filter(
    (r) => !seen.has(`${r.taskDefinitionId}|${r.participantId}|${r.dueDate}`),
  );
  if (missing.length === 0) return;

  await client.taskOccurrence.createMany({ data: missing, skipDuplicates: true });
}

/**
 * Pure helper to build a participant's scoring input from pre-fetched
 * completions (used by batched leaderboard/list queries to avoid N+1 reads).
 */
export function buildScoreInputFromCompletions(
  goal: Pick<Goal, 'startDate' | 'deadline'>,
  participant: Pick<GoalParticipant, 'joinedOn' | 'leftOn'>,
  today: DayString,
  taskRows: TaskDefinition[],
  completed: Array<{ taskDefinitionId: string; dueDate: DayString }>,
): ParticipantScoreInput {
  const { from, to, eligibilityEnd } = scoringWindow(goal, participant, today);

  return {
    tasks: taskRows.map((task) => ({ taskId: task.id, schedule: scheduleOf(task) })),
    completions: completed.map((o) => ({ taskId: o.taskDefinitionId, day: o.dueDate })),
    from,
    to,
    eligibilityEnd,
  };
}

/**
 * Assemble the pure scoring input for one participant. Everything the product
 * shows about progress — today's percentage, goal progress, streaks and both
 * leaderboards — is derived from this one shape.
 */
export async function buildScoreInput(
  goal: Pick<Goal, 'id' | 'startDate' | 'deadline' | 'timezone'>,
  participant: Pick<GoalParticipant, 'id' | 'joinedOn' | 'leftOn'>,
  today: DayString,
  tasks?: TaskDefinition[],
): Promise<ParticipantScoreInput> {
  const taskRows =
    tasks ??
    (await prisma.taskDefinition.findMany({ where: { goalId: goal.id, archivedAt: null } }));

  const { from, to } = scoringWindow(goal, participant, today);

  const completed =
    to < from
      ? []
      : await prisma.taskOccurrence.findMany({
          where: {
            participantId: participant.id,
            status: 'COMPLETED',
            dueDate: { gte: from, lte: to },
          },
          select: { taskDefinitionId: true, dueDate: true },
        });

  return buildScoreInputFromCompletions(goal, participant, today, taskRows, completed);
}
