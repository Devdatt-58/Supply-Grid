"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { listWarehouses, warehouseKey, warehousePoll } from "./warehouse-api";

export function WarehouseSelector({ org, slug, viewer }: { org: string; slug: string; viewer: string }) {
  const router = useRouter();
  const [choice, setChoice] = useState("");
  const locations = useInfiniteQuery({
    ...warehousePoll,
    queryKey: [...warehouseKey(viewer, org), "selector"],
    initialPageParam: "",
    queryFn: ({ signal, pageParam }) => listWarehouses(org, { status: "active", limit: "50", after: pageParam }, signal),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  const rows = locations.data?.pages.flatMap((page) => page.items) ?? [];
  const selected = rows.some(({ id }) => id === choice) ? choice : "";
  if (locations.isError || !locations.isFetchedAfterMount || !rows.length) return null;
  return <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => {
    event.preventDefault();
    if (selected) router.push(`/${slug}/warehouses/${selected}`);
  }}>
    <select aria-label="Select warehouse" value={selected} onChange={(event) => setChoice(event.currentTarget.value)}
      className="h-9 max-w-48 rounded-md border border-input bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring">
      <option value="">Select warehouse</option>
      {rows.map(({ id, name, code }) => <option key={id} value={id}>{name} ({code})</option>)}
    </select>
    {selected && <Button size="sm" type="submit" variant="outline">Open</Button>}
    {locations.hasNextPage && <Button size="sm" type="button" variant="ghost" disabled={locations.isFetching}
      onClick={() => void locations.fetchNextPage()}>More warehouses</Button>}
  </form>;
}
