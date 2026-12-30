"use server";

import { redirect } from "next/navigation";
import { hash, verify } from "argon2";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/current-user";
import { homePathFor } from "@/lib/auth/entrance";
import { validateNewPassword } from "@/lib/auth/password-policy";
import { writeAudit } from "@/lib/audit/audit-log";

export type ChangePasswordState = { error?: string } | undefined;

/** The signed-in user replaces their own password (current one required). */
export async function changePassword(
  _prev: ChangePasswordState,
  formData: FormData,
): Promise<ChangePasswordState> {
  const user = await requireUser();
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  const row = await prisma.user.findUnique({
    where: { id: user.id },
    select: { passwordHash: true, email: true },
  });
  if (!row?.passwordHash) return { error: "This account has no password to change." };

  if (!(await verify(row.passwordHash, current)))
    return { error: "Your current password is not correct." };
  if (next !== confirm) return { error: "The new passwords don't match." };
  // This is what retires a temporary or shared password.
  if (next === current) return { error: "Choose a password different from the current one." };
  const problem = validateNewPassword(next, { email: row.email });
  if (problem) return { error: problem };

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash: await hash(next),
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      failedLoginCount: 0,
      lockedUntil: null,
    },
  });
  await writeAudit({
    actorId: user.id,
    action: "PASSWORD_CHANGE",
    entityType: "User",
    entityId: user.id,
    facilityId: user.facilityId,
    sectionId: user.sectionId,
  });

  redirect(homePathFor(user.designation));
}
