import { notFound } from "next/navigation";
import { organizationIdSchema } from "@supplygrid/contracts";
import { requireWorkspace } from "@/features/organizations/server-workspace";
import { WorkspaceView } from "@/features/organizations/workspace-view";

export default async function JobsPage({params}:PageProps<"/[orgSlug]/jobs/[[...segments]]">) {
  const {orgSlug,segments}=await params;
  const [item]=segments??[];
  if ((segments?.length??0)>1||(item&&item!=="import"&&!organizationIdSchema.safeParse(item).success)) notFound();
  const identity=await requireWorkspace(orgSlug);
  return <WorkspaceView identity={identity} page="jobs" jobRoute={item} />;
}
