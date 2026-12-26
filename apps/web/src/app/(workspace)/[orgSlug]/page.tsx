import { redirect } from "next/navigation";
import { requireWorkspace } from "@/features/organizations/server-workspace";

export default async function WorkspaceHome({ params }: PageProps<"/[orgSlug]">) {
  const workspace = await requireWorkspace((await params).orgSlug);
  redirect(`/${workspace.slug}/dashboard`);
}
