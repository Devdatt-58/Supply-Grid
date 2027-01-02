import { z } from 'zod';
import { csvMappingSchema, exportCatalogSchema } from './products.js';

export const fileLimits = { importBytes: 4 * 1024 * 1024, exportBytes: 8 * 1024 * 1024, importRows: 3_000, chunkRows: 1_000 } as const;
export const fileDigestSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const createUploadSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).regex(/^[^\\/\u0000-\u001f\u007f]+\.csv$/i),
  purpose: z.literal('catalog-import'),
  contentType: z.literal('text/csv'),
  bytes: z.number().int().min(1).max(fileLimits.importBytes),
  sha256: fileDigestSchema,
});
export const fileReferenceSchema = z.strictObject({
  id: z.uuid(), name: z.string().max(120), purpose: z.enum(['catalog-import','catalog-export','import-report','analytics-export']),
  contentType: z.literal('text/csv'), bytes: z.number().int().positive(), sha256: fileDigestSchema,
  state: z.enum(['pending','ready','expired']), expiresAt: z.iso.datetime({offset:true}),
});
export const privateDownloadSchema = z.strictObject({ url: z.url(), expiresAt: z.iso.datetime({offset:true}) });
export const storedAssetSchema = fileReferenceSchema.extend({ key: z.string().regex(/^[a-f0-9-]{36}\/[a-f0-9-]{36}$/) });
export const importPreviewJobSchema = z.strictObject({ fileId:z.uuid(), mapping:csvMappingSchema, currency:z.string().regex(/^[A-Z]{3}$/) });
export const confirmImportJobSchema = z.strictObject({ previewJobId:z.uuid() });
export const exportJobSchema = exportCatalogSchema;
export type CreateUpload = z.infer<typeof createUploadSchema>;
export type FileReference = z.infer<typeof fileReferenceSchema>;
export type ImportPreviewJob = z.infer<typeof importPreviewJobSchema>;
export type ConfirmImportJob = z.infer<typeof confirmImportJobSchema>;
export type ExportJob = z.infer<typeof exportJobSchema>;
