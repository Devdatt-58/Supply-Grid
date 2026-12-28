import { z } from "zod";
import { commercialCursorSchema, commercialPageSchema, commercialVersionSchema } from "./suppliers.js";

const textField = (max: number) => z.string().trim().min(1).max(max).refine((value) => !/[\u0000-\u001f\u007f]/u.test(value));

export const customerInputSchema = z.strictObject({
  name: textField(120),
  contactName: textField(120).nullable(),
  email: z.email().max(254).nullable(),
  phone: z.string().regex(/^[+0-9][0-9 .()/-]{3,31}$/).nullable(),
  gstin: z.string().regex(/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/).nullable(),
});
export const customerEditSchema = customerInputSchema.extend({ version: commercialVersionSchema });
export const customerSchema = customerEditSchema.extend({ id: z.uuid(), active: z.boolean() });
export const customerQuerySchema = commercialCursorSchema.extend({
  search: z.string().trim().max(120).optional(),
  status: z.enum(["active", "archived", "all"]).optional(),
});
export const customerAddressInputSchema = z.strictObject({ label: textField(80), address: textField(400) });
export const customerAddressEditSchema = customerAddressInputSchema.extend({ version: commercialVersionSchema });
export const customerAddressSchema = customerAddressEditSchema.extend({ id: z.uuid() });
export const customerDetailSchema = customerSchema.extend({ addresses: customerAddressSchema.array().max(50) });
export const customerPageSchema = commercialPageSchema(customerSchema);

export type CustomerDetail = z.infer<typeof customerDetailSchema>;
export type CustomerAddress = z.infer<typeof customerAddressSchema>;
