"use client";

import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { ApiClientError, getServiceStatus, retryServiceStatus } from "@/lib/api-client";

export function ServiceHealth() {
  const query = useQuery({
    queryKey: ["foundation", "service-health"],
    queryFn: ({ signal }) => getServiceStatus(signal),
    retry: retryServiceStatus,
    staleTime: 15_000,
  });

  return (
    <section className="w-full rounded-lg border border-border bg-card p-5 text-card-foreground sm:p-6" aria-labelledby="health-heading">
      <h1 id="health-heading" className="text-xl font-semibold">Service health</h1>
      <div className="my-4 min-h-16">
        {query.isPending ? (
          <LoadingState label={query.isPaused ? "Waiting for a connection…" : "Checking service health…"} />
        ) : query.isError ? (
          <ErrorState
            title="API unavailable"
            description={query.error instanceof ApiClientError && query.error.kind === "timeout"
                ? "The check timed out. Try again."
                : "The readiness check could not complete. Try again."}
          />
        ) : (
          <div role="status">
            <Table label="Service status">
              <tbody className="divide-y divide-border">
                <tr><TableHead scope="row">API</TableHead><TableCell className="text-success-foreground">Available</TableCell></tr>
                <tr>
                  <TableHead scope="row">Database</TableHead>
                  <TableCell className={query.data.database === "ready" ? "text-success-foreground" : "text-danger-foreground"}>
                    {query.data.database === "ready" ? "Ready" : "Unavailable"}
                  </TableCell>
                </tr>
              </tbody>
            </Table>
          </div>
        )}
      </div>
      <Button variant="outline" type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {query.isFetching ? "Checking…" : query.isError || query.data?.database === "unavailable" ? "Try again" : "Check again"}
      </Button>
    </section>
  );
}
