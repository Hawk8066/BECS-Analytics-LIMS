"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { canManageOutsourceBilling } from "@/lib/auth/perms";
import { writeAudit } from "@/lib/audit/audit-log";
import { publish } from "@/lib/feed/publish";
import { nextNumber } from "@/lib/numbering";
import { postJournal } from "@/lib/finance/posting";
import { expenseAccountFor, sourceAccountFor } from "@/lib/finance/accounts";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/lib/labels";
import { formRupeesToPaisa as toPaisa } from "@/lib/money";
import { defineAction } from "@/lib/actions/define-action";

export type FormState = { error?: string; ok?: boolean };


/**
 * Record a running cost that is paid outright — a utility bill, rent, fuel.
 * Posts Dr <expense account> / Cr Bank (or Cash); nothing sits in payables
 * because the money has already left.
 */
const ExpenseInput = z.object({
  category: z
    .string()
    .refine((v) => (EXPENSE_CATEGORIES as readonly string[]).includes(v), "Choose what the payment was for.")
    .transform((v) => v as (typeof EXPENSE_CATEGORIES)[number]),
  amount: z
    .string()
    .transform(toPaisa)
    .refine((n) => n > 0, "Amount must be greater than zero."),
  payee: z.string().optional().transform((v) => v?.trim() || null),
  memo: z.string().optional().transform((v) => v?.trim() || null),
  paidFrom: z.string().optional().transform((v) => (v === "CASH" ? "CASH" : "BANK")),
  // DateInput submits ISO yyyy-mm-dd; an empty field means "today".
  spentAt: z
    .string()
    .optional()
    .transform((v) => (v?.trim() ? new Date(`${v.trim()}T00:00:00Z`) : new Date()))
    .refine((d) => !Number.isNaN(d.getTime()), "Enter a valid date."),
});

export const recordExpense = defineAction({
  can: canManageOutsourceBilling,
  denied: "Not permitted to record expenses.",
  schema: ExpenseInput,
  handler: async ({ actor, input }) => {
    const { category, amount, payee, memo, paidFrom, spentAt } = input;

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
  },
});
