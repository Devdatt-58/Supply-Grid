"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/status-state";

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <main id="main-content" className="mx-auto max-w-3xl space-y-4 p-6">
    <ErrorState title="Workspace service unavailable" description="Try again to check your workspace access." />
    <div className="flex flex-wrap gap-2">
      <Button onClick={reset}>Try again</Button>
      <Button variant="outline" asChild><Link href="/organizations" prefetch={false}>Choose a workspace</Link></Button>
    </div>
  </main>;
}
