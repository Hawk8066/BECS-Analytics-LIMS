import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "@/lib/db";
import { recordDocumentPayment } from "@/lib/finance/payments";

/**
 * Payments against a real database: the balance check, the status, the ledger
 * entry, and two payments racing for the same balance. Like the other DB
 * suites this runs against DATABASE_URL and deletes everything it creates
 * (journal entries together with their lines, so the ledger stays balanced).
 */
let invoiceId = "";
let actorId = "";

beforeAll(async () => {
  const client = await prisma.client.findFirst({ select: { id: true } });
  const actor = await prisma.user.findFirst({
    where: { designation: { in: ["ADMIN", "ACCOUNTANT", "COO"] } },
    select: { id: true, facilityId: true },
  });
  if (!client || !actor) throw new Error("Seed data needed: a client and a finance user.");
  actorId = actor.id;
  const inv = await prisma.invoice.create({
    data: {
      invoiceNo: `TEST-PAY-${Date.now()}`,
      clientId: client.id,
      amount: 10_000, // Rs 100.00
      issuedById: actor.id,
      facilityId: actor.facilityId,
    },
  });
  invoiceId = inv.id;
});

afterAll(async () => {
  if (!invoiceId) return;
  const payments = await prisma.payment.findMany({ where: { invoiceId } });
  const entryIds = payments.map((p) => p.journalEntryId).filter((x): x is string => !!x);
  await prisma.payment.deleteMany({ where: { invoiceId } });
  await prisma.journalLine.deleteMany({ where: { entryId: { in: entryIds } } });
  await prisma.journalEntry.deleteMany({ where: { id: { in: entryIds } } });
  await prisma.invoice.delete({ where: { id: invoiceId } });
  await prisma.$disconnect();
});

const pay = (amount: number) =>
  recordDocumentPayment({ kind: "invoice", docId: invoiceId, amount, method: "bank", actorId });

describe("recording payments", () => {
  it("takes a part payment, posts a balanced entry and marks the invoice PARTIAL", async () => {
    const r = await pay(4_000);
    expect(r.ok).toBe(true);
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
    expect(inv?.status).toBe("PARTIAL");
    const lines = await prisma.journalLine.findMany({ where: { entryId: inv!.payments[0].journalEntryId! } });
    const dr = lines.reduce((s, l) => s + l.debit, 0);
    const cr = lines.reduce((s, l) => s + l.credit, 0);
    expect(dr).toBe(4_000);
    expect(cr).toBe(4_000);
  });

  it("refuses an overpayment and leaves no payment or ledger entry behind", async () => {
    const entriesBefore = await prisma.journalEntry.count();
    const r = await pay(7_000); // 4,000 + 7,000 > 10,000
    expect(r).toEqual({ ok: false, error: expect.stringContaining("outstanding balance") });
    expect(await prisma.payment.count({ where: { invoiceId } })).toBe(1);
    expect(await prisma.journalEntry.count()).toBe(entriesBefore);
  });

  it("lets only one of two racing payments take the last of the balance", async () => {
    const [a, b] = await Promise.all([pay(6_000), pay(6_000)]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    const inv = await prisma.invoice.findUnique({ where: { id: invoiceId }, include: { payments: true } });
    expect(inv!.payments.reduce((s, p) => s + p.amount, 0)).toBe(10_000);
    expect(inv?.status).toBe("PAID");
  });
});
