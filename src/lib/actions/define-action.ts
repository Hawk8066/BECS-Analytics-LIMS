import "server-only";
import type { Designation } from "@prisma/client";
import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";
import { requireUser } from "@/lib/auth/current-user";
import type { SessionUser } from "@/lib/auth/session";
import { uniqueViolation } from "@/lib/db/errors";

/** What a form-backed action hands back to `useActionState`. */
export type ActionState = { error?: string; ok?: boolean };

/** Throw from a handler to refuse with a message the user should see. */
export class ActionError extends Error {}

/**
 * The standard shape of a form-backed server action.
 *
 * Every action used to open with the same steps, each written slightly
 * differently: find the user, check they are active, check the capability,
 * parse the form, turn known failures into a message. `defineAction` does those
 * steps once, the same way everywhere, and leaves the handler with only the
 * business logic:
 *
 *   1. signed in            (otherwise: "Not signed in.")
 *   2. ACTIVE account       (unless `allowInactive` — onboarding steps only)
 *   3. capability           (`can`, e.g. canRecordPayment)
 *   4. input                (`schema`, a Zod object over the form fields)
 *   5. handler              (returns ActionState, or throws ActionError)
 *
 * Next's redirect() and notFound() pass straight through. A duplicate-value
 * error becomes a field message; any other error propagates to the error
 * boundary as before, so real faults are never flattened into a form message.
 *
 * Audit and feed writes stay in the handler: what to record differs per action.
 */
export function defineAction<S extends z.ZodType>(opts: {
  can?: (designation: Designation) => boolean;
  denied?: string;
  allowInactive?: boolean;
  schema: S;
  handler: (ctx: {
    actor: SessionUser;
    input: z.infer<S>;
    formData: FormData;
  }) => Promise<ActionState | void>;
}): (prev: ActionState, formData: FormData) => Promise<ActionState> {
  return async function action(_prev: ActionState, formData: FormData): Promise<ActionState> {
    let actor: SessionUser;
    try {
      actor = await requireUser();
    } catch {
      return { error: "Not signed in." };
    }
    if (!opts.allowInactive && actor.status !== "ACTIVE")
      return { error: "This account is not active and cannot make changes." };
    if (opts.can && !opts.can(actor.designation))
      return { error: opts.denied ?? "You don't have permission to do this." };

    const parsed = opts.schema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

    try {
      return (await opts.handler({ actor, input: parsed.data, formData })) ?? { ok: true };
    } catch (e) {
      unstable_rethrow(e); // redirect() / notFound() are control flow, not errors
      if (e instanceof ActionError) return { error: e.message };
      const dup = uniqueViolation(e);
      if (dup) return { error: dup.message };
      throw e;
    }
  };
}
