import { describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma.js';
import { ensureOccurrences } from '../services/occurrences.js';
import { createPasswordResetToken, consumePasswordResetToken } from '../lib/auth.js';
import { useHarness } from './harness.js';

const h = useHarness();

describe('concurrency & idempotency invariants (PostgreSQL)', () => {
  it('handles 10 concurrent ensureOccurrences calls without P2002 failures', async () => {
    const user = await h.createUser({ name: 'Race Tester' });
    const { goal } = await h.ok<{ goal: { id: string } }>(user, 'POST', '/api/goals', {
      title: 'Concurrent Occurrence Goal',
      category: 'FITNESS',
      visibility: 'PRIVATE',
      targetType: 'HABIT',
      tasks: [
        { title: 'Daily Walk', recurrenceType: 'EVERY_DAY', recurrenceConfig: {}, reward: 10 },
      ],
    });

    await prisma.taskOccurrence.deleteMany({ where: { taskDefinition: { goalId: goal.id } } });
    await expect(
      Promise.all(Array.from({ length: 10 }, () => ensureOccurrences(goal.id))),
    ).resolves.toBeDefined();

    const count = await prisma.taskOccurrence.count({ where: { taskDefinition: { goalId: goal.id } } });
    expect(count).toBeGreaterThan(0);
  });

  it('awards coins exactly once under 10 concurrent task-completion requests', async () => {
    const user = await h.createUser({ name: 'Coin Tester' });
    await h.ok(user, 'POST', '/api/goals', {
      title: 'Concurrent Completion Goal',
      category: 'STUDY',
      visibility: 'PRIVATE',
      targetType: 'HABIT',
      tasks: [
        { title: 'Read 10 pages', recurrenceType: 'EVERY_DAY', recurrenceConfig: {}, reward: 15 },
      ],
    });

    const today = await h.ok<{ groups: Array<{ tasks: Array<{ occurrenceId: string }> }> }>(
      user,
      'GET',
      '/api/today',
    );
    const occurrenceId = today.groups[0]!.tasks[0]!.occurrenceId;

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        h.ok<{ ok: boolean }>(user, 'POST', `/api/task-occurrences/${occurrenceId}/complete`),
      ),
    );
    for (const res of responses) expect(res.ok).toBe(true);

    const rewards = await prisma.rewardTransaction.findMany({
      where: { taskOccurrenceId: occurrenceId },
    });
    expect(rewards).toHaveLength(1);
  });

  it('consumes a password reset token exactly once under 10 concurrent attempts', async () => {
    const user = await h.createUser({ name: 'Reset Tester' });
    const token = await createPasswordResetToken(user.id);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => consumePasswordResetToken(token)),
    );
    const winners = results.filter((uid) => uid !== null);
    expect(winners).toHaveLength(1);
    expect(winners[0]).toBe(user.id);
  });
});
