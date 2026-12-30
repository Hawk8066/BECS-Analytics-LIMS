import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { CredentialsSignin } from "next-auth";
import { verify } from "argon2";
import { prisma } from "@/lib/db";
import { authConfig } from "@/auth.config";
import { writeAudit } from "@/lib/audit/audit-log";
import { canUseEntrance } from "@/lib/auth/entrance";
import {
  burnVerify,
  clientIp,
  ipRateLimited,
  isLocked,
  recordFailure,
  recordSuccess,
} from "@/lib/auth/login-guard";

/** A refused sign-in that should tell the user why (shown by the login form). */
class LockedSignin extends CredentialsSignin {
  code = "locked";
}
class RateLimitedSignin extends CredentialsSignin {
  code = "rate_limited";
}

// Full (Node-runtime) Auth.js instance. Credentials provider verifies the
// Argon2id hash and only lets ACTIVE users in (account is created on COO
// approval — SSOT §5). Designation/facility/section ride in the JWT.
export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  // Sessions end after 8 hours without activity. The token is re-issued at most
  // once an hour while the user is active (updateAge), so an active user stays
  // signed in and an idle or forgotten session runs out.
  session: { strategy: "jwt", maxAge: 8 * 60 * 60, updateAge: 60 * 60 },
  // Record every successful sign-in in the immutable audit log (BR-5). The
  // app-level audit trail thus covers authentication as well as data changes.
  events: {
    async signIn({ user }) {
      if (!user?.id) return;
      try {
        await writeAudit({
          actorId: user.id,
          action: "LOGIN",
          entityType: "User",
          entityId: user.id,
        });
      } catch {
        // Never let audit-logging failure block authentication.
      }
    },
  },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        as: { label: "Entrance", type: "text" },
      },
      authorize: async (creds, request) => {
        const email = typeof creds?.email === "string" ? creds.email.trim() : null;
        const password =
          typeof creds?.password === "string" ? creds.password : null;
        const as = typeof creds?.as === "string" ? creds.as : null;
        if (!email || !password) return null;

        const ip = clientIp(request);
        if (ipRateLimited(ip)) {
          await recordFailure({ userId: null, email, ip, reason: "rate_limited" });
          throw new RateLimitedSignin();
        }

        const user = await prisma.user.findUnique({
          where: { email },
          include: { section: true },
        });
        if (!user) {
          await burnVerify(password);
          await recordFailure({ userId: null, email, ip, reason: "unknown_email" });
          return null;
        }
        // Resigned accounts are blocked; PENDING_* users may sign in but are
        // gated to onboarding by the app layout until COO approval (SSOT §5).
        if (!user.passwordHash || user.status === "NON_ACTIVE") {
          await burnVerify(password);
          await recordFailure({
            userId: user.id,
            email,
            ip,
            reason: user.passwordHash ? "deactivated" : "no_password",
          });
          return null;
        }
        // Checked before the password, so a locked account can't be used to
        // keep guessing.
        if (isLocked(user.lockedUntil)) {
          await recordFailure({ userId: user.id, email, ip, reason: "locked" });
          throw new LockedSignin();
        }

        const ok = await verify(user.passwordHash, password);
        if (!ok) {
          const { lockedNow } = await recordFailure({
            userId: user.id,
            email,
            ip,
            reason: "bad_password",
            failedLoginCount: user.failedLoginCount,
          });
          if (lockedNow) throw new LockedSignin();
          return null;
        }

        // Enforce the chosen sign-in entrance (landing-page button), if given.
        // Not counted toward the lockout: the password was right.
        if (as && !canUseEntrance(user.designation, user.section?.type, as)) {
          await recordFailure({ userId: user.id, email, ip, reason: "wrong_entrance" });
          return null;
        }

        await recordSuccess(user.id, user.failedLoginCount > 0 || !!user.lockedUntil);

        return {
          id: user.id,
          email: user.email,
          designation: user.designation,
          status: user.status,
          facilityId: user.facilityId,
          sectionId: user.sectionId,
          clientId: user.clientId,
          vendorId: user.vendorId,
          outsourceLabId: user.outsourceLabId,
        };
      },
    }),
  ],
});
