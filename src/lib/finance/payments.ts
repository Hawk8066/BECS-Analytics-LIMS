import "server-only";
import { prisma } from "@/lib/db";
import { lockRow } from "@/lib/db/lock";
import { postJournal, type PostingLine } from "@/lib/finance/posting";

/**
 * Records a payment against an invoice or a bill, as one transaction.
 *
 * The document row is locked first, then its balance is checked, the journal
 * entry posted, the payment saved and the status updated. Either all of that
 * commits or none of it does, and two payments submitted at the same moment
 * run one after the other — so neither can overpay, and the ledger never holds
 * an entry for a payment that failed to save.
 *
 *  - invoice:   money in from a client.          Dr 1010 Bank / Cr 1100 A/R
 *  - vendor:    money out to a supplier.         Dr 2000 A/P  / Cr 1010 Bank
 *  - outsource: money out to an outsource lab.   Dr 2000 A/P  / Cr 1010 Bank
 */
export type PaymentKind = "invoice" | "vendor" | "outsource";

export type PaymentResult =
  | { ok: true; docNo: string; facilityId: string | null; paid: number; total: number }
  | { ok: false; error: string };

export class PaymentRefused extends Error {}

const LINES: Record<PaymentKind, (amount: number) => PostingLine[]> = {
  invoice: (a) => [
    { accountCode: "1010", debit: a }, // Bank
    { accountCode: "1100", credit: a }, // Accounts Receivable
  ],
  vendor: (a) => [
    { accountCode: "2000", debit: a }, // Accounts Payable
    { accountCode: "1010", credit: a }, // Bank
  ],
  outsource: (a) => [
    { accountCode: "2000", debit: a }, // Accounts Payable
    { accountCode: "1010", credit: a }, // Bank
  ],
};

export async function recordDocumentPayment(opts: {
  kind: PaymentKind;
  docId: string;
  amount: number; // paisa, > 0
  method: string | null;
  actorId: string;
}): Promise<PaymentResult> {
  const { kind, docId, amount, method, actorId } = opts;
  if (!(amount > 0)) return { ok: false, error: "Amount must be greater than zero." };

  try {
    return await prisma.$transaction(async (tx) => {
      const table = kind === "invoice" ? "Invoice" : kind === "vendor" ? "VendorBill" : "OutsourceBill";
      if (!(await lockRow(tx, table, docId)))
        throw new PaymentRefused(kind === "invoice" ? "Invoice not found." : "Bill not found.");

      // Re-read under the lock: this is the balance the check must use.
      const doc =
        kind === "invoice"
          ? await tx.invoice.findUnique({ where: { id: docId }, include: { payments: true } })
          : kind === "vendor"
            ? await tx.vendorBill.findUnique({ where: { id: docId }, include: { payments: true } })
            : await tx.outsourceBill.findUnique({ where: { id: docId }, include: { payments: true } });
      if (!doc) throw new PaymentRefused("Not found.");
      const docNo = "invoiceNo" in doc ? doc.invoiceNo : doc.billNo;

      const alreadyPaid = doc.payments.reduce((s, p) => s + p.amount, 0);
      if (alreadyPaid + amount > doc.amount)
        throw new PaymentRefused(
          `That is more than the outstanding balance on this ${kind === "invoice" ? "invoice" : "bill"}.`,
        );

      const entry = await postJournal(
        { memo: `Payment for ${docNo}`, createdById: actorId, lines: LINES[kind](amount) },
        tx,
      );
      const paid = alreadyPaid + amount;
      const status = paid >= doc.amount ? "PAID" : "PARTIAL";

      if (kind === "invoice") {
        await tx.payment.create({
          data: { invoiceId: docId, amount, method, receivedById: actorId, journalEntryId: entry.id },
        });
        await tx.invoice.update({ where: { id: docId }, data: { status } });
      } else if (kind === "vendor") {
        await tx.vendorPayment.create({
          data: { billId: docId, amount, method, paidById: actorId, journalEntryId: entry.id },
        });
        await tx.vendorBill.update({ where: { id: docId }, data: { status } });
      } else {
        await tx.outsourcePayment.create({
          data: { billId: docId, amount, method, paidById: actorId, journalEntryId: entry.id },
        });
        await tx.outsourceBill.update({ where: { id: docId }, data: { status } });
      }

      return {
        ok: true as const,
        docNo,
        facilityId: doc.facilityId ?? null,
        paid,
        total: doc.amount,
      };
    });
  } catch (e) {
    if (e instanceof PaymentRefused) return { ok: false, error: e.message };
    throw e;
  }
}
