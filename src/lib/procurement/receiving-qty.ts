/**
 * Delivery quantities for goods receiving.
 *
 * A PO can arrive in several deliveries. Each delivery records what arrived per
 * ordered line (GoodsReceiptLine); the GRN credits exactly that, and the PO is
 * RECEIVED only once every line has been delivered in full. Rejected deliveries
 * don't count: the goods went back.
 *
 * Lines are keyed by PO line id, or by PR line id for legacy POs that have no
 * PurchaseOrderLine rows.
 */
import type { ItemCategory } from "@prisma/client";

export interface OrderedLine {
  key: string;
  poLineId: string | null;
  prLineId: string | null;
  description: string;
  ordered: number;
  category: ItemCategory;
}

export interface ReceiptQty {
  status: string; // ReceiptStatus
  lines: { poLineId: string | null; prLineId: string | null; quantity: number }[];
}

export function lineKey(l: { poLineId: string | null; prLineId: string | null }) {
  return l.poLineId ? `po:${l.poLineId}` : `pr:${l.prLineId}`;
}

/** The lines a PO covers (PO lines, or the PR's lines for a legacy PO). */
export function orderedLines(po: {
  lines: { id: string; description: string; quantity: number; prLine: { category: ItemCategory } }[];
  pr: { lines: { id: string; description: string; quantity: number; category: ItemCategory }[] };
}): OrderedLine[] {
  if (po.lines.length > 0)
    return po.lines.map((l) => ({
      key: `po:${l.id}`,
      poLineId: l.id,
      prLineId: null,
      description: l.description,
      ordered: l.quantity,
      category: l.prLine.category,
    }));
  return po.pr.lines.map((l) => ({
    key: `pr:${l.id}`,
    poLineId: null,
    prLineId: l.id,
    description: l.description,
    ordered: l.quantity,
    category: l.category,
  }));
}

/** Quantity per line already delivered, counting only the given statuses. */
export function deliveredByLine(
  receipts: ReceiptQty[],
  statuses: readonly string[],
): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of receipts) {
    if (!statuses.includes(r.status)) continue;
    for (const l of r.lines) m.set(lineKey(l), (m.get(lineKey(l)) ?? 0) + l.quantity);
  }
  return m;
}

/** Still to come per line: ordered less everything delivered and not rejected. */
export function remainingByLine(lines: OrderedLine[], receipts: ReceiptQty[]) {
  const got = deliveredByLine(receipts, ["PENDING_INSPECTION", "ACCEPTED"]);
  return new Map(lines.map((l) => [l.key, Math.max(0, l.ordered - (got.get(l.key) ?? 0))]));
}

/**
 * Reads `qty_<key>` fields from the delivery form. A missing field means
 * "the rest of that line" (so an older form still works); a value must be a
 * whole number between 0 and what remains. At least one line must arrive.
 */
export function parseDelivery(
  lines: OrderedLine[],
  remaining: Map<string, number>,
  get: (name: string) => string | null,
): { ok: true; lines: (OrderedLine & { quantity: number })[] } | { ok: false; error: string } {
  const out: (OrderedLine & { quantity: number })[] = [];
  for (const l of lines) {
    const left = remaining.get(l.key) ?? 0;
    const raw = get(`qty_${l.key}`);
    const qty = raw === null || raw.trim() === "" ? left : Number(raw);
    if (!Number.isInteger(qty) || qty < 0)
      return { ok: false, error: `Quantity for "${l.description}" must be a whole number.` };
    if (qty > left)
      return {
        ok: false,
        error: `"${l.description}": ${qty} received but only ${left} still due.`,
      };
    if (qty > 0) out.push({ ...l, quantity: qty });
  }
  if (out.length === 0) return { ok: false, error: "Nothing is due on this PO, or every quantity is 0." };
  return { ok: true, lines: out };
}

/** True once every line has been accepted in full (what flips the PO to RECEIVED). */
export function fullyAccepted(lines: OrderedLine[], receipts: ReceiptQty[]): boolean {
  const accepted = deliveredByLine(receipts, ["ACCEPTED"]);
  return lines.every((l) => (accepted.get(l.key) ?? 0) >= l.ordered);
}
