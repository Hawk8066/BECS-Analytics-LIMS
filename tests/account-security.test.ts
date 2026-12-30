import { describe, it, expect, beforeEach, vi } from "vitest";

// login-guard imports the Prisma client and the audit writer; neither is needed
// for the pure helpers tested here.
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/audit/audit-log", () => ({ writeAudit: vi.fn() }));

import { validateNewPassword, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import {
  clientIp,
  ipRateLimited,
  isLocked,
  resetIpLimits,
} from "@/lib/auth/login-guard";

describe("password policy", () => {
  const ctx = { email: "analyst@becs.test" };

  it("accepts a reasonable password", () => {
    expect(validateNewPassword("river-lamp-42", ctx)).toBeNull();
  });

  it("requires the minimum length", () => {
    expect(validateNewPassword("short1a", ctx)).toContain(String(MIN_PASSWORD_LENGTH));
  });

  it("requires a letter and a number", () => {
    expect(validateNewPassword("onlyletterslong", ctx)).toContain("letter and one number");
    expect(validateNewPassword("1234567890123", ctx)).toContain("letter and one number");
  });

  it("refuses the email or its local part", () => {
    expect(validateNewPassword("analyst@becs.test", ctx)).toContain("email");
    expect(validateNewPassword("ANALYST@BECS.TEST", ctx)).toContain("email");
  });

  it("refuses very common passwords, case-insensitively", () => {
    expect(validateNewPassword("Password123", ctx)).toContain("too common");
  });
});

describe("sign-in rate limiting", () => {
  beforeEach(() => resetIpLimits());

  it("allows normal use and blocks a flood from one IP", () => {
    const now = 1_000_000;
    for (let i = 0; i < 30; i++) expect(ipRateLimited("1.2.3.4", now + i)).toBe(false);
    expect(ipRateLimited("1.2.3.4", now + 31)).toBe(true);
    // Other IPs are unaffected.
    expect(ipRateLimited("5.6.7.8", now + 32)).toBe(false);
  });

  it("forgets attempts once the window has passed", () => {
    const now = 1_000_000;
    for (let i = 0; i < 31; i++) ipRateLimited("1.2.3.4", now);
    expect(ipRateLimited("1.2.3.4", now + 16 * 60 * 1000)).toBe(false);
  });

  it("reads the client IP from the first X-Forwarded-For hop", () => {
    const req = new Request("http://x", { headers: { "x-forwarded-for": "9.9.9.9, 10.0.0.1" } });
    expect(clientIp(req)).toBe("9.9.9.9");
    expect(clientIp(undefined)).toBe("unknown");
  });
});

describe("account lockout", () => {
  it("is locked only while lockedUntil is in the future", () => {
    const now = new Date("2026-12-30T12:00:00Z");
    expect(isLocked(null, now)).toBe(false);
    expect(isLocked(new Date("2026-12-30T12:10:00Z"), now)).toBe(true);
    expect(isLocked(new Date("2026-12-30T11:50:00Z"), now)).toBe(false);
  });
});
