import { createHash } from 'node:crypto';
import type { DayString } from '../domain/dates.js';

const DEFAULT_STUDYOS_URL = 'http://127.0.0.1:8081';
const BRIDGE_TIMEOUT_MS = 4_000;

export function studyOsBaseUrl(): string {
  return (process.env.STUDYOS_URL?.trim() || DEFAULT_STUDYOS_URL).replace(/\/+$/, '');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Deterministically map a OneUp Prisma CUID string to a canonical RFC-4122 UUID
 * so StudyOS's UUID-typed PostgreSQL columns accept OneUp user/goal/task IDs
 * idempotently without schema drift. Existing UUIDs pass through unchanged.
 */
export function toStudyOsUuid(id: string): string {
  const trimmed = id.trim();
  if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  const hash = createHash('sha256').update(`oneup:${trimmed}`).digest();
  // Set version 5 (0101) and RFC 4122 variant (10xx)
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

async function studyOsFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
  const bridgeSecret = process.env.STUDYOS_BRIDGE_SECRET?.trim();
  try {
    const res = await fetch(`${studyOsBaseUrl()}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(bridgeSecret ? { 'X-OneUp-Bridge-Secret': bridgeSecret } : {}),
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`StudyOS ${res.status}${text ? `: ${text.slice(0, 200)}` : ''}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export interface StudyOsHealth {
  online: boolean;
  baseUrl: string;
  embedPath: string;
  detail: string;
}

export async function getStudyOsHealth(): Promise<StudyOsHealth> {
  const baseUrl = studyOsBaseUrl();
  try {
    await studyOsFetch<unknown>('/api/health');
    return {
      online: true,
      baseUrl,
      embedPath: '/study/index.html',
      detail: 'StudyOS Java/Spring Boot engine connected',
    };
  } catch {
    return {
      online: false,
      baseUrl,
      embedPath: '/study/index.html',
      detail: 'StudyOS backend offline — UI shell is mounted at /study/ and will connect automatically when StudyOS starts on port 8081.',
    };
  }
}

export interface ActivateStudyWorkspaceInput {
  userId: string;
  goalId: string;
  title: string;
  description: string;
  deadline: DayString | null;
}

export async function activateStudyWorkspace(input: ActivateStudyWorkspaceInput) {
  return studyOsFetch<{
    status: string;
    workspace: { id: string; title: string; type?: string } | null;
    message: string;
  }>('/api/integrations/goalify/activate', {
    method: 'POST',
    body: JSON.stringify({
      userId: toStudyOsUuid(input.userId),
      goalifyGoalId: toStudyOsUuid(input.goalId),
      title: input.title,
      description: input.description,
      enabled: true,
      targetDate: input.deadline,
    }),
  });
}

export async function fetchStudyRecommendations(workspaceId: string, availableMinutes = 60) {
  const clamped = Math.max(10, Math.min(480, Math.round(availableMinutes)));
  return studyOsFetch<unknown>(
    `/api/integrations/goalify/workspaces/${encodeURIComponent(workspaceId)}/recommendations?availableMinutes=${clamped}`,
  );
}
