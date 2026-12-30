"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/current-user";
import { canManageOutsourceBilling } from "@/lib/auth/perms";
import { writeAudit } from "@/lib/audit/audit-log";
import { publish } from "@/lib/feed/publish";
import { nextNumber } from "@/lib/numbering";
import { postJournal } from "@/lib/finance/posting";
import { expenseAccountFor, sourceAccountFor } from "@/lib/finance/accounts";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/lib/labels";
import { formRupeesToPaisa as toPaisa } from "@/lib/money";

export type FormState = { error?: string; ok?: boolean };


/**
 * Record a running cost that is paid outright — a utility bill, rent, fuel.
 * Posts Dr <expense account> / Cr Bank (or Cash); nothing sits in payables
 * because the money has already left.
 */
export async function recordExpense(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireUser();
  if (!canManageOutsourceBilling(actor.designation))
    return { error: "Not permitted to record expenses." };

  const raw = String(formData.get("category") || "");
  const category = EXPENSE_CATEGORIES.find((c) => c === raw);
  if (!category) return { error: "Choose what the payment was for." };

  const amount = toPaisa(String(formData.get("amount") || "0"));
  if (amount <= 0) return { error: "Amount must be greater than zero." };

  const payee = String(formData.get("payee") || "").trim() || null;
  const memo = String(formData.get("memo") || "").trim() || null;
  const paidFrom = String(formData.get("paidFrom") || "BANK") === "CASH" ? "CASH" : "BANK";

  // DateInput submits ISO yyyy-mm-dd; an empty field means "today".
  const spentAtRaw = String(formData.get("spentAt") || "").trim();
  const spentAt = spentAtRaw ? new Date(`${spentAtRaw}T00:00:00Z`) : new Date();
  if (Number.isNaN(spentAt.getTime())) return { error: "Enter a valid date." };

  const facility = await prisma.facility.findUnique({
    where: { id: actor.facilityId },
  });
  const year = new Date().getFullYear();
  const { expense, expenseNo } = await prisma.$transaction(async (tx) => {
    const expenseNo = await nextNumber({
      key: `EXP:${facility!.code}:${year}`,
      prefix: `EXP-${facility!.code}`,
      year,
      pad: 5,
    }, tx);

    const entry = await postJournal({
      memo: `${expenseNo} — ${payee ?? EXPENSE_CATEGORY_LABELS[category]}`,
      createdById: actor.id,
      lines: [
        { accountCode: expenseAccountFor(category), debit: amount },
        { accountCode: sourceAccountFor(paidFrom), credit: amount },
      ],
    }, tx);
    const expense = await tx.expense.create({
      data: {
        expenseNo,
        category,
        payee,
        memo,
        amount,
        paidFrom,
        spentAt,
        journalEntryId: entry.id,
        facilityId: actor.facilityId,
        createdById: actor.id,
      },
    });
    return { expense, expenseNo };
  });

  await writeAudit({
    actorId: actor.id,
    action: "CREATE",
    entityType: "Expense",
    entityId: expense.id,
    after: { expenseNo, category, amount, payee, paidFrom },
    facilityId: actor.facilityId,
  });
  await publish({
    template: "expenseRecorded",
    params: {
      category: String(category),
      amount: (amount / 100).toLocaleString("en-PK"),
    },
    actor,
  });

  revalidatePath("/app/finance/expenses");
  revalidatePath("/app/finance");
  return { ok: true };
}
