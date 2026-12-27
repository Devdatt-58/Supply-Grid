"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState, type FormEvent } from "react";
import {
  catalogBaseUnits, catalogDimensionSchema, createBrandSchema, createCategorySchema, createUnitSchema,
  editBrandSchema, editCategorySchema, editUnitSchema, type CatalogKind, type CatalogRecord, type OrganizationProfile,
} from "@supplygrid/contracts";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/field";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/status-state";
import { Table, TableCell, TableHead } from "@/components/ui/table";
import { workspaceDataKey } from "@/features/organizations/organization-api";
import { controlClass, panelClass } from "@/features/organizations/workspace-fields";
import { ApiClientError } from "@/lib/api-client";
import { catalogError, catalogList, saveCatalogMaster } from "./catalog-api";
import { CatalogNavigation } from "./catalog-navigation";

const singular = { categories: "category", units: "unit", brands: "brand" };
const dimensions = { count: "Count", mass: "Mass", volume: "Volume" };
export const catalogTitles = { categories: "Categories", units: "Units of measure", brands: "Brands" };
type Props = { workspace: OrganizationProfile; viewer: string; kind: CatalogKind };

function useCatalogList(props: Props, after: string, search: string, activeOnly = false) {
  const client = useQueryClient();
  const key = workspaceDataKey(props.viewer, props.workspace.id);
  return useQuery({
    queryKey: [...key, "catalog", props.workspace.permissions.join(","), props.kind, after, search, activeOnly],
    async queryFn({ signal }) {
      try { return await catalogList(props.workspace.id, props.kind, after, search, activeOnly, signal); }
      catch (error) {
        if (error instanceof ApiClientError && [401, 403, 404].includes(error.status ?? 0)) {
          void client.invalidateQueries({ queryKey: key, exact: true });
        }
        throw error;
      }
    },
    refetchOnMount: "always", gcTime: 0, retry: false,
  });
}

export function CatalogView(props: Props) {
  const { workspace, kind } = props;
  if (!workspace.permissions.includes("product:read")) {
    return <ErrorState title="Catalog access unavailable" description="Your workspace permissions do not allow access to this page." />;
  }
  const canWrite = workspace.permissions.includes("product:write");
  return <>
    <CatalogNavigation workspace={workspace} current={kind} />
    <MasterList key={`${kind}:${canWrite}`} {...props} canWrite={canWrite} />
  </>;
}

function Search({ label, search, onSearch }: { label: string; search: string; onSearch: (value: string) => void }) {
  return <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
    event.preventDefault();
    onSearch(String(new FormData(event.currentTarget).get("search") ?? "").trim());
  }}>
    <TextField name="search" type="search" label={label} defaultValue={search} maxLength={120} />
    <Button variant="outline" type="submit">Search</Button>
  </form>;
}

function MasterList({ canWrite, ...props }: Props & { canWrite: boolean }) {
  const [after, setAfter] = useState("");
  const [search, setSearch] = useState("");
  const [edit, setEdit] = useState<CatalogRecord | "new" | null>(null);
  const query = useCatalogList(props, after, search);
  const { kind } = props;
  const entry = singular[kind];
  if (canWrite && edit) return <MasterForm {...props} record={edit === "new" ? null : edit}
    onClose={() => setEdit(null)} onSaved={() => { setEdit(null); setAfter(""); setSearch(""); }} />;
  return <section className={`${panelClass} space-y-4`}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <Search label={`Search ${catalogTitles[kind].toLowerCase()}`} search={search} onSearch={(value) => { setSearch(value); setAfter(""); }} />
      {canWrite && <Button onClick={() => setEdit("new")}>Add {entry}</Button>}
    </div>
    {query.isPending && <LoadingState label={`Loading ${catalogTitles[kind].toLowerCase()}…`} />}
    {query.isError && <>
      <ErrorState title={`${catalogTitles[kind]} unavailable`} description={catalogError(query.error)} />
      <Button variant="outline" onClick={() => void query.refetch()}>Try again</Button>
    </>}
    {query.data && (query.data.items.length ? (
      <Table label={catalogTitles[kind]}>
        <thead><tr className="border-b text-muted-foreground">
          <TableHead scope="col">Name</TableHead><TableHead scope="col">Code</TableHead>
          {kind === "units" && <><TableHead scope="col">Dimension</TableHead><TableHead scope="col">Base conversion</TableHead></>}
          {kind === "categories" && <TableHead scope="col">Parent category</TableHead>}
          <TableHead scope="col">Status</TableHead>
          {canWrite && <TableHead scope="col">Actions</TableHead>}
        </tr></thead>
        <tbody>{query.data.items.map((record) => <tr className="border-b last:border-0" key={record.id}>
          <TableCell className="font-medium">{record.name}</TableCell><TableCell>{record.code}</TableCell>
          {record.kind === "units" && <><TableCell>{dimensions[record.dimension]}</TableCell>
            <TableCell>{record.numerator}{record.denominator !== "1" ? ` / ${record.denominator}` : ""} × {catalogBaseUnits[record.dimension].toLowerCase()}</TableCell></>}
          {record.kind === "categories" && <TableCell>{record.parentName ?? "—"}</TableCell>}
          <TableCell>{record.archived ? "Archived" : "Active"}</TableCell>
          {canWrite && <TableCell>{!record.archived && <Button variant="ghost" aria-label={`Edit ${record.name}`} onClick={() => setEdit(record)}>Edit</Button>}</TableCell>}
        </tr>)}</tbody>
      </Table>
    ) : <EmptyState title={`No ${catalogTitles[kind].toLowerCase()} found`} description={search ? "Try a different search." : "Entries will appear here after they are created."} />)}
    {(after || query.data?.nextCursor) && <div className="flex flex-wrap gap-2">
      {after && <Button variant="outline" onClick={() => setAfter("")}>First page</Button>}
      {query.data?.nextCursor && <Button variant="outline" onClick={() => setAfter(query.data?.nextCursor ?? "")}>Next page</Button>}
    </div>}
  </section>;
}

function ParentPicker({ props, record, disabled }: { props: Props; record: Extract<CatalogRecord, { kind: "categories" }> | null; disabled: boolean }) {
  const id = useId();
  const [after, setAfter] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState({ id: record?.parentId ?? "", name: record?.parentName ?? "" });
  const query = useCatalogList(props, after, search, true);
  const choices = query.data?.items.filter((item) => item.id !== record?.id) ?? [];
  return <div className="space-y-2">
    <label className="block text-sm font-medium" htmlFor={id}>Parent category</label>
    <select className={controlClass} id={id} name="parentId" value={selected.id} disabled={disabled}
      onChange={(event) => {
        const choice = choices.find((item) => item.id === event.target.value);
        setSelected({ id: choice?.id ?? "", name: choice?.name ?? "" });
      }}>
      <option value="">None</option>
      {selected.id && !choices.some((item) => item.id === selected.id) && <option value={selected.id}>{selected.name}</option>}
      {choices.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.code})</option>)}
    </select>
    <TextField type="search" label="Filter parent categories" value={search} maxLength={120} disabled={disabled}
      onChange={(event) => { setSearch(event.target.value); setAfter(""); }} />
    {query.isPending && <span role="status" className="text-sm text-muted-foreground">Loading parent categories…</span>}
    {query.isError && <Button type="button" variant="outline" onClick={() => void query.refetch()}>Retry loading parent categories</Button>}
    {(after || query.data?.nextCursor) && <div className="flex flex-wrap gap-2">
      {after && <Button type="button" variant="outline" onClick={() => setAfter("")}>First parent page</Button>}
      {query.data?.nextCursor && <Button type="button" variant="outline" onClick={() => setAfter(query.data?.nextCursor ?? "")}>Next parent page</Button>}
    </div>}
  </div>;
}

function MasterForm({ record, onClose, onSaved, ...props }: Props & { record: CatalogRecord | null; onClose: () => void; onSaved: () => void }) {
  const { kind, workspace, viewer } = props;
  const unit = record?.kind === "units" ? record : null;
  const category = record?.kind === "categories" ? record : null;
  const [dimension, setDimension] = useState(unit?.dimension ?? "count");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const client = useQueryClient();
  const key = workspaceDataKey(viewer, workspace.id);
  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof saveCatalogMaster>[2]) => saveCatalogMaster(workspace.id, kind, data, record?.id),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: [...key, "catalog"] }); onSaved(); },
    onError: (error) => {
      if (error instanceof ApiClientError && [401, 403, 404].includes(error.status ?? 0)) {
        void client.invalidateQueries({ queryKey: key, exact: true });
      }
    },
  });
  const id = useId();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const shared = { name: fields.get("name"), description: fields.get("description") };
    const status = { version: record?.version, archived: fields.has("archived") };
    const units = { ...shared, dimension, numerator: fields.get("numerator"), denominator: fields.get("denominator") };
    const categories = { ...shared, parentId: fields.get("parentId") || null };
    const result = kind === "units" ? (record ? editUnitSchema.safeParse({ ...units, version: record.version })
      : createUnitSchema.safeParse({ ...units, code: fields.get("code") }))
      : kind === "categories" ? (record ? editCategorySchema.safeParse({ ...categories, ...status }) : createCategorySchema.safeParse(categories))
      : record ? editBrandSchema.safeParse({ ...shared, ...status }) : createBrandSchema.safeParse(shared);
    mutation.reset();
    if (!result.success) {
      setErrors(Object.fromEntries(result.error.issues.map(({ path, message }) => [String(path[0]), message])));
      return;
    }
    setErrors({});
    mutation.mutate(result.data);
  }

  return <form className={`${panelClass} space-y-4`} onSubmit={submit}>
    <h2 className="text-lg font-semibold">{record ? "Edit" : "Add"} {singular[kind]}</h2>
    <fieldset disabled={mutation.isPending} className="grid gap-4">
      <TextField name="name" label="Name" defaultValue={record?.name} maxLength={120} required error={errors.name} />
      {(kind === "units" || record) && <TextField name="code" label="Code" defaultValue={record?.code} readOnly={!!record}
        required={kind === "units" && !record} maxLength={64} error={errors.code} />}
      {kind === "categories" && <ParentPicker props={props} record={category} disabled={mutation.isPending} />}
      {kind === "units" && <>
        <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={`${id}-dimension`}>Dimension</label>
          <select className={controlClass} id={`${id}-dimension`} value={dimension}
            onChange={(event) => setDimension(catalogDimensionSchema.parse(event.target.value))}>
            {catalogDimensionSchema.options.map((value) => <option key={value} value={value}>{dimensions[value]}</option>)}
          </select>
        </div>
        <TextField label="Base unit" value={catalogBaseUnits[dimension]} readOnly />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="numerator" label="Conversion numerator" inputMode="numeric" defaultValue={unit?.numerator ?? "1"} required error={errors.numerator} />
          <TextField name="denominator" label="Conversion denominator" inputMode="numeric" defaultValue={unit?.denominator ?? "1"} required error={errors.denominator} />
        </div>
      </>}
      <div className="grid gap-2"><label className="text-sm font-medium" htmlFor={`${id}-description`}>Description</label>
        <textarea className={`${controlClass} min-h-20 py-2`} id={`${id}-description`} name="description" maxLength={1000} defaultValue={record?.description} />
      </div>
      {record && kind !== "units" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="archived" /> Archive this {singular[kind]}</label>}
    </fieldset>
    {mutation.isError && <p role="alert" className="text-sm text-destructive">{catalogError(mutation.error)}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={mutation.isPending}>{mutation.isPending ? "Saving…" : `Save ${singular[kind]}`}</Button>
      <Button type="button" variant="outline" disabled={mutation.isPending} onClick={onClose}>Back to {catalogTitles[kind].toLowerCase()}</Button>
    </div>
  </form>;
}
