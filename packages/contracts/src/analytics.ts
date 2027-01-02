import { z } from "zod";
import { storedAssetSchema } from "./files.js";

export const analyticsReport = z.enum(["inventory", "sales", "procurement", "suppliers", "warehouses", "stockouts",
  "expiry", "turnover", "forecast-accuracy", "recommendations"]);
export type AnalyticsReport = z.infer<typeof analyticsReport>;
export const analyticsPeriod = z.strictObject({ from: z.iso.date().optional(), to: z.iso.date().optional(), warehouseId: z.uuid().optional() });
export const analyticsQuery = analyticsPeriod.extend({ page: z.coerce.number().int().min(1).max(200).optional() });
export const analyticsExport = z.strictObject({ report: analyticsReport, filters: analyticsPeriod });
const value = z.string().nullable();
const values = z.record(z.string(), value);
const snapshot = z.strictObject({
  from: z.iso.date(), to: z.iso.date(), warehouseId: z.uuid().nullable(), currency: z.string().length(3),
  timezone: z.string(), asOf: z.iso.datetime({ offset: true }),
});
export const analyticsRow = z.strictObject({ key: z.string(), label: z.string(), warehouseId: z.uuid().nullable(),
  resourceId: z.uuid().nullable(), values });
export const analyticsResult = z.strictObject({ snapshot, report: analyticsReport, totals: values,
  rows: analyticsRow.array().max(10_001), page: z.number().int().positive(), hasMore: z.boolean() });
export const dashboardResult = z.strictObject({ snapshot, metrics: values,
  reports: z.partialRecord(analyticsReport, analyticsResult),
  activity: z.strictObject({ id: z.uuid(), label: z.string(), at: z.iso.datetime({ offset: true }) }).array().max(8),
});
export const stagedReportFile = z.strictObject({ asset: storedAssetSchema, content: z.string() });
export const reportExportSource = z.union([stagedReportFile, z.strictObject({ report: analyticsResult })]);

export const analyticsTitles: Record<AnalyticsReport, string> = {
  inventory: "Inventory", sales: "Sales", procurement: "Procurement", suppliers: "Supplier performance",
  warehouses: "Warehouse utilization", stockouts: "Stockouts", expiry: "Expiry risk", turnover: "Inventory turnover and aging",
  "forecast-accuracy": "Forecast performance", recommendations: "Recommendation outcomes",
};

export const metricLabels: Record<string, string> = {
  inventoryValue: "Physical inventory value", unusableValue: "Unusable inventory value", usableValue: "Usable inventory value",
  transitValue: "In-transit inventory value", costGaps: "Lots without comparable cost", physical: "Physical base units",
  available: "Available base units", reserved: "Reserved base units", unusable: "Unusable base units", transit: "In-transit base units",
  lowStock: "Low-stock SKU locations", threshold: "Reorder threshold", age: "Weighted age (days)", expiry: "Expiry date",
  daysRemaining: "Days to expiry", expiredLots: "Expired lots", expiringLots: "Expiring lots", capacity: "Configured capacity",
  used: "Physical capacity used", utilization: "Utilization %", capacityUnit: "Capacity unit", incomplete: "Unmeasured active SKUs",
  sales: "Dispatched sales before tax", returns: "Executed returns before tax", netSales: "Net sales before tax",
  margin: "Gross margin estimate", cogs: "Estimated cost of goods sold", approvedOrders: "Eligible orders", orders: "Orders",
  dispatchedOrders: "Dispatched orders", deliveredOrders: "Delivered orders", fulfillment: "Dispatch fulfillment %",
  ordered: "Ordered base units", dispatched: "Dispatched base units", delivered: "Delivered base units", returned: "Returned base units",
  openSales: "Open sales orders", openPurchases: "Open purchase orders", approvals: "Pending purchase approvals",
  receipts: "Goods receipts", issued: "Issued purchase orders", expenditure: "Net received purchase cost before tax and discounts",
  received: "Received base units", accepted: "Accepted base units", rejected: "Rejected base units", pendingInspection: "Pending inspection base units",
  leadDays: "Mean first receipt lead (days)", onTime: "On-time first receipts %", promised: "Dated first receipts",
  receivedOrders: "Purchase orders with first receipt", rejection: "Rejected / resolved base units %",
  observedDays: "Observed SKU-location days", missingDays: "Unobserved days", coverage: "Observation coverage %",
  stockoutDays: "Observed stockout days", frequency: "Observed stockout rate %", episodes: "Observed stockout episodes", longest: "Longest observed run (days)",
  observations: "Scored observations", mae: "Holdout MAE (base units)", wape: "Holdout WAPE %", bias: "Holdout signed bias (base units)",
  baselineMae: "Naive holdout MAE", baselineWape: "Naive holdout WAPE %", forecastExpected: "Expected base units", freshness: "Forecast freshness",
  pending: "Awaiting review", reviewed: "Reviewed", approved: "Approved", rejectedRecommendations: "Rejected recommendations",
  executed: "Draft created", expired: "Expired", superseded: "Superseded", reviewRate: "Review rate %", executionRate: "Execution rate %",
  linked: "Accessible linked draft", fulfilled: "Accepted base units", estimatedQuantity: "Original proposal base units",
  estimatedCash: "Estimated cash outlay", realized: "Realized financial benefit", state: "Status", averageValue: "Average physical inventory value",
  turnover: "Inventory turns for selected period",
};
