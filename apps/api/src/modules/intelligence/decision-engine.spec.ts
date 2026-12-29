
import type { DecisionInput, DecisionSite, DecisionSupplier } from '@supplygrid/contracts';
import { generateDecisions } from './decision-engine';
import { evaluatePurchasing, replenishment } from './replenishment';
import { transferCandidates } from './redistribution';
import { stockProjection } from './stock-projection';
import { rankSuppliers } from './supplier-ranking';

const today = '2026-12-01';
const points = (daily: number) => Array.from({ length: 30 }, (_, index) => ({
  date: new Date(Date.UTC(2026, 11, index + 1)).toISOString().slice(0, 10), expected: String(daily),
}));
const site = (id: string, available: number, daily: number, safety: number): DecisionSite => ({
  id, today, version: 1, minShelfLife: 0, safety: String(safety), reviewDays: 7, capacity: '10000', budgetCommitted: '0',
  lots: [{ id: `${id}-lot`, available: String(available), physical: String(available), unusable: '0', reserved: '0',
    receivedOn: '2026-11-01', expiresOn: null, usableDays: null, expired: false, version: 1 }],
  inbound: [], observedToday: '0', backlog: '0', observedDays: 90, recordedDemand: '100',
  thresholds: { nearExpiryDays: 30, overstockCoverageDays: 60, slowMovingAgeDays: 90, deadStockDays: 90 },
  forecast: { id: `${id}-fore`, points: points(daily) },
});
const supply = (id: string, cost: string, leadDays: number): DecisionSupplier => ({
  id, mappingId: id, name: id, active: true, cost, currency: 'INR', minimum: '20', multiple: '10',
  leadDays, version: 1, shelfLife: null, lastPrice: null, samples: 0, promised: 0, onTime: 0,
  leadSum: 0, inspected: '0', rejected: '0', qualityReceipts: 0,
});
const input = (destination = site('D', 240, 40, 80)): DecisionInput => ({
  destination, sources: [], suppliers: [], currency: 'INR', currencyDigits: 2, variantVersion: 1,
  basePerUnit: '1', pack: '5', expiryTracking: false, budget: '999999',
});

describe('decision fixtures', () => {
  it('covers six days and projects the first unmet demand on day seven', () => {
    const value = input();
    const projection = stockProjection(value.destination);
    const order = replenishment(value.destination, 8, supply('A', '100', 8), 5n);
    expect(projection.coverageDays).toBe(6);
    expect(projection.firstShortageDay).toBe(7);
    expect(projection.days.slice(0, 8).reduce((total, row) => total + BigInt(row.shortage), 0n)).toBe(80n);
    expect(order).toMatchObject({ leadDemand: 320n, reorderPoint: 400n, gap: 160n, quantity: 440n, inventoryPosition: 240n });
  });

  it('removes elapsed reservations from the current day estimate and ignores overdue or doubtful inbound', () => {
    const data = site('D', 50, 40, 0);
    data.observedToday = '25';
    data.lots[0].physical = '75';
    data.lots[0].reserved = '25';
    data.inbound = [
      { id: 'old', quantity: '500', date: '2026-11-30', kind: 'purchase', state: 'overdue', version: 1, usableThrough: null },
      { id: 'draft', quantity: '500', date: '2026-12-02', kind: 'purchase', state: 'unconfirmed', version: 1, usableThrough: null },
      { id: 'expected', quantity: '20', date: '2026-12-02', kind: 'transfer', state: 'confirmed', version: 1, usableThrough: null },
    ];
    const answer = stockProjection(data);
    expect(answer.days[0]).toMatchObject({ demand: '15', closing: '35' });
    expect(answer.days[1]).toMatchObject({ inbound: '20', shortage: '0', closing: '15' });
    expect(answer.firstShortageDay).toBe(3);
  });

  it('distinguishes a zero forecast from insufficient evidence and never orders to meet MOQ alone', () => {
    const zero = site('D', 0, 0, 0);
    expect(stockProjection(zero)).toMatchObject({ state: 'zero', coverageDays: null });
    expect(replenishment(zero, 8, supply('A', '1', 8), 5n)).toMatchObject({ quantity: 0n, net: 0n });
    zero.forecast = null;
    expect(stockProjection(zero)).toMatchObject({ state: 'insufficient', coverageDays: null });
  });

  it('greedily proposes 300 units from A, protects C and accounts for earlier lot allocations', () => {
    const value = input(site('B', 50, 50, 0));
    value.sources = [
      { ...site('A', 800, 20, 140), travelDays: 1, travelCost: '1500', claimedLots: [] },
      { ...site('C', 400, 20, 240), travelDays: 1, travelCost: '1000', claimedLots: [] },
    ];
    expect(transferCandidates(value, 300n)).toMatchObject([{ sourceId: 'A', units: 300n, protectedUnits: 300n }]);
    value.sources[0].claimedLots = [{ id: 'A-lot', quantity: '300' }];
    expect(transferCandidates(value, 300n)).toMatchObject([{ sourceId: 'A', units: 200n }]);
  });

  it('applies the deadline before supplier scoring and leaves sparse evidence unknown', () => {
    const value = input();
    value.suppliers = [supply('A', '100', 7), supply('B', '110', 2), supply('C', '95', 10)];
    const ranked = rankSuppliers(evaluatePurchasing(value, 5));
    expect(ranked.filter(row => !row.reasons.length).map(row => row.supplier.id)).toEqual(['B']);
    expect(ranked[0]).toMatchObject({ score: null, reliability: null, quality: null, actualLead: null });
  });

  it('fails closed on unknown capacity and pre-tax budget and requires shelf-life evidence', () => {
    const value = input();
    value.suppliers = [supply('A', '1.2355', 1)];
    value.expiryTracking = true;
    value.destination.capacity = null;
    value.budget = null;
    expect(evaluatePurchasing(value, null)[0].reasons).toEqual(expect.arrayContaining([
      'Available purchase budget is unknown', 'Destination capacity is unknown or unmeasured',
      'Supplier has no verified shelf-life terms',
    ]));
  });

  it('uses owner thresholds and requires explicit coverage for dead stock', () => {
    const value = input(site('D', 30, 0, 0));
    value.destination.thresholds.deadStockDays = 15;
    value.destination.recordedDemand = '0';
    value.destination.observedDays = 14;
    expect(generateDecisions(value).items.some(item => item.kind === 'overstock')).toBe(false);
    value.destination.observedDays = 15;
    expect(generateDecisions(value).items.find(item => item.kind === 'overstock')?.evidence.class).toBe('dead-stock');
  });

  it('simulates eligible lot sell-through and keeps expired goods out of sales actions', () => {
    const value = input(site('D', 150, 20, 0));
    value.destination.lots[0] = { ...value.destination.lots[0], expiresOn: '2026-12-04', usableDays: 3 };
    value.destination.lots.push({ ...value.destination.lots[0], id: 'expired', available: '0', physical: '50',
      expiresOn: '2026-11-30', usableDays: -1, expired: true });
    const result = generateDecisions(value);
    const expiry = result.items.find(item => item.kind === 'expiry');
    expect(expiry).toMatchObject({ action: { kind: 'review-quarantine-or-disposal' },
      evidence: { nearExpiry: [{ projectedUnsold: '90' }], expired: [{ id: 'expired' }] } });
    expect(result.summary.available).toBe('150');
  });
});
