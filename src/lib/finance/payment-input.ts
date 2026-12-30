import { z } from "zod";
import { formRupeesToPaisa } from "@/lib/money";

// The payment form's fields: an amount in rupees (stored as paisa) and an
// optional method. Each document type adds its own id field.
const amount = z
  .string()
  .transform(formRupeesToPaisa)
  .refine((n) => n > 0, "Amount must be greater than zero.");
const method = z
  .string()
  .optional()
  .transform((v) => v?.trim() || null);

export const InvoicePaymentInput = z.object({
  invoiceId: z.string().min(1, "Invoice missing."),
  amount,
  method,
});
export const BillPaymentInput = z.object({
  billId: z.string().min(1, "Bill missing."),
  amount,
  method,
});
