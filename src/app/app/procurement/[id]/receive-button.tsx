"use client";

import { useActionState, useState } from "react";
import { markReceived, type DeliveryState } from "@/lib/actions/receiving";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

interface Line {
  key: string;
  description: string;
  ordered: number;
  remaining: number;
}

/**
 * Records one delivery against a PO: how much of each line actually arrived.
 * Each line starts at what is still due; set it lower for a partial delivery,
 * or 0 for a line that didn't come.
 */
export function ReceiveButton({
  poId,
  poNo,
  lines,
}: {
  poId: string;
  poNo: string;
  lines: Line[];
}) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState<DeliveryState, FormData>(
    async (prev, formData) => {
      const result = await markReceived(prev, formData);
      if (result?.ok) setOpen(false);
      return result;
    },
    undefined,
  );
  const due = lines.filter((l) => l.remaining > 0);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)} disabled={due.length === 0}>
        Mark delivery received
      </Button>
      {open && (
        <Modal title={`Delivery against ${poNo}`} onClose={() => setOpen(false)}>
          <form action={formAction} className="space-y-4">
            <input type="hidden" name="poId" value={poId} />
            <p className="text-sm text-muted-foreground">
              Enter what arrived in this delivery. Lines start at the quantity still due.
            </p>
            <div className="space-y-2">
              {due.map((l) => (
                <div key={l.key} className="flex items-center gap-3">
                  <label htmlFor={`qty_${l.key}`} className="flex-1 text-sm">
                    {l.description}
                    <span className="block text-xs text-muted-foreground">
                      {l.remaining} of {l.ordered} still due
                    </span>
                  </label>
                  <Input
                    id={`qty_${l.key}`}
                    name={`qty_${l.key}`}
                    type="number"
                    min={0}
                    max={l.remaining}
                    step={1}
                    defaultValue={l.remaining}
                    className="w-24"
                  />
                </div>
              ))}
            </div>
            {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? "Saving…" : "Record delivery"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
