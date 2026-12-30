import { Prisma } from "@prisma/client";

/** Tables whose rows are locked before a balance check (whitelisted: the name is spliced into SQL). */
const LOCKABLE = ["Invoice", "VendorBill", "OutsourceBill", "PayrollRun"] as const;
export type LockableTable = (typeof LOCKABLE)[number];

/**
 * Locks one row until the surrounding transaction ends (SELECT ... FOR UPDATE).
 *
 * Use it before a read-check-write on a balance: two payments submitted at the
 * same moment then run one after the other, so the second sees the first and
 * the overpayment check holds. Returns false if the row doesn't exist.
 */
export async function lockRow(
  tx: Prisma.TransactionClient,
  table: LockableTable,
  id: string,
): Promise<boolean> {
  if (!LOCKABLE.includes(table)) throw new Error(`Cannot lock ${table}.`);
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT id FROM ${Prisma.raw(`"${table}"`)} WHERE id = ${id} FOR UPDATE`,
  );
  return rows.length > 0;
}
