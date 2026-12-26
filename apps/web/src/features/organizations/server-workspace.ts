import { cache } from "react";
import { notFound } from "next/navigation";
import { apiSuccessSchema, workspaceSlugSchema, workspaceListSchema } from "@supplygrid/contracts";
import { fetchAccountApi, requireAccount } from "@/features/auth/server-account";

export const requireWorkspace = cache(async (slug: string) => {
  if (!workspaceSlugSchema.safeParse(slug).success) notFound();
  const [response, account] = await Promise.all([
    fetchAccountApi(`/api/v1/organizations?slug=${encodeURIComponent(slug)}`),
    requireAccount(),
  ]);
  if (!response.ok) throw new Error("Workspace access could not be verified.");
  const result = apiSuccessSchema(workspaceListSchema).safeParse(await response.json());
  if (!result.success) throw new Error("The workspace service returned an invalid response.");
  const workspace = result.data.data.find((value) => value.slug === slug);
  if (!workspace) notFound();
  return { id: workspace.id, slug: workspace.slug, viewer: account.id };
});
