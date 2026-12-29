
import type { DecisionInput, DecisionKind, DecisionSite } from '@supplygrid/contracts';
import { evaluatePurchasing, moneyText } from './replenishment';
import { transferCandidates } from './redistribution';
import { forecastDemand, stockProjection } from './stock-projection';
import { rankSuppliers } from './supplier-ranking';

type Evidence = Record<string, unknown>;
type Recommendation = {
  kind: DecisionKind; priority: 1 | 2 | 3 | 4; explanation: string;
  evidence: Evidence; action: Evidence; impact: Evidence; assumptions: string[];
  financial: Evidence | null; sourceWarehouseId: string | null;
};

const defaultRecommendation = {
  financial: null, sourceWarehouseId: null, assumptions: [], impact: {},
} as const;

function stockout(projection: ReturnType<typeof stockProjection>, site: DecisionSite): Recommendation[] {
  const first = projection.firstShortageDay;
  if (first === null) return [];
  return [{ ...defaultRecommendation, kind: 'stockout', priority: first <= 2 ? 1 : first <= 7 ? 2 : 3,
    explanation: `Available supply first falls short on ${projection.firstShortage}.`,
    evidence: { firstShortage: projection.firstShortage, eligible: projection.availability,
      shortage: projection.shortage, coverageDays: projection.coverageDays, daily: projection.days,
      inbound: site.inbound.filter(line => line.state !== 'confirmed').map(({ id, state, date, kind }) => ({ id, state, date, kind })) },
    action: { kind: 'review-shortage' }, impact: { projectedShortageUnits: projection.shortage },
    assumptions: ['Confirmed receipts arrive at the beginning of their scheduled business date.',
      'Projected shortage measures daily unmet demand. Current unallocated commitments enter the first bucket.'],
  }];
}

function purchasing(input: DecisionInput, projection: ReturnType<typeof stockProjection>) {
  if (projection.state !== 'estimated' || input.suppliers.length === 0) return { items: [], selected: undefined };
  const ranked = rankSuppliers(evaluatePurchasing(input, projection.firstShortageDay));
  const selected = ranked.find(row => row.reasons.length === 0);
  const financial = { currency: input.currency, supplierCountTruncated: input.suppliers.length > 50, suppliers: ranked.map(row => ({
    id: row.supplier.id, mappingId: row.supplier.mappingId, name: row.supplier.name,
    unitPrice: row.supplier.cost, lastPurchasePrice: row.supplier.lastPrice,
    quotedLeadDays: row.supplier.leadDays, meanMeasuredLeadDays: row.actualLead,
    onTimeRate: row.reliability, acceptedQualityRate: row.quality,
    receivedOrders: row.supplier.samples, promisedOrders: row.supplier.promised,
    qualityReceipts: row.supplier.qualityReceipts, rejectedUnits: row.supplier.rejected,
    estimatedCashOutlay: row.cost === null ? null : moneyText(row.cost),
    score: row.score, excluded: row.reasons,
  })) };
  const items: Recommendation[] = [{
    ...defaultRecommendation, kind: 'supplier-comparison', priority: 4,
    explanation: selected ? 'Supplier terms and receipt history support a feasible purchasing option.' :
      'No current supplier meets all purchasing constraints.',
    evidence: {}, action: { kind: 'review-supplier-terms' }, financial,
    assumptions: ['Price is per catalog unit. Supplier score requires enough dated and inspected receipts.'],
  }];
  if (selected?.plan) {
    const plan = selected.plan;
    items.push({ ...defaultRecommendation, kind: 'replenishment', priority: projection.firstShortageDay !== null ? 2 : 3,
      explanation: 'A supplier can meet the calculated net replenishment requirement.',
      evidence: { leadDemand: plan.leadDemand.toString(), reorderPoint: plan.reorderPoint.toString(),
        reorderPointGap: plan.gap.toString(), inventoryPosition: plan.inventoryPosition.toString(),
        targetLevel: plan.targetLevel.toString(), targetDays: plan.coverage, netRequirement: plan.net.toString(),
        minOrder: selected.supplier.minimum, packMultiple: plan.pack.toString() },
      action: { kind: 'review-purchase', quantity: plan.quantity.toString() }, impact: { additionalStock: plan.quantity.toString() },
      financial: { supplierId: selected.supplier.id, supplier: selected.supplier.name, currency: input.currency,
        estimatedCashOutlay: moneyText(selected.cost!) },
      assumptions: ['The proposed quantity includes pack and minimum-order rounding.',
        'Cash outlay is an estimate before taxes and discounts.'],
    });
  }
  return { items, selected };
}

function redistribution(input: DecisionInput, projection: ReturnType<typeof stockProjection>,
  purchase: ReturnType<typeof purchasing>['selected']): Recommendation[] {
  const first = projection.firstShortageDay;
  if (first === null) return [];
  const [selected] = transferCandidates(input, BigInt(projection.shortage), projection.days.map(day => BigInt(day.shortage))).filter(candidate => candidate.lead < projection.days.length);
  if (!selected) return [];
  const comparable = purchase?.plan?.quantity === selected.units && purchase.cost !== null;
  const preferred = comparable
    ? selected.lead < purchase.supplier.leadDays || selected.lead === purchase.supplier.leadDays && selected.cost <= purchase.cost!
      ? 'transfer-first' : 'purchase-first'
    : 'review-feasible-options';
  return [{ ...defaultRecommendation, kind: 'redistribution', priority: selected.lead < first ? 2 : 3,
    explanation: selected.lead < first ? 'Transferable stock can arrive before the projected shortage.' :
      'Transferable stock can reduce shortages after the first projected shortage.',
    evidence: { protectedSourceUnits: selected.protectedUnits.toString(), transitDays: selected.lead,
      firstShortage: projection.firstShortage, lots: selected.lotSelections,
      alternative: preferred },
    action: { kind: 'review-transfer', quantity: selected.units.toString() }, impact: { potentialSupply: selected.units.toString() },
    sourceWarehouseId: selected.sourceId,
    financial: { currency: input.currency, transferCashOutlay: moneyText(selected.cost),
      purchaseCashOutlay: comparable ? moneyText(purchase.cost!) : null,
      estimatedCashOutlayDifference: comparable ? (purchase.cost! < selected.cost ? '-' : '') +
        moneyText(purchase.cost! < selected.cost ? selected.cost - purchase.cost! : purchase.cost! - selected.cost) : null },
    assumptions: ['Source demand, confirmed commitments and safety stock are protected.',
      'Cash outlay difference compares equal base-unit quantities and represents an estimate.'],
  }];
}

function expiry(input: DecisionInput, projection: ReturnType<typeof stockProjection>): Recommendation[] {
  const site = input.destination;
  const expired = site.lots.filter(lot => lot.expired && BigInt(lot.physical) > BigInt(lot.unusable));
  const risk = site.lots.filter(lot => !lot.expired && lot.usableDays !== null && lot.usableDays <= site.thresholds.nearExpiryDays && BigInt(lot.available) > 0n);
  if (!expired.length && !risk.length) return [];
  return [{ ...defaultRecommendation, kind: 'expiry', priority: expired.length ? 1 : 2,
    explanation: expired.length ? 'Expired stock requires an authorized disposition review.' :
      'Eligible lots are approaching their last usable business date.',
    evidence: { expired: expired.slice(0, 50).map(lot => ({ id: lot.id, expiresOn: lot.expiresOn, physical: lot.physical })),
      nearExpiry: risk.slice(0, 50).map(lot => ({ id: lot.id, expiresOn: lot.expiresOn, available: lot.available,
        projectedUnsold: projection.expiryLoss.get(lot.id)?.toString() ??
          (lot.usableDays! < projection.days.length ? '0' : null) })) },
    action: { kind: expired.length ? 'review-quarantine-or-disposal' : 'prioritize-fefo',
      eligibleReviews: risk.length ? ['redistribution', 'supplier-return', 'authorized-discount'] : [] },
    assumptions: ['Projected unsold units use first-expiring, first-out allocation within the forecast window.'],
  }];
}

function overstock(site: DecisionSite, projection: ReturnType<typeof stockProjection>): Recommendation[] {
  const day = Date.parse(site.today);
  const thresholds = site.thresholds;
  const aged = (limit: number) => site.lots.filter(lot => BigInt(lot.available) > 0n && day - Date.parse(lot.receivedOn) >= limit * 86_400_000);
  const old = aged(thresholds.slowMovingAgeDays);
  const dead = site.observedDays === thresholds.deadStockDays && site.recordedDemand === '0' && aged(thresholds.deadStockDays).length > 0;
  const coverage = projection.coverageDays;
  const excess = coverage !== null && coverage > thresholds.overstockCoverageDays;
  const slow = old.length > 0 && coverage !== null && coverage > thresholds.slowMovingAgeDays;
  if (!dead && !excess && !slow) return [];
  return [{ ...defaultRecommendation, kind: 'overstock', priority: 4,
    explanation: dead ? `Older eligible stock has zero recorded demand across ${thresholds.deadStockDays} observed days.` :
      slow ? 'Older stock exceeds expected sell-through.' : `Current stock covers more than ${thresholds.overstockCoverageDays} days of expected demand.`,
    evidence: { class: dead ? 'dead-stock' : slow ? 'slow-moving' : 'overstock',
      coverageDays: coverage, agedLotCount: old.length, observedDays: site.observedDays, recordedDemand: site.recordedDemand, thresholds },
    action: { kind: 'review-redistribution-or-supplier-return' },
    assumptions: ['Coverage uses average demand in the current forecast horizon.'],
  }];
}

export function generateDecisions(input: DecisionInput) {
  const site = input.destination;
  const projection = stockProjection(site);
  const incomplete = site.lots.length > 500 || site.inbound.length > 500;
  const purchase = incomplete ? { items: [], selected: undefined } : purchasing(input, projection);
  const items = [
    ...(incomplete ? [] : stockout(projection, site)),
    ...purchase.items,
    ...(incomplete || input.sources.some(source => source.lots.length > 500) ? [] : redistribution(input, projection, purchase.selected)),
    ...expiry(input, projection),
    ...(incomplete ? [] : overstock(site, projection)),
  ].sort((a,b) => a.priority - b.priority || a.kind.localeCompare(b.kind));
  return {
    summary: {
      state: incomplete ? 'incomplete' : projection.state,
      available: incomplete ? null : projection.availability,
      coverageDays: incomplete ? null : projection.coverageDays,
      firstShortage: incomplete ? null : projection.firstShortage,
      forecastId: site.forecast?.id ?? null,
      daily: incomplete ? [] : projection.days,
      issue: incomplete ? 'The bounded inventory or inbound window is incomplete.' :
        !site.forecast ? 'A current forecast is unavailable.' : null,
      forecastDays: forecastDemand(site).length,
    },
    items,
  };
}
