import { describe, it, expect } from "vitest";
import {
  fullyAccepted,
  orderedLines,
  parseDelivery,
  remainingByLine,
  type ReceiptQty,
} from "@/lib/procurement/receiving-qty";
import { canMoveQuotation, nextQuotationStatuses } from "@/lib/quotations/status";

const po = {
  lines: [
    { id: "a", description: "Nitric acid", quantity: 10, prLine: { category: "CHEMICAL" as const } },
    { id: "b", description: "Beakers", quantity: 4, prLine: { category: "GLASSWARE" as const } },
  ],
  pr: { lines: [] },
};
const lines = orderedLines(po);
const delivery = (status: string, a: number, b: number): ReceiptQty => ({
  status,
  lines: [
    { poLineId: "a", prLineId: null, quantity: a },
    { poLineId: "b", prLineId: null, quantity: b },
  ],
});
const form = (values: Record<string, string>) => (n: string) => values[n] ?? null;

describe("goods receiving quantities", () => {
  it("counts partial deliveries, ignoring rejected ones", () => {
    const remaining = remainingByLine(lines, [
      delivery("ACCEPTED", 6, 4),
      delivery("REJECTED", 4, 0),
    ]);
    expect(remaining.get("po:a")).toBe(4);
    expect(remaining.get("po:b")).toBe(0);
  });

  it("defaults a missing field to what is still due", () => {
    const r = parseDelivery(lines, remainingByLine(lines, []), form({}));
    expect(r.ok && r.lines.map((l) => l.quantity)).toEqual([10, 4]);
  });

  it("refuses more than is due, fractions and an empty delivery", () => {
    const remaining = remainingByLine(lines, [delivery("ACCEPTED", 6, 4)]);
    expect(parseDelivery(lines, remaining, form({ "qty_po:a": "5" })).ok).toBe(false);
    expect(parseDelivery(lines, remaining, form({ "qty_po:a": "1.5" })).ok).toBe(false);
    expect(parseDelivery(lines, remaining, form({ "qty_po:a": "0" })).ok).toBe(false);
    const ok = parseDelivery(lines, remaining, form({ "qty_po:a": "4" }));
    expect(ok.ok && ok.lines).toEqual([expect.objectContaining({ key: "po:a", quantity: 4 })]);
  });

  it("is complete only when every line is accepted in full", () => {
    expect(fullyAccepted(lines, [delivery("ACCEPTED", 6, 4)])).toBe(false);
    expect(fullyAccepted(lines, [delivery("ACCEPTED", 6, 4), delivery("ACCEPTED", 4, 0)])).toBe(true);
    expect(fullyAccepted(lines, [delivery("ACCEPTED", 6, 4), delivery("PENDING_INSPECTION", 4, 0)])).toBe(false);
  });

  it("keys legacy POs (no PO lines) by PR line", () => {
    const legacy = orderedLines({
      lines: [],
      pr: { lines: [{ id: "p1", description: "Gloves", quantity: 3, category: "PPE" }] },
    });
    expect(legacy[0]).toMatchObject({ key: "pr:p1", prLineId: "p1", poLineId: null, ordered: 3 });
  });
});

describe("quotation status changes", () => {
  it("follows draft → sent → accepted/rejected, with revisions back to draft", () => {
    expect(canMoveQuotation("DRAFT", "SENT")).toBe(true);
    expect(canMoveQuotation("DRAFT", "ACCEPTED")).toBe(false);
    expect(canMoveQuotation("SENT", "REJECTED")).toBe(true);
    expect(canMoveQuotation("REJECTED", "DRAFT")).toBe(true);
    expect(nextQuotationStatuses("ACCEPTED")).toEqual([]);
  });
});
