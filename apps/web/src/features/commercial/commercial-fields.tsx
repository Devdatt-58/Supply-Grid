import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/status-state";
import { commercialError } from "./commercial-api";

export const selectClass = "h-10 min-w-0 rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function CommercialLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} className="font-medium text-primary underline underline-offset-2">{children}</a>;
}

export function CommercialLoad({ error, ready, title, children }: { error: unknown; ready: boolean; title: string; children: ReactNode }) {
  if (error) return <ErrorState title={`${title} unavailable`} description={commercialError(error)} />;
  if (!ready) return <LoadingState label={`Loading ${title.toLowerCase()}…`} />;
  return children;
}

export function CommercialPagination({ cursors, next, change }: { cursors: string[]; next?: string | null; change: (value: string[]) => void }) {
  if (!next && cursors.length === 1) return null;
  return <nav aria-label="Pagination" className="flex justify-end gap-2">
    <Button variant="outline" disabled={cursors.length === 1} onClick={() => change(cursors.slice(0, -1))}>Previous</Button>
    <Button variant="outline" disabled={!next} onClick={() => next && change([...cursors, next])}>Next</Button>
  </nav>;
}
