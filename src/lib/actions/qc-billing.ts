"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { requireActiveUser } from "@/lib/auth/current-user";
import {
  canAdminister,
  canIssueInvoice,
  canManageParameters,
} from "@/lib/auth/perms";
import { writeAudit } from "@/lib/audit/audit-log";
import { publish } from "@/lib/feed/publish";
import { generateMonthlyQcInvoice } from "@/lib/finance/qc-invoice";

/**
 * Raise the RYK monthly consolidated invoice on demand.
 *
 * The same generator the automatic sweep uses, so pressing the button early
 * simply does what month end would have done — except the invoice is attributed
 * to the person who pressed it. Idempotent: pressing it twice lands on the
 * invoice that already exists.
 */
export async function generateMonthlyQcInvoiceNow(
  formData: FormData,
): Promise<void> {
  const actor = await requireActiveUser();
  if (!canIssueInvoice(actor.designation))
    throw new Error("Not permitted to issue invoices.");

  const m = /^(\d{4})-(\d{2})$/.exec(String(formData.get("month") ?? ""));
  if (!m) throw new Error("Pick a month to invoice.");
  const year = parseInt(m[1], 10);
  const month0 = parseInt(m[2], 10) - 1;

  const result = await generateMonthlyQcInvoice({
    year,
    month0,
    actorId: actor.id,
  });

  if (result.status === "CREATED" && result.invoiceId) {
    await writeAudit({
      actorId: actor.id,
      action: "CREATE",
      entityType: "Invoice",
      entityId: result.invoiceId,
      after: {
        invoiceNo: result.invoiceNo,
        amount: result.amount,
        lots: result.billedLots,
      },
      facilityId: actor.facilityId,
    });
    // Before the redirect below — redirect throws, so nothing after it runs.
    await publish({
      template: "invoiceIssued",
      params: {
        invoiceNo: result.invoiceNo!,
        invoiceId: result.invoiceId,
        amount: (result.amount / 100).toLocaleString("en-PK"),
      },
      actor,
    });
  }

  revalidatePath("/btf-qc/reports");
  revalidatePath("/app/finance/invoices");

  if (result.invoiceId) redirect(`/app/finance/invoices/${result.invoiceId}`);
  redirect(`/btf-qc/reports?month=${m[1]}-${m[2]}&billing=${result.status}`);
}

/**
 * Choose the client the QC facility's monthly invoice is consolidated onto.
 *
 * Deliberately explicit rather than derived: BECS registers Bio Tech Fertilizers
 * against Lahore while the QC work happens at RYK, so no rule over the client's
 * own facility would find it.
 */
export async function setQcBillingClient(formData: FormData): Promise<void> {
  const actor = await requireActiveUser();
  if (!canIssueInvoice(actor.designation))
    throw new Error("Not permitted to set the billing client.");

  const facilityId = String(formData.get("facilityId") ?? "");
  const raw = String(formData.get("clientId") ?? "").trim();
  const clientId = raw || null;
  if (!facilityId) throw new Error("Missing facility.");

  if (clientId) {
    const exists = await prisma.client.count({ where: { id: clientId } });
    if (!exists) throw new Error("That client no longer exists.");
  }

  await prisma.facility.update({
    where: { id: facilityId },
    data: { qcBillingClientId: clientId },
  });

  await writeAudit({
    actorId: actor.id,
    action: "UPDATE",
    entityType: "Facility",
    entityId: facilityId,
    after: { qcBillingClientId: clientId },
    facilityId: actor.facilityId,
  });

  revalidatePath("/btf-qc/reports");
}

/**
 * Point a QC product at the Parameter its testing is billed at.
 *
 * This is the whole of the pricing setup: the rate itself stays in Parameters,
 * and every future invoice reads it from there. Gated on `manageParameters`,
 * the same capability that governs prices — the Lab Manager (RYK) holds it, so
 * the link can be set from the QC screen where the products live.
 */
export async function setProductBillingParameter(
  formData: FormData,
): Promise<void> {
  const actor = await requireActiveUser();
  if (!canManageParameters(actor.designation))
    throw new Error("Not permitted to set billing parameters.");

  const productTypeId = String(formData.get("productTypeId") ?? "");
  const raw = String(formData.get("parameterId") ?? "").trim();
  const parameterId = raw || null;
  if (!productTypeId) throw new Error("Missing product type.");

  if (parameterId) {
    const exists = await prisma.parameter.count({ where: { id: parameterId } });
    if (!exists) throw new Error("That parameter no longer exists.");
  }

  await prisma.productType.update({
    where: { id: productTypeId },
    data: { parameterId },
  });

  await writeAudit({
    actorId: actor.id,
    action: "UPDATE",
    entityType: "ProductType",
    entityId: productTypeId,
    after: { parameterId },
    facilityId: actor.facilityId,
  });

  revalidatePath("/btf-qc");
  revalidatePath("/btf-qc/reports");
}

// --- Deleting setup records (ADMIN only) ------------------------------------

export interface DeleteState {
  ran?: boolean;
  error?: string;
  deleted?: string;
}

/** Plain-English list, e.g. "3 lots and 1 child product". */
function joinReasons(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Delete a QC product type.
 *
 * `QcLot.productTypeId` is ON DELETE RESTRICT, so a product with any lot booked
 * against it cannot go — the database would refuse anyway. Counting first turns
 * that into a sentence that says what to do instead.
 *
 * Child products are a quieter hazard: `parentTypeId` is ON DELETE SET NULL, so
 * deleting a parent would silently sever the Raw Zinc -> AOM -> Zabardast Urea
 * lineage rather than failing. Refusing is better than losing traceability
 * without saying so.
 */
export async function deleteProductType(
  _prev: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  const actor = await requireActiveUser();
  if (!canAdminister(actor.designation))
    return { ran: true, error: "Only an application administrator can delete these." };

  const id = String(formData.get("productTypeId") ?? "");
  const product = await prisma.productType.findUnique({
    where: { id },
    select: {
      name: true,
      facilityId: true,
      _count: { select: { lots: true, children: true } },
    },
  });
  if (!product) return { ran: true, error: "That product no longer exists." };

  const blockers: string[] = [];
  if (product._count.lots)
    blockers.push(
      `${product._count.lots} lot${product._count.lots === 1 ? "" : "s"}`,
    );
  if (product._count.children)
    blockers.push(
      `${product._count.children} product${product._count.children === 1 ? "" : "s"} made from it`,
    );

  if (blockers.length)
    return {
      ran: true,
      error:
        `${product.name} still has ${joinReasons(blockers)}. ` +
        (product._count.lots
          ? "Clear the lots first — Reset lots below removes them all. "
          : "") +
        (product._count.children
          ? "Re-point or delete the downstream products first, so the traceability chain is not silently broken."
          : ""),
    };

  await prisma.productType.delete({ where: { id } });

  await writeAudit({
    actorId: actor.id,
    action: "DELETE",
    entityType: "ProductType",
    entityId: id,
    before: { name: product.name },
    facilityId: product.facilityId,
  });

  revalidatePath("/btf-qc");
  revalidatePath("/btf-qc/settings");
  revalidatePath("/btf-qc/reports");
  return { ran: true, deleted: product.name };
}

/**
 * Delete a catalogue parameter.
 *
 * Parameters are shared across the whole lab, not owned by QC, so this refuses
 * whenever one is referenced by real work: a sample's result, a standard's
 * acceptance limit, a test package, or an outsource lab's price list. Those are
 * all ON DELETE RESTRICT; the counts exist to explain rather than to guard.
 *
 * Price history and sector prices cascade away with it, which is right — they
 * describe a rate that no longer exists.
 *
 * A product billed at it is NOT a blocker: that link is ON DELETE SET NULL. It
 * is reported instead, because the quiet consequence is that the product stops
 * being billable and its approved lots sit unbilled.
 */
export async function deleteParameter(
  _prev: DeleteState,
  formData: FormData,
): Promise<DeleteState> {
  const actor = await requireActiveUser();
  if (!canAdminister(actor.designation))
    return { ran: true, error: "Only an application administrator can delete these." };

  const id = String(formData.get("parameterId") ?? "");
  const parameter = await prisma.parameter.findUnique({
    where: { id },
    select: {
      name: true,
      matrix: true,
      _count: {
        select: {
          sampleParameters: true,
          standardLimits: true,
          packageLinks: true,
          outsourceLabPrices: true,
          qcProductTypes: true,
        },
      },
    },
  });
  if (!parameter) return { ran: true, error: "That parameter no longer exists." };

  const c = parameter._count;
  const blockers: string[] = [];
  if (c.sampleParameters)
    blockers.push(`${c.sampleParameters} sample result${c.sampleParameters === 1 ? "" : "s"}`);
  if (c.standardLimits)
    blockers.push(`${c.standardLimits} standard limit${c.standardLimits === 1 ? "" : "s"}`);
  if (c.packageLinks)
    blockers.push(`${c.packageLinks} test package${c.packageLinks === 1 ? "" : "s"}`);
  if (c.outsourceLabPrices)
    blockers.push(`${c.outsourceLabPrices} outsource-lab price${c.outsourceLabPrices === 1 ? "" : "s"}`);

  if (blockers.length)
    return {
      ran: true,
      error:
        `${parameter.name} is used by ${joinReasons(blockers)}, so it cannot be ` +
        "deleted — removing it would orphan work that has already been reported.",
    };

  await prisma.parameter.delete({ where: { id } });

  await writeAudit({
    actorId: actor.id,
    action: "DELETE",
    entityType: "Parameter",
    entityId: id,
    before: {
      name: parameter.name,
      matrix: parameter.matrix,
      // Worth recording: those products are now unpriced.
      unlinkedFromProducts: c.qcProductTypes,
    },
    facilityId: actor.facilityId,
  });

  revalidatePath("/btf-qc/settings");
  revalidatePath("/btf-qc/reports");
  revalidatePath("/app/parameters");
  return {
    ran: true,
    deleted:
      parameter.name +
      (c.qcProductTypes
        ? ` — ${c.qcProductTypes} product${c.qcProductTypes === 1 ? "" : "s"} now unpriced`
        : ""),
  };
}
