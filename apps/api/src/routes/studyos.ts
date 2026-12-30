import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { loadGoalForUser } from '../services/goals.js';
import {
  activateStudyWorkspace,
  fetchStudyRecommendations,
  getStudyOsHealth,
  toStudyOsUuid,
} from '../services/studyos.js';

export default async function studyOsRoutes(app: FastifyInstance) {
  /**
   * Unified StudyOS bridge status + the user's active STUDY goals ready to link.
   * Always returns 200 (degrades gracefully when the StudyOS JVM backend is offline).
   */
  app.get('/studyos/status', { preHandler: app.requireAuth }, async (req) => {
    const userId = req.user!.id;
    const [health, participations] = await Promise.all([
      getStudyOsHealth(),
      prisma.goalParticipant.findMany({
        where: { userId, status: 'ACTIVE', goal: { status: 'ACTIVE' } },
        include: {
          goal: {
            select: {
              id: true,
              title: true,
              description: true,
              category: true,
              deadline: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const studyGoals = participations
      .map((p) => p.goal)
      .filter((g) => g.category === 'STUDY')
      .map((g) => ({
        ...g,
        studyOsGoalUuid: toStudyOsUuid(g.id),
      }));

    return {
      health,
      studyOsUserUuid: toStudyOsUuid(userId),
      studyGoals,
    };
  });

  app.post('/studyos/goals/:goalId/activate', { preHandler: app.requireAuth }, async (req, reply) => {
    const { goalId } = z.object({ goalId: z.string().min(1) }).parse(req.params);
    const { goal } = await loadGoalForUser(goalId, req.user!.id, 'participate');

    try {
      const activation = await activateStudyWorkspace({
        userId: req.user!.id,
        goalId: goal.id,
        title: goal.title,
        description: goal.description,
        deadline: goal.deadline,
      });
      return {
        ok: true,
        goalId: goal.id,
        activation,
        workspaceUrl: activation.workspace?.id
          ? `/study/index.html?workspace=${encodeURIComponent(activation.workspace.id)}`
          : '/study/index.html',
      };
    } catch (err) {
      return reply.status(503).send({
        error: err instanceof Error ? err.message : 'StudyOS backend is currently unavailable',
        code: 'STUDYOS_UNAVAILABLE',
      });
    }
  });

  app.get('/studyos/workspaces/:workspaceId/recommendations', { preHandler: app.requireAuth }, async (req, reply) => {
    const { workspaceId } = z.object({ workspaceId: z.string().min(1) }).parse(req.params);
    const { availableMinutes } = z
      .object({ availableMinutes: z.coerce.number().int().min(10).max(480).default(60) })
      .parse(req.query ?? {});
    try {
      return await fetchStudyRecommendations(workspaceId, availableMinutes);
    } catch (err) {
      return reply.status(503).send({
        error: err instanceof Error ? err.message : 'StudyOS backend is currently unavailable',
        code: 'STUDYOS_UNAVAILABLE',
      });
    }
  });
}
