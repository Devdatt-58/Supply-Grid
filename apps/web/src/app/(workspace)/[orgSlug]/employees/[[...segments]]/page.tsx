import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import type { EmployeeRoute } from "@/features/employees/employee-view";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

function employeeRoute(segments?: string[]): EmployeeRoute {
  if (!segments?.length) return { view: "list" };
  if (segments.length !== 1) notFound();
  const [part] = segments;
  if (part === "invite" || part === "invitations") return { view: part };
  const member = organizationIdSchema.safeParse(part);
  if (!member.success) notFound();
  return { view: "detail", member: member.data };
}

export default async function EmployeesPage({ params }: PageProps<"/[orgSlug]/employees/[[...segments]]">) {
  const { orgSlug, segments } = await params;
  const identity = await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="employees" employeeRoute={employeeRoute(segments)} />;
}
