import { z } from 'zod';

export const minPasswordLength = 12;
export const maxPasswordLength = 128;
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const name = z.string().trim().min(1).max(120);
const password = z.string().min(minPasswordLength).max(maxPasswordLength);
const token = z.string().min(1).max(2048);

export const registerSchema = z.strictObject({
  name, email, password, confirmPassword: password,
}).refine((value) => value.password === value.confirmPassword, { path: ['confirmPassword'] });
export const signInSchema = z.strictObject({ email, password: z.string().min(1).max(maxPasswordLength) });
export const authEmailSchema = z.strictObject({ email });
export const verifyEmailSchema = z.strictObject({ token });
export const resetPasswordSchema = z.strictObject({
  token, newPassword: password, confirmPassword: password,
}).refine((value) => value.newPassword === value.confirmPassword, { path: ['confirmPassword'] });
export const updateProfileSchema = z.strictObject({ name });
export const accountSummarySchema = z.strictObject({ id: z.string(), name: z.string(), email: z.email(), emailVerified: z.boolean() });
export const authSessionSchema = z.strictObject({
  user: accountSummarySchema,
  session: z.strictObject({ id: z.string(), expiresAt: z.iso.datetime() }),
}).nullable();
export const authSuccessSchema = z.strictObject({ success: z.literal(true) });
export const sessionSummarySchema = z.strictObject({
  id: z.string(),
  current: z.boolean(),
  expiresAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  userAgent: z.string().nullable(),
});
export const sessionListSchema = z.array(sessionSummarySchema);
export const revokeResultSchema = z.strictObject({ current: z.boolean() });
export type AccountSummary = z.infer<typeof accountSummarySchema>;
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
