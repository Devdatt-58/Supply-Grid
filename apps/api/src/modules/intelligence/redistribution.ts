
import type { DecisionInput } from '@supplygrid/contracts';
import { exactMoney } from './replenishment';
import { forecastDemand, higher, lower, sum } from './stock-projection';

export function transferCandidates(input: DecisionInput, destinationShortage: bigint, shortageByDay?: bigint[]) {
  const destination = input.destination;
  if (destination.capacity === null || destinationShortage === 0n) return [];
  return input.sources.flatMap(source => {
    const demand = forecastDemand(source);
    const protectionDays = Math.max(7, source.travelDays + source.reviewDays);
    if (source.safety === null || demand.length < protectionDays) return [];
    const claimed = new Map(source.claimedLots.map(row => [row.id, BigInt(row.quantity)]));
    const lots = source.lots.filter(row => BigInt(row.available) > 0n).sort((a,b) =>
      (a.usableDays ?? Infinity) - (b.usableDays ?? Infinity) || a.receivedOn.localeCompare(b.receivedOn) || a.id.localeCompare(b.id));
    const protectedUnits = sum(demand.slice(0, protectionDays)) + BigInt(source.safety) + BigInt(source.backlog);
    let protect = protectedUnits;
    let remaining = lower(BigInt(destination.capacity!), shortageByDay ? sum(shortageByDay.slice(source.travelDays)) : destinationShortage);
    let selectedUnits = 0n;
    const selections = [];
    for (const lot of lots) {
      const available = higher(0n, BigInt(lot.available) - (claimed.get(lot.id) ?? 0n));
      const usableLocally = lot.usableDays === null || lot.usableDays >= protectionDays ? protect :
        lower(protect, sum(demand.slice(0, lot.usableDays)));
      const local = lower(available, usableLocally);
      protect -= local;
      if (lot.usableDays !== null && lot.usableDays <= source.travelDays + destination.minShelfLife) continue;
      // Credit dated lots only against sell-through through their usable date.
      const sellingDays = lot.usableDays === null ? remaining : sum(forecastDemand(destination)
        .slice(source.travelDays, Math.max(source.travelDays, lot.usableDays - destination.minShelfLife)));
      const sellThroughLimit = lot.usableDays === null ? remaining : higher(0n, sellingDays - selectedUnits);
      const transferred = lower(lower(available - local, remaining), sellThroughLimit);
      if (transferred > 0n) selections.push({ id: lot.id, quantity: transferred.toString(), expiresOn: lot.expiresOn });
      selectedUnits += transferred;
      remaining -= transferred;
    }
    if (protect > 0n || selections.length === 0) return [];
    return [{ sourceId: source.id, units: sum(selections.map(row => BigInt(row.quantity))),
      lead: source.travelDays, cost: exactMoney(source.travelCost), protectedUnits, lotSelections: selections }];
  }).sort((a, b) => {
    if (a.lead !== b.lead) return a.lead - b.lead;
    if (a.units !== b.units) return a.units > b.units ? -1 : 1;
    if (a.cost !== b.cost) return a.cost < b.cost ? -1 : 1;
    return a.sourceId.localeCompare(b.sourceId);
  });
}
