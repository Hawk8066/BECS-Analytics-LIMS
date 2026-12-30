"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/auth/current-user";
import { canManageOutsourceBilling, canRecordPayment } from "@/lib/auth/perms";
import { writeAudit } from "@/lib/audit/audit-log";
import { publish } from "@/lib/feed/publish";
import { nextNumber } from "@/lib/numbering";
import { postJournal } from "@/lib/finance/posting";
import { recordDocumentPayment } from "@/lib/finance/payments";
import { formRupeesToPaisa as toPaisa } from "@/lib/money";
import { defineAction } from "@/lib/actions/define-action";
import { BillPaymentInput } from "@/lib/finance/payment-input";

export type FormState = { error?: string; ok?: boolean };


/**
 * Record a supplier's invoice — the point a purchase stops being a commitment
 * and becomes a payable. Posts Dr Purchases & Supplies (net) / Dr Input Tax /
 * Cr Accounts Payable, mirroring an outsource-lab bill.
 */
export async function createVendorBill(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const actor = await requireUser();
  if (!canManageOutsourceBilling(actor.designation))
    return { error: "Not permitted to record vendor bills." };

  const vendorId = String(formData.get("vendorId") || "");
  if (!vendorId) return { error: "Select a vendor." };
  const vendorInvoiceNo = String(formData.get("vendorInvoiceNo") || "").trim() || null;
  const memo = String(formData.get("memo") || "").trim() || null;

  const net = toPaisa(String(formData.get("subtotal") || "0"));
  if (net <= 0) return { error: "Amount must be greater than zero." };
  const taxPct = Math.min(
    100,
    Math.max(0, parseInt(String(formData.get("taxPct") || "0"), 10) || 0),
  );
  const tax = Math.round((net * taxPct) / 100);
  const amount = net + tax;

  // A PO is optional (petty purchases have none) but must belong to the chosen
  // vendor when given, so a bill can't be filed against someone else's order.
  const poId = String(formData.get("poId") || "") || null;
  if (poId) {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      select: { vendorId: true },
    });
    if (!po) return { error: "Purchase order not found." };
    if (po.vendorId !== vendorId)
      return { error: "That purchase order belongs to a different vendor." };
  }

  const facility = await prisma.facility.findUnique({
    where: { id: actor.facilityId },
  });
  const year = new Date().getFullYear();
  const { bill, billNo } = await prisma.$transaction(async (tx) => {
    const billNo = await nextNumber({
      key: `VBILL:${facility!.code}:${year}`,
      prefix: `VBILL-${facility!.code}`,
      year,
      pad: 5,
    }, tx);

    const entry = await postJournal({
      memo: `Vendor bill ${billNo}`,
      createdById: actor.id,
      lines: [
        { accountCode: "5300", debit: net }, // Purchases & Supplies (net)
        ...(tax > 0 ? [{ accountCode: "1150", debit: tax }] : []), // Input Tax Recoverable
        { accountCode: "2000", credit: amount }, // Accounts Payable (gross)
      ],
    }, tx);
    const bill = await tx.vendorBill.create({
      data: {
        billNo,
        vendorId,
        poId,
        vendorInvoiceNo,
        subtotal: net,
        taxPct,
        amount,
        memo,
        journalEntryId: entry.id,
        facilityId: actor.facilityId,
        createdById: actor.id,
      },
    });
    return { bill, billNo };
  });

  await writeAudit({
    actorId: actor.id,
    action: "CREATE",
    entityType: "VendorBill",
    entityId: bill.id,
    after: { billNo, amount, taxPct, vendorId, poId, vendorInvoiceNo },
    facilityId: actor.facilityId,
  });
  await publish({
    template: "vendorBillRecorded",
    params: {
      billNo,
      billId: bill.id,
      amount: (amount / 100).toLocaleString("en-PK"),
    },
    actor,
  });

  revalidatePath("/app/finance/vendor-bills");
  revalidatePath("/app/finance");
  redirect(`/app/finance/vendor-bills/${bill.id}`);
}

/** Pay a vendor against a bill: posts Dr Accounts Payable / Cr Bank. */
export const recordVendorPayment = defineAction({
  can: canRecordPayment,
  denied: "Not permitted to record payments.",
  schema: BillPaymentInput,
  handler: async ({ actor, input }) => {
    const { billId, amount, method } = input;
    // Lock, balance check, ledger entry, payment and status: one transaction.
    const result = await recordDocumentPayment({
      kind: "vendor",
      docId: billId,
      amount,
      method,
      actorId: actor.id,
    });
    if (!result.ok) return { error: result.error };
    const bill = { facilityId: result.facilityId ?? undefined, docNo: result.docNo };


    await writeAudit({
      actorId: actor.id,
      action: "CREATE",
      entityType: "VendorPayment",
      entityId: billId,
      after: { amount },
      facilityId: bill.facilityId,
    });
    await publish({
      template: "vendorPaymentRecorded",
      params: {
        billNo: bill.docNo,
        billId,
        amount: (amount / 100).toLocaleString("en-PK"),
      },
      actor,
      facilityId: bill.facilityId,
    });

    revalidatePath(`/app/finance/vendor-bills/${billId}`);
    revalidatePath("/app/finance");
    return { ok: true };
  },
});
