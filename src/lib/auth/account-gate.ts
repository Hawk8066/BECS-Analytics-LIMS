import "server-only";
import { redirect } from "next/navigation";
import type { SessionUser } from "@/lib/auth/session";

/**
 * Account checks every signed-in area runs before rendering.
 *
 * - A temporary password must be replaced first: /account/password.
 * - External portals (client / vendor / outsource lab) also require an ACTIVE
 *   account. Staff areas handle PENDING_* themselves (onboarding), so they pass
 *   `portal: false`.
 */
export function gateAccount(user: SessionUser, opts: { portal: boolean }) {
  if (user.mustChangePassword) redirect("/account/password");
  if (opts.portal && user.status !== "ACTIVE") redirect("/");
}
