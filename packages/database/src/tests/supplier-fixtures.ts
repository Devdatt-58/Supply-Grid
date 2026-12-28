import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { linkTenantFixtureMember } from "./tenant-fixtures.js";

export const requestId = "commercial_fixture";
export type CommercialFixture = { org: string; session: string };
export const supplierProfile = {
  name: "River Foods", contactName: "A. Patel", email: "purchasing@example.invalid", phone: "+91 1234567890",
  address: "15 River Road", gstin: "23ABCDE1234F1Z5", paymentTerms: "Net 30",
};

export async function fixtureAccount(client: Client) {
  const user = randomUUID();
  const session = randomUUID();
  await client.query("INSERT INTO public.users(id,name,email,email_verified) VALUES ($1,'Commercial fixture',$2,true)",
    [user, `commercial-${user}@example.invalid`]);
  await client.query(`INSERT INTO public.sessions(id,token,user_id,expires_at,updated_at)
    VALUES($1,$2,$3,clock_timestamp()+interval '30 minutes',clock_timestamp())`, [session, randomUUID(), user]);
  return { user, session };
}

export async function fixtureWorkspace(client: Client): Promise<CommercialFixture> {
  const { session, user } = await fixtureAccount(client);
  const result = await client.query<{ id: string }>("SELECT id FROM public.f03_create($1,$2,'Commercial fixture',$3,'INR','UTC',$4)",
    [session, randomUUID(), `commerce-${user}`, requestId]);
  return { org: result.rows[0]!.id, session };
}

export async function fixtureMember(client: Client, workspace: CommercialFixture, role: string) {
  const { session, user } = await fixtureAccount(client);
  const member = await linkTenantFixtureMember(workspace.org, user);
  await client.query("SELECT public.f04_change_member($1,$2,$3,ARRAY[$4]::text[],$5)",
    [workspace.org, workspace.session, member, role, requestId]);
  return { org: workspace.org, session, member };
}

export async function fixtureWarehouse(client: Client, workspace: CommercialFixture, code: string) {
  const result = await client.query<{ data: { id: string } }>(
    "SELECT public.f06_write_warehouse($1,$2,'create',NULL,NULL,$3,$4,$5) AS data",
    [workspace.org, workspace.session, { code: `WH-${code}`, name: `Warehouse ${code}`, line1: "River Road",
      locality: "Indore", country: "IN", timezone: "Asia/Kolkata" }, randomUUID(), requestId]);
  return result.rows[0]!.data.id;
}

export async function fixtureVariant(client: Client, workspace: CommercialFixture, code: string, tracked = false) {
  const unit = await client.query<{ id: string }>("SELECT public.f05_write_master($1,$2,'units',NULL,NULL,$3,$4) AS id",
    [workspace.org, workspace.session, { code: `UNIT-${code}`, name: `Unit ${code}`, description: "", dimension: "count",
      numerator: "1", denominator: "1" }, requestId]);
  const product = await client.query<{ data: { id: string; variantId: string } }>(
    "SELECT public.f05_product_command($1,$2,'create',NULL,$3,$4,$5) AS data",
    [workspace.org, workspace.session, { product: { name: code, description: "", batchTracking: tracked, expiryTracking: tracked },
      variant: { sku: code, unitId: unit.rows[0]!.id, packMultiple: "5", attributes: {} } }, requestId, randomUUID()]);
  return product.rows[0]!.data;
}

export const mappingTerms = { supplierSku: "RIVER-ONE", unitPrice: "2.1234", currency: "INR", minimum: "5", multiple: "5", leadDays: 3, active: true };

export async function supplierWrite(client: Client, scope: CommercialFixture, action: string, id: string | null, input: object) {
  const { rows } = await client.query<{ data: { id: string } }>("SELECT public.f08_write($1,$2,$3,$4,$5,$6) AS data",
    [scope.org, scope.session, action, id, input, requestId]);
  return rows[0]!.data;
}

export async function supplierRead<T>(client: Client, scope: CommercialFixture, action: string, id: string | null, input: object = {}) {
  const { rows } = await client.query<{ data: T }>("SELECT public.f08_read($1,$2,$3,$4,$5) AS data",
    [scope.org, scope.session, action, id, input]);
  return rows[0]!.data;
}
