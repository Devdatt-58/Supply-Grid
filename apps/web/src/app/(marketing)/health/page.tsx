import type { Metadata } from "next";
import { QueryProvider } from "@/components/providers/query-provider";
import { ServiceHealth } from "@/components/foundation/service-health";

export const metadata: Metadata = { title: "Service health | SupplyGrid" };

export default function HealthPage() {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-8 sm:px-6 sm:py-16">
      <QueryProvider><ServiceHealth /></QueryProvider>
    </div>
  );
}
