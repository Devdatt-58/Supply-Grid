"use client";

import { useId, type FormEvent } from "react";
import { TextField } from "@/components/ui/field";
import type { OrganizationSettingsInput } from "@supplygrid/contracts";

export const panelClass = "rounded-xl border border-border bg-card p-5 sm:p-6";
export const controlClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base focus-visible:outline-2 focus-visible:outline-ring";

const currencies = Intl.supportedValuesOf("currency");
const timezones = [...new Set(["Asia/Kolkata", "UTC", ...Intl.supportedValuesOf("timeZone")])];

export function WorkspaceFields({ values, slug, create = false }: {
  values: OrganizationSettingsInput; slug?: string; create?: boolean;
}) {
  const id = useId();
  const timezoneOptions = timezones.includes(values.timezone) ? timezones : [values.timezone, ...timezones];
  return (
    <>
      <TextField label="Business name" name="name" required maxLength={120} defaultValue={values.name} autoComplete="organization" />
      <TextField label={create ? "Workspace slug" : "Slug"} name="slug" required={create} minLength={3} maxLength={63}
        readOnly={!create} defaultValue={slug} autoCapitalize="none" spellCheck={false}
        description={create ? "Use a unique URL with letters, numbers, and hyphens." : "This URL is permanent."} />
      <div className="grid gap-4 sm:grid-cols-2">
        <label htmlFor={`${id}-timezone`} className="grid min-w-0 gap-2 text-sm font-medium">
          Timezone
          <select id={`${id}-timezone`} name="timezone" className={controlClass} defaultValue={values.timezone}>
            {timezoneOptions.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </label>
        <label htmlFor={`${id}-currency`} className="grid min-w-0 gap-2 text-sm font-medium">
          Currency
          <select id={`${id}-currency`} name="currency" className={controlClass} defaultValue={values.currency}>
            {currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}
          </select>
        </label>
      </div>
    </>
  );
}

export function readWorkspaceFields(event: FormEvent<HTMLFormElement>) {
  const fields = new FormData(event.currentTarget);
  return { name: fields.get("name"), slug: fields.get("slug"), timezone: fields.get("timezone"), currency: fields.get("currency") };
}

export function submitError(event: FormEvent<HTMLFormElement>, field: PropertyKey | undefined) {
  if (typeof field !== "string") return;
  const control = event.currentTarget.elements.namedItem(field);
  if (control instanceof HTMLElement) control.focus();
}
