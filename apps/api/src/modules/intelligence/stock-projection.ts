
import type { DecisionSite } from '@supplygrid/contracts';

export const lower = (left: bigint, right: bigint) => left < right ? left : right;
export const higher = (left: bigint, right: bigint) => left > right ? left : right;
export const sum = (values: readonly bigint[]) => values.reduce((total, value) => total + value, 0n);

type Lot = { id: string; remaining: bigint; usableDays: number | null; receivedOn: string };
const firstExpiry = (a: Lot, b: Lot) => (a.usableDays ?? Infinity) - (b.usableDays ?? Infinity) ||
  a.receivedOn.localeCompare(b.receivedOn) || a.id.localeCompare(b.id);

export function forecastDemand(site: DecisionSite) {
  return site.forecast?.points.map((point, index) => index === 0 ?
    higher(0n, BigInt(point.expected) - BigInt(site.observedToday)) : BigInt(point.expected)) ?? [];
}

export function stockProjection(site: DecisionSite) {
  const quantities = forecastDemand(site);
  const today = site.today;
  const initialLots = site.lots.filter(lot => BigInt(lot.available) > 0n)
    .map(lot => ({ id: lot.id, remaining: BigInt(lot.available), usableDays: lot.usableDays, receivedOn: lot.receivedOn }))
    .sort(firstExpiry);
  const available = sum(initialLots.map(lot => lot.remaining));
  const forecastTotal = sum(quantities);
  const expiryLoss = new Map<string, bigint>();
  const days = site.forecast?.points.map((point, index) => {
    let demand = quantities[index] + (index === 0 ? BigInt(site.backlog) : 0n);
    const arrivals = site.inbound.filter(order => order.state === 'confirmed' && order.date === point.date && order.date > today);
    const received = sum(arrivals.map(order => BigInt(order.quantity)));
    initialLots.push(...arrivals.map(order => ({ id: order.id, remaining: BigInt(order.quantity),
      usableDays: order.usableThrough, receivedOn: order.date! })));
    initialLots.sort(firstExpiry);
    for (const lot of initialLots) {
      if (lot.usableDays !== null && lot.usableDays <= index) {
        if (lot.remaining > 0n) expiryLoss.set(lot.id, lot.remaining);
        lot.remaining = 0n;
      }
      const allocated = lower(lot.remaining, demand);
      lot.remaining -= allocated;
      demand -= allocated;
    }
    return { date: point.date, day: index + 1, demand: (quantities[index] + (index === 0 ? BigInt(site.backlog) : 0n)).toString(),
      inbound: received.toString(), closing: sum(initialLots.map(lot => lot.remaining)).toString(), shortage: demand.toString() };
  }) ?? [];
  // Average daily demand is stored as a ratio of exact integers for evidence.
  const coverage = forecastTotal > 0n
    ? Math.min(Number.MAX_SAFE_INTEGER, Number(available * BigInt(quantities.length)) / Number(forecastTotal))
    : null;
  const first = days.find(day => day.shortage !== '0');
  return {
    availability: available.toString(), coverageDays: coverage, firstShortage: first?.date ?? null,
    firstShortageDay: first?.day ?? null, shortage: sum(days.map(day => BigInt(day.shortage))).toString(),
    state: quantities.length === 0 ? 'insufficient' : forecastTotal === 0n ? 'zero' : 'estimated',
    days, expiryLoss, forecastTotal,
  };
}
