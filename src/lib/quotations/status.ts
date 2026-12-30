/**
 * Quotation status changes that make sense, used by both the page (which
 * buttons to show) and the action (which changes to accept).
 *
 * DRAFT → SENT once it goes to the client. A sent quote is accepted or
 * rejected, or pulled back to DRAFT for a revision. A rejected quote can be
 * reopened as a DRAFT. ACCEPTED is final: it is what the client agreed to.
 */
export const QUOTATION_STATUSES = ["DRAFT", "SENT", "ACCEPTED", "REJECTED"] as const;
export type QuotationStatus = (typeof QUOTATION_STATUSES)[number];

const NEXT: Record<QuotationStatus, readonly QuotationStatus[]> = {
  DRAFT: ["SENT"],
  SENT: ["ACCEPTED", "REJECTED", "DRAFT"],
  REJECTED: ["DRAFT"],
  ACCEPTED: [],
};

export function nextQuotationStatuses(current: string): readonly QuotationStatus[] {
  return NEXT[current as QuotationStatus] ?? [];
}

export function canMoveQuotation(from: string, to: string): boolean {
  return nextQuotationStatuses(from).includes(to as QuotationStatus);
}
