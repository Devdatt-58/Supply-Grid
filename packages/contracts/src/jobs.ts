import { z } from 'zod';

export const publicJobTypeSchema = z.enum(['catalog.preview', 'catalog.import', 'catalog.export', 'demand.preview', 'demand.import', 'forecast.run', 'recommendation.run', 'report.export']);
export const jobTypeSchema = z.enum([...publicJobTypeSchema.options, 'event.dispatch', 'event.audit', 'maintenance.run', 'event.notice', 'notification.email']);
export type JobType = z.infer<typeof jobTypeSchema>;
export const jobStateSchema = z.enum(['pending', 'running', 'succeeded', 'failed']);
export const jobReferenceSchema = z.strictObject({
  version: z.literal(1),
  jobId: z.uuid(),
  generation: z.number().int().min(1).max(32_767),
  attempt: z.number().int().min(1).max(5),
});
export type JobReference = z.infer<typeof jobReferenceSchema>;
export const jobStatusSchema = z.strictObject({
  id: z.uuid(),
  type: publicJobTypeSchema,
  state: jobStateSchema,
  progress: z.number().int().min(0).max(100),
  attempts: z.number().int().nonnegative(),
  generation: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  error: z.enum(['authority_lost', 'invalid_input', 'resource_unavailable', 'retry_exhausted']).nullable(),
  result: z.record(z.string(), z.unknown()).nullable(),
});
export type JobStatus = z.infer<typeof jobStatusSchema>;
export const jobKeySchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,63}$/);
export const jobListQuerySchema = z.strictObject({after:z.uuid().optional()});
export const jobReplaySchema = z.strictObject({generation:z.number().int().min(1).max(10)});
export const jobListSchema = z.strictObject({items:jobStatusSchema.array().max(50),nextCursor:z.uuid().nullable()});

export const domainEventSchema = z.strictObject({
  version: z.literal(1),
  eventId: z.uuid(),
  eventType: z.string().max(120).regex(/^[a-z][a-z.]+\.v1$/),
  organizationId: z.uuid(),
  aggregateType: z.string().min(1).max(48),
  aggregateId: z.uuid(),
  aggregateVersion: z.number().int().positive(),
  occurredAt: z.iso.datetime({ offset: true }),
  payload: z.record(z.string(), z.unknown()),
});
export type DomainEvent = z.infer<typeof domainEventSchema>;
