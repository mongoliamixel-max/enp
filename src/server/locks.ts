// Database-backed mutual exclusion that works on MySQL and MariaDB (no
// advisory locks, no engine-specific functions): a row per lock name with an
// expiry. Acquire = insert the row, or take it over only if it has expired
// (a single conditional UPDATE, atomic under InnoDB row locking).
// A crashed holder never blocks forever: the lock simply expires.
import crypto from "crypto";
import { prisma } from "@/server/db";
import { isUniqueViolation } from "@/server/audit";

export type Lock = { name: string; owner: string };

export async function acquireLock(name: string, ttlMs: number, now = new Date()): Promise<Lock | null> {
  const owner = `${process.pid}-${crypto.randomUUID()}`;
  const lockedUntil = new Date(now.getTime() + ttlMs);
  try {
    await prisma.jobLock.create({ data: { name, owner, lockedUntil, acquiredAt: now } });
    return { name, owner };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
  }
  const r = await prisma.jobLock.updateMany({ where: { name, lockedUntil: { lt: now } }, data: { owner, lockedUntil, acquiredAt: now } });
  return r.count === 1 ? { name, owner } : null;
}

/** Extend a lock we still hold (long runs). Returns false if it was lost. */
export async function renewLock(lock: Lock, ttlMs: number): Promise<boolean> {
  const r = await prisma.jobLock.updateMany({ where: { name: lock.name, owner: lock.owner }, data: { lockedUntil: new Date(Date.now() + ttlMs) } });
  return r.count === 1;
}

export async function releaseLock(lock: Lock) {
  await prisma.jobLock.updateMany({ where: { name: lock.name, owner: lock.owner }, data: { lockedUntil: new Date(0) } });
}

/** Run fn while holding the lock; returns null (without running) if someone else holds it. */
export async function withLock<T>(name: string, ttlMs: number, fn: (lock: Lock) => Promise<T>): Promise<T | null> {
  const lock = await acquireLock(name, ttlMs);
  if (!lock) return null;
  try {
    return await fn(lock);
  } finally {
    await releaseLock(lock).catch(() => {});
  }
}
