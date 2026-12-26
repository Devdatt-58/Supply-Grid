"use client";

import { useRef, useState, type FormEvent } from "react";
import { createOrganizationSchema } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { createWorkspace, workspaceError } from "./organization-api";
import { organizationsPath } from "./organization-selector";
import { panelClass, readWorkspaceFields, submitError, WorkspaceFields } from "./workspace-fields";

export function BusinessOnboarding() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const active = useRef(false);
  const lastAttempt = useRef<{ body: string; key: string } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const input = createOrganizationSchema.safeParse(readWorkspaceFields(event));
    if (!input.success) {
      setError(input.error.issues[0]?.message ?? "Check your business details.");
      submitError(event, input.error.issues[0]?.path[0]);
      return;
    }
    const body = JSON.stringify(input.data);
    if (lastAttempt.current?.body !== body) lastAttempt.current = { body, key: crypto.randomUUID() };
    active.current = true;
    setError("");
    setPending(true);
    try {
      const workspace = await createWorkspace(input.data, lastAttempt.current.key);
      window.location.replace(`/${workspace.slug}/onboarding/resume`);
    } catch (failure) {
      setError(workspaceError(failure));
      active.current = false;
      setPending(false);
    }
  }

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-3xl px-4 pb-12 sm:px-6">
      <section className={panelClass} aria-labelledby="onboarding-title">
        <p className="text-sm font-medium text-primary">Step 1 of 5</p>
        <h1 id="onboarding-title" className="mt-2 text-3xl font-bold tracking-tight">Set up your business</h1>
        <p className="mt-2 text-sm text-muted-foreground">Create a workspace for your business and choose its locale.</p>
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4">
          <fieldset disabled={pending} className="grid gap-4">
            <WorkspaceFields create values={{ name: "", currency: "INR", timezone: "Asia/Kolkata" }} />
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={pending}>{pending ? "Creating workspace…" : "Create workspace"}</Button>
            <Button asChild variant="outline"><a href={organizationsPath}>Cancel</a></Button>
          </div>
        </form>
      </section>
    </main>
  );
}
