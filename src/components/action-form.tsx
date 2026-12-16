"use client";

import * as React from "react";
import { createContext, startTransition, useActionState, useContext, useEffect, useRef } from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export type ActionState = { ok?: boolean; error?: string; message?: string };
export type FormAction = (prev: ActionState, data: FormData) => Promise<ActionState>;

const PendingContext = createContext(false);

/**
 * A form bound to a server action. Shows the error or success text the action returns.
 * The action does every check itself: this component only displays the result.
 *
 * It submits by hand instead of passing the action to <form action>, because React would
 * otherwise clear the fields after every submit, including after a validation error.
 */
export function ActionForm({
  action,
  children,
  className,
  resetOnSuccess,
}: {
  action: FormAction;
  children: React.ReactNode;
  className?: string;
  /** for "add another" forms */
  resetOnSuccess?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.ok && resetOnSuccess) ref.current?.reset();
  }, [state, resetOnSuccess]);
  return (
    <form
      ref={ref}
      className={cn("space-y-4", className)}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
      {state.error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      ) : null}
      {state.ok && state.message && !pending ? (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}

export function SubmitButton({ children, ...props }: ButtonProps) {
  const pending = useContext(PendingContext);
  return (
    <Button type="submit" disabled={pending} {...props}>
      {children}
    </Button>
  );
}
