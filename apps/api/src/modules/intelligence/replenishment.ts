
import type { DecisionInput, DecisionSite, DecisionSupplier } from '@supplygrid/contracts';
import { forecastDemand, higher, sum } from './stock-projection';

export function exactMoney(value: string) {
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0'));
}

export function moneyText(value: bigint) {
  const whole = value / 10_000n;
  const fraction = (value % 10_000n).toString().padStart(4, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

const gcd = (a: bigint, b: bigint): bigint => b === 0n ? a : gcd(b, a % b);
const roundUp = (units: bigint, pack: bigint) => ((units + pack - 1n) / pack) * pack;

function qualifiesInbound(inbound: DecisionSite['inbound'][number], lastDate: string) {
  return inbound.state === 'confirmed' && inbound.date !== null && inbound.date <= lastDate;
}

export function replenishment(site: DecisionSite, lead: number, supplier: Pick<DecisionSupplier, 'minimum' | 'multiple'>, catalogPack: bigint) {
  const demand = forecastDemand(site);
  if (site.safety === null || demand.length === 0 || lead + site.reviewDays > demand.length) return null;
  const safety = BigInt(site.safety);
  const coverage = lead + site.reviewDays;
  const position = (window: number) => {
    const end = site.forecast!.points[Math.max(0, window - 1)].date;
    const available = sum(site.lots.filter(lot => lot.usableDays === null || lot.usableDays >= window)
      .map(lot => BigInt(lot.available)));
    const inbound = window > 0 ? sum(site.inbound.filter(line => qualifiesInbound(line, end) &&
      (line.usableThrough === null || line.usableThrough >= window)).map(line => BigInt(line.quantity))) : 0n;
    return available + inbound - BigInt(site.backlog);
  };
  const leadDemand = sum(demand.slice(0, lead));
  const reorderPoint = leadDemand + safety;
  const gap = higher(0n, reorderPoint - position(lead));
  const inventoryPosition = position(coverage);
  const targetLevel = sum(demand.slice(0, coverage)) + safety;
  const net = higher(0n, targetLevel - inventoryPosition);
  const multiple = BigInt(supplier.multiple);
  const pack = multiple / gcd(multiple, catalogPack) * catalogPack;
  const quantity = net === 0n ? 0n : roundUp(higher(net, BigInt(supplier.minimum)), pack);
  return { leadDemand, reorderPoint, gap, targetLevel, inventoryPosition, net, pack, coverage, quantity };
}

function linePrice(cost: bigint, quantity: bigint, conversion: bigint, digits: number) {
  const minor = 10n ** BigInt(4 - digits);
  const denominator = conversion * minor;
  return (2n * cost * quantity + denominator) / (2n * denominator) * minor;
}

export function evaluatePurchasing(input: DecisionInput, deadline: number | null) {
  const site = input.destination;
  const budget = input.budget === null ? null : higher(0n, exactMoney(input.budget) - exactMoney(site.budgetCommitted));
  return input.suppliers.slice(0, 50).map(supplier => {
    const reasons: string[] = [];
    const plan = replenishment(site, supplier.leadDays, supplier, BigInt(input.pack));
    if (!supplier.active) reasons.push('Inactive supplier or product mapping');
    if (supplier.currency !== input.currency) reasons.push('Currency differs from workspace currency');
    if (deadline !== null && supplier.leadDays >= deadline) reasons.push('Arrival misses the first shortage');
    if (!plan) reasons.push('Forecast horizon or configured safety stock is insufficient');
    if (plan && plan.quantity === 0n) reasons.push('No net replenishment requirement');
    const cost = plan === null ? null : linePrice(exactMoney(supplier.cost), plan.quantity, BigInt(input.basePerUnit), input.currencyDigits);
    if (plan && plan.quantity > 0n) {
      if (budget === null) reasons.push('Available purchase budget is unknown');
      else if (cost! > budget) reasons.push('Estimated pre-tax outlay exceeds available budget');
      if (site.capacity === null) reasons.push('Destination capacity is unknown or unmeasured');
      else if (plan.quantity > BigInt(site.capacity)) reasons.push('Destination capacity is insufficient');
      if (input.expiryTracking && supplier.shelfLife === null) reasons.push('Supplier has no verified shelf-life terms');
      else if (input.expiryTracking && supplier.shelfLife! < Math.max(site.minShelfLife, site.reviewDays)) {
        reasons.push('Supplier shelf life does not cover the minimum and review period');
      }
    }
    return { supplier, plan, cost, reasons };
  });
}
