"use client";

import { useActionState, useState } from "react";
import {
  deleteParameter,
  deleteProductType,
  type DeleteState,
} from "@/lib/actions/qc-billing";
import { Button } from "@/components/ui/button";

/**
 * Two-step delete: the button becomes its own confirmation.
 *
 * Preferred over window.confirm because the refusal message has to land
 * somewhere readable — "used by 12 sample results" is the whole point, and a
 * browser dialog cannot show it.
 */
function DeleteControl({
  state,
  pending,
  label,
  children,
}: {
  state: DeleteState;
  pending: boolean;
  label: string;
  /** Hidden inputs identifying the record. */
  children: React.ReactNode;
}) {
  const [armed, setArmed] = useState(false);

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1">
        {children}
        {armed ? (
          <>
            <Button type="submit" variant="destructive" size="sm" disabled={pending}>
              {pending ? "Deleting…" : "Confirm"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setArmed(false)}
            >
              Cancel
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setArmed(true)}
            aria-label={`Delete ${label}`}
          >
            Delete
          </Button>
        )}
      </div>
      {state.error && (
        <p role="alert" className="max-w-md text-right text-xs text-red-700">
          {state.error}
        </p>
      )}
    </div>
  );
}

export function DeleteProductButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const [state, action, pending] = useActionState<DeleteState, FormData>(
    deleteProductType,
    {},
  );
  return (
    <form action={action}>
      <DeleteControl state={state} pending={pending} label={name}>
        <input type="hidden" name="productTypeId" value={id} />
      </DeleteControl>
    </form>
  );
}

export function DeleteParameterButton({
  id,
  name,
}: {
  id: string;
  name: string;
}) {
  const [state, action, pending] = useActionState<DeleteState, FormData>(
    deleteParameter,
    {},
  );
  return (
    <form action={action}>
      <DeleteControl state={state} pending={pending} label={name}>
        <input type="hidden" name="parameterId" value={id} />
      </DeleteControl>
    </form>
  );
}
