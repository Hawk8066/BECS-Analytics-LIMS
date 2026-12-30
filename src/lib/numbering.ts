import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";

/** The client to run on: the global one, or a transaction's. */
export type Db = typeof prisma | Prisma.TransactionClient;

// Gap-free, facility/section-prefixed, concurrency-safe identifiers (SSOT §11, BR-7).
// The atomic `increment` inside upsert guarantees no duplicate counters under
// concurrency. Callers compose the series `key` (e.g. "SAMPLE:LHR:2026").

export interface NumberParams {
  key: string;
  prefix: string; // e.g. "LHR-S"
  year?: number; // included in the rendered id and resets per (key) by convention
  pad?: number; // zero-pad width for the counter (default 5)
}

/**
 * Pass a transaction client as `db` to take the number inside that transaction:
 * the counter row stays locked until it commits, and a rollback gives the
 * number back, so failed writes leave no gap in the series.
 */
export async function nextNumber(
  { key, prefix, year, pad = 5 }: NumberParams,
  db: Db = prisma,
): Promise<string> {
  const seq = await db.sequence.upsert({
    where: { key },
    update: { counter: { increment: 1 } },
    create: { key, prefix, year: year ?? null, counter: 1 },
  });

  const segments = [prefix];
  if (year) segments.push(String(year));
  segments.push(String(seq.counter).padStart(pad, "0"));
  return segments.join("-");
}

/**
 * The atomic next counter for a series, for ids whose format `nextNumber` can't
 * express (e.g. the sample Lab ID's `LHR-YYMM-XXXX`). Same concurrency guarantee.
 */
export async function nextCounter(key: string, db: Db = prisma): Promise<number> {
  const seq = await db.sequence.upsert({
    where: { key },
    update: { counter: { increment: 1 } },
    create: { key, prefix: key, counter: 1 },
  });
  return seq.counter;
}
