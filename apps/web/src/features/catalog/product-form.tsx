"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { addVariantSchema, archiveProductSchema, changeVariantSchema, createProductSchema, editProductSchema,
  type ProductDetail, type VariantView } from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { productCommand, productError } from "./product-api";
import { metadataInput, ProductFields, variantInput, VariantFields, type ProductWorkspace } from "./product-fields";

type Mode = "new" | "edit" | "variant-new" | "variant-edit" | "archive" | "variant-archive";
const labels: Record<Mode, string> = { new: "Create product", edit: "Save product", "variant-new": "Add variant", "variant-edit": "Save variant",
  archive: "Archive product", "variant-archive": "Archive variant" };

export function ProductForm({ mode, detail, variant, choices, onMore, ...props }: ProductWorkspace & {
  mode: Mode; detail?: ProductDetail; variant?: VariantView; choices?: VariantView[]; onMore?: () => void;
}) {
  const [source] = useState(() => ({ product: detail?.product, variant, currency: props.workspace.currency }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [replacement, setReplacement] = useState({ id: "", sku: "" });
  const createKey = useRef({ input: "", key: "" });
  const { product } = source;
  const current = source.variant;
  const base = `/${props.workspace.slug}/products`;
  const client = useQueryClient();
  const router = useRouter();
  const archiving = mode === "archive" || mode === "variant-archive";
  const showsVariant = mode === "new" || mode === "variant-new" || mode === "variant-edit";
  const mutation = useMutation({ mutationFn: (command: { path: string; method: "POST" | "PATCH"; data: unknown; key?: string }) =>
    productCommand(props.workspace.id, command.path, command.method, command.data, command.key),
  onSuccess: async (reference) => {
    await client.invalidateQueries({ queryKey: workspaceDataKey(props.viewer, props.workspace.id) });
    router.push(`${base}/${reference.id}`);
  } });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    mutation.reset();
    const values = new FormData(event.currentTarget);
    const metadata = metadataInput(values);
    const input = variantInput(values, source.currency);
    if (!input && !archiving && mode !== "edit") { setErrors({ attributes: "Enter a unique name and value on each line." }); return; }
    const body = { sku: values.get("sku"), ...input };
    const reason = values.get("reason");
    const result = mode === "new" ? createProductSchema.safeParse({ product: metadata, variant: body })
      : mode === "edit" ? editProductSchema.safeParse({ product: metadata, version: product?.version })
      : mode === "archive" ? archiveProductSchema.safeParse({ version: product?.version, reason })
      : mode === "variant-new" ? addVariantSchema.safeParse({ productVersion: product?.version, variant: body })
      : mode === "variant-edit" ? changeVariantSchema.safeParse({ action: "edit", productVersion: product?.version, version: current?.version, variant: input })
      : changeVariantSchema.safeParse({ action: "archive", productVersion: product?.version, version: current?.version, reason,
        replaceDefaultWith: replacement.id || null });
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map((issue) => [String(issue.path.at(-1) ?? "form"), issue.message])));
      return;
    }
    setErrors({});
    const id = product?.id;
    if (mode === "new") {
      const normalized = JSON.stringify(result.data);
      if (createKey.current.input !== normalized) createKey.current = { input: normalized, key: crypto.randomUUID() };
      mutation.mutate({ path: "products", method: "POST", data: result.data, key: createKey.current.key });
    } else if (mode === "edit" || mode === "archive" || mode === "variant-new") {
      const suffix = mode === "archive" ? "/archive" : mode === "variant-new" ? "/variants" : "";
      mutation.mutate({ path: `products/${id}${suffix}`, method: mode === "edit" ? "PATCH" : "POST", data: result.data });
    } else {
      mutation.mutate({ path: `variants/${current?.id}`, method: "PATCH", data: result.data });
    }
  }

  const candidateRows = choices?.filter((item) => !item.archived && item.id !== current?.id) ?? [];
  const mustReplace = mode === "variant-archive" && current?.id === product?.defaultVariantId;
  const linked = product ? `${base}/${product.id}` : base;
  return <form className={`${panelClass} space-y-5`} onSubmit={submit}>
    <fieldset className="space-y-5" disabled={mutation.isPending}>
      {(mode === "new" || mode === "edit") && <ProductFields {...props} product={product} errors={errors} />}
      {showsVariant && <>
        {source.currency !== props.workspace.currency && <p role="status" className="text-sm">
          Workspace currency changed to {props.workspace.currency}. Reopen this form to enter prices in the new currency.
        </p>}
        <VariantFields {...props} currency={source.currency} variant={current} errors={errors} />
      </>}
      {archiving && <>
        <p className="text-sm">Archive {current?.sku ?? product?.name}. Its catalog history will remain available.</p>
        {mustReplace && <label className="grid gap-2 text-sm font-medium">Replacement default SKU
          <select className={controlClass} value={replacement.id} required onChange={(event) => {
            const selection = candidateRows.find((item) => item.id === event.target.value);
            setReplacement(selection ? { id: selection.id, sku: selection.sku } : { id: "", sku: "" });
          }}>
            <option value="">Choose an active variant</option>
            {replacement.id && !candidateRows.some((item) => item.id === replacement.id) && <option value={replacement.id}>{replacement.sku}</option>}
            {candidateRows.map((item) => <option key={item.id} value={item.id}>{item.sku}</option>)}
          </select>
        </label>}
        {mustReplace && onMore && <Button type="button" variant="outline" onClick={onMore}>More variants</Button>}
        <TextField label="Archive reason" name="reason" required maxLength={240} error={errors.reason} />
      </>}
    </fieldset>
    {Object.keys(errors).length > 0 && <p role="alert" className="text-sm text-destructive">Check the highlighted catalog details and try again.</p>}
    {mutation.isError && <p role="alert" className="text-sm text-destructive">{productError(mutation.error)}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant={archiving ? "destructive" : "default"} disabled={mutation.isPending}>{mutation.isPending ? "Saving…" : labels[mode]}</Button>
      <Button asChild variant="outline"><a href={linked}>Cancel</a></Button>
    </div>
  </form>;
}
