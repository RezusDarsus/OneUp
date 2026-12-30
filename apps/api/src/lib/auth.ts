import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { prisma } from './prisma.js';
import { unauthorized } from './errors.js';

const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'goalify_session';

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);
export const verifyPassword = (plain: string, hash: string) => bcrypt.compare(plain, hash);

/** Sessions are stored as a SHA-256 hash, so a database leak yields no usable tokens. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await prisma.session.create({ data: { userId, tokenHash: hashToken(token), expiresAt } });
  return token;
}

export async function resolveSession(token: string | undefined) {
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: { include: { profile: true } } },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() < Date.now()) {
    await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  return session;
}

export async function destroySession(token: string | undefined) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

// --------------------------------------------------------- password resets

/**
 * Reset tokens are deliberately separate from sessions.
 *
 * Holding a reset token must NOT log you in — it only authorises setting a new
 * password, once, within a short window. Issuing one must not create a usable
 * session for an account whose owner never asked for it.
 */
const RESET_TTL_MINUTES = 60;

export async function createPasswordResetToken(userId: string): Promise<string> {
  // Any earlier outstanding request is invalidated by a new one.
  await prisma.passwordResetToken.deleteMany({ where: { userId, usedAt: null } });

  const token = randomBytes(32).toString('hex');
  await prisma.passwordResetToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + RESET_TTL_MINUTES * 60_000),
    },
  });
  return token;
}

/**
 * Atomically consume a reset token so two concurrent requests with the same
 * link can never both succeed (TOCTOU-safe).
 */
export async function consumePasswordResetToken(token: string): Promise<string | null> {
  const tokenHash = hashToken(token);
  const now = new Date();
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { tokenHash, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return null;
    const row = await tx.passwordResetToken.findUnique({
      where: { tokenHash },
      select: { userId: true },
    });
    return row?.userId ?? null;
  });
}

export function requireUser<T>(value: T | null | undefined): T {
  if (!value) throw unauthorized();
  return value;
}
