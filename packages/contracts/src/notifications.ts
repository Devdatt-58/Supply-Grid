import {z} from 'zod';

export const notificationTypes = [
  'stock.low','stock.expiring','stock.expired','purchase.approval','purchase.delayed','purchase.received',
  'sales.confirmed','sales.packed','sales.delivered','sales.expired','transfer.dispatched','transfer.received',
  'transfer.delayed','transfer.loss','transfer.expired','recommendation.ready',
] as const;
export const notificationTypeSchema=z.enum(notificationTypes);
export const notificationChannelSchema=z.enum(['in-app','email']);
export const notificationResources=['inventory','purchase','sales','transfer','recommendation'] as const;
export const notificationSchema=z.strictObject({
  id:z.uuid(),type:notificationTypeSchema,resource:z.enum(notificationResources),resourceId:z.uuid(),warehouseId:z.uuid(),
  createdAt:z.iso.datetime({offset:true}),readAt:z.iso.datetime({offset:true}).nullable(),
});
export const notificationListSchema=z.strictObject({items:notificationSchema.array().max(50),nextCursor:z.uuid().nullable()});
export const notificationCountSchema=z.strictObject({unread:z.number().int().nonnegative()});
export const notificationReadResultSchema=z.strictObject({marked:z.number().int().nonnegative()});
export const notificationFilterSchema=z.strictObject({after:z.uuid().optional(),state:z.enum(['all','unread','read']).default('all'),
  type:notificationTypeSchema.optional()});
export const notificationPreferenceChangeSchema=z.strictObject({type:notificationTypeSchema,channel:notificationChannelSchema,enabled:z.boolean()});
export const notificationPreferenceSchema=notificationPreferenceChangeSchema.extend({required:z.boolean()});
export const notificationPreferencesSchema=notificationPreferenceSchema.array().max(notificationTypes.length*2);
export const realtimeHintSchema=z.strictObject({category:z.enum(['notifications','inventory','sales','transfers','jobs'])});
export const realtimeHandshakeSchema=z.strictObject({organizationId:z.uuid()});
export type Notification=z.infer<typeof notificationSchema>;
export type NotificationType=z.infer<typeof notificationTypeSchema>;
export type NotificationFilter=z.infer<typeof notificationFilterSchema>;
export type NotificationPreferenceChange=z.infer<typeof notificationPreferenceChangeSchema>;
export type RealtimeHint=z.infer<typeof realtimeHintSchema>;

export const notificationLabels: Record<NotificationType,string> = {
  'stock.low':'Stock is at or below its reorder point', 'stock.expiring':'Stock is approaching expiry',
  'stock.expired':'Stock has expired', 'purchase.approval':'Purchase order needs approval',
  'purchase.delayed':'Purchase delivery is overdue', 'purchase.received':'Purchase receipt recorded',
  'sales.confirmed':'Sales order ready for picking', 'sales.packed':'Sales order packed',
  'sales.delivered':'Sales order delivered', 'sales.expired':'Sales reservation expired',
  'transfer.dispatched':'Transfer dispatched', 'transfer.received':'Transfer receipt recorded',
  'transfer.delayed':'Transfer is overdue', 'transfer.loss':'Transfer loss needs attention',
  'transfer.expired':'Transfer reservation expired', 'recommendation.ready':'Recommendation ready for review',
};
