"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function SettingsError({ reset }: { reset: () => void }) {
  return (
    <section className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">Account settings unavailable</h1>
      <p role="alert" className="text-muted-foreground">We couldn’t load your account. Try again in a moment.</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={reset}>Retry</Button>
        <Button asChild variant="outline"><Link href="/login">Sign in</Link></Button>
      </div>
    </section>
  );
}
