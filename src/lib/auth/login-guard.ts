import "server-only";
import { hash, verify } from "argon2";
import { prisma } from "@/lib/db";
import { writeAudit } from "@/lib/audit/audit-log";

/**
 * Brute-force protection for the credentials sign-in.
 *
 * Two independent limits:
 *  - Per account: MAX_FAILED wrong passwords in a row lock the account for
 *    LOCK_MINUTES (stored on the User row, so it holds across restarts).
 *  - Per client IP: at most IP_MAX_ATTEMPTS sign-in attempts per IP_WINDOW_MS,
 *    whatever the account. Kept in memory: right for the single Render instance,
 *    and it resets on restart. Move it to the database or Redis before scaling out.
 *
 * Every refused attempt is written to the audit log as LOGIN_FAILED with the
 * reason, never with the password.
 */
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;
const IP_MAX_ATTEMPTS = 30;
const IP_WINDOW_MS = 15 * 60 * 1000;

export type FailReason =
  | "unknown_email"
  | "no_password"
  | "deactivated"
  | "locked"
  | "bad_password"
  | "wrong_entrance"
  | "rate_limited";

const ipHits = new Map<string, number[]>();

/** The caller's IP as Render's proxy reports it (first X-Forwarded-For hop). */
export function clientIp(request: Request | undefined): string {
  const fwd = request?.headers.get("x-forwarded-for");
  return fwd?.split(",")[0]?.trim() || request?.headers.get("x-real-ip") || "unknown";
}

/** Counts this attempt; true when the IP is over its limit. */
export function ipRateLimited(ip: string, now = Date.now()): boolean {
  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < IP_WINDOW_MS);
  recent.push(now);
  ipHits.set(ip, recent);
  // Keep the map from growing without bound on a long-running instance.
  if (ipHits.size > 10_000) {
    for (const [k, v] of ipHits) if (!v.some((t) => now - t < IP_WINDOW_MS)) ipHits.delete(k);
  }
  return recent.length > IP_MAX_ATTEMPTS;
}

/** Test hook: forget all per-IP counts. */
export function resetIpLimits() {
  ipHits.clear();
}

// A real Argon2 hash to verify against when the email is unknown, so a missing
// account costs the same time as a wrong password and emails can't be probed.
let dummyHash: Promise<string> | null = null;
export async function burnVerify(password: string) {
  dummyHash ??= hash("not-a-real-password-" + Math.random());
  await verify(await dummyHash, password).catch(() => false);
}

export function isLocked(lockedUntil: Date | null, now = new Date()): boolean {
  return !!lockedUntil && lockedUntil > now;
}

/** Records a refused attempt; for a wrong password, counts toward the lockout. */
export async function recordFailure(opts: {
  userId: string | null;
  email: string;
  ip: string;
  reason: FailReason;
  failedLoginCount?: number;
}) {
  const { userId, email, ip, reason } = opts;
  let lockedNow = false;
  try {
    if (userId && reason === "bad_password") {
      const count = (opts.failedLoginCount ?? 0) + 1;
      lockedNow = count >= MAX_FAILED;
      await prisma.user.update({
        where: { id: userId },
        data: lockedNow
          ? { failedLoginCount: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) }
          : { failedLoginCount: count },
      });
    }
    await writeAudit({
      actorId: userId,
      action: "LOGIN_FAILED",
      entityType: "User",
      entityId: userId ?? email.slice(0, 200),
      after: { reason: lockedNow ? "locked_now" : reason, ip },
    });
  } catch (e) {
    // Never let bookkeeping failure turn into a sign-in error.
    console.error("[auth] could not record failed sign-in", e);
  }
  return { lockedNow };
}

/** Clears the failure counter after a good sign-in. */
export async function recordSuccess(userId: string, hadFailures: boolean) {
  if (!hadFailures) return;
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
  } catch (e) {
    console.error("[auth] could not reset failed sign-in count", e);
  }
}
