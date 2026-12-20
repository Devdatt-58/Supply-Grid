"use client";

import { useId, type ComponentProps, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type FieldProps = ComponentProps<"input"> & {
  label: ReactNode;
  description?: string;
  error?: string;
};

export function TextField({ label, description, error, id, className, ...props }: FieldProps) {
  const generated = useId();
  const fieldId = id ?? generated;
  const descriptionId = description ? `${fieldId}-description` : undefined;
  const errorId = error ? `${fieldId}-error` : undefined;
  const describedBy = [props["aria-describedby"], descriptionId, errorId].filter(Boolean).join(" ");

  return (
    <div className="grid gap-2">
      <label htmlFor={fieldId} className="text-sm font-medium">{label}</label>
      <input
        {...props}
        id={fieldId}
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : props["aria-invalid"]}
        className={cn(
          "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-base shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 aria-invalid:border-destructive",
          className,
        )}
      />
      {description && <p id={descriptionId} className="text-sm text-muted-foreground">{description}</p>}
      {error && <p id={errorId} role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
