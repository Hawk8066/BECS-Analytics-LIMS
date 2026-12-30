import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { Prisma } from "@prisma/client";

const requireUser = vi.fn();
vi.mock("@/lib/auth/current-user", () => ({ requireUser: () => requireUser() }));

import { defineAction, ActionError } from "@/lib/actions/define-action";

const user = (over: Record<string, unknown> = {}) => ({
  id: "u1",
  email: "a@b.test",
  designation: "ACCOUNTANT",
  status: "ACTIVE",
  facilityId: "f",
  sectionId: "s",
  clientId: null,
  vendorId: null,
  outsourceLabId: null,
  roleKeys: [],
  canReadCrossSection: false,
  ...over,
});
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

const schema = z.object({ amount: z.coerce.number().positive("Amount must be positive.") });
const handler = vi.fn(async ({ input }: { input: { amount: number } }) => ({ ok: true, ...(input.amount > 99 ? { error: "too big" } : {}) }));
const action = defineAction({
  can: (d) => d === "ACCOUNTANT",
  denied: "Accountants only.",
  schema,
  handler,
});

beforeEach(() => {
  requireUser.mockReset();
  handler.mockClear();
});

describe("defineAction", () => {
  it("refuses when signed out", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    expect(await action({}, form({ amount: "5" }))).toEqual({ error: "Not signed in." });
  });

  it("refuses an inactive account unless allowed", async () => {
    requireUser.mockResolvedValue(user({ status: "NON_ACTIVE" }));
    expect((await action({}, form({ amount: "5" }))).error).toContain("not active");
    expect(handler).not.toHaveBeenCalled();
  });

  it("checks the capability", async () => {
    requireUser.mockResolvedValue(user({ designation: "ANALYST" }));
    expect(await action({}, form({ amount: "5" }))).toEqual({ error: "Accountants only." });
  });

  it("validates the form with the schema", async () => {
    requireUser.mockResolvedValue(user());
    expect(await action({}, form({ amount: "-1" }))).toEqual({ error: "Amount must be positive." });
    expect(handler).not.toHaveBeenCalled();
  });

  it("passes parsed input to the handler and returns its result", async () => {
    requireUser.mockResolvedValue(user());
    expect(await action({}, form({ amount: "5" }))).toEqual({ ok: true });
    expect(handler.mock.calls[0][0]).toMatchObject({ input: { amount: 5 } });
  });

  it("turns ActionError and duplicate-value errors into messages, rethrows the rest", async () => {
    requireUser.mockResolvedValue(user());
    const refusing = defineAction({ schema, handler: async () => { throw new ActionError("No."); } });
    expect(await refusing({}, form({ amount: "1" }))).toEqual({ error: "No." });

    const dup = new Prisma.PrismaClientKnownRequestError("dup", {
      code: "P2002",
      clientVersion: "x",
      meta: { target: ["email"] },
    });
    const duplicating = defineAction({ schema, handler: async () => { throw dup; } });
    expect((await duplicating({}, form({ amount: "1" }))).error).toBeTruthy();

    const failing = defineAction({ schema, handler: async () => { throw new Error("boom"); } });
    await expect(failing({}, form({ amount: "1" }))).rejects.toThrow("boom");
  });
});
