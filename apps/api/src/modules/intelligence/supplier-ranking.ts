
import { evaluatePurchasing, exactMoney } from './replenishment';

type Candidate = ReturnType<typeof evaluatePurchasing>[number];
const scale = 10_000n;

function ratio(numerator: bigint, denominator: bigint) {
  return numerator * scale / denominator;
}

function normalized(value: bigint, all: bigint[]) {
  const best = all.reduce((minimum, next) => next < minimum ? next : minimum, value);
  const worst = all.reduce((maximum, next) => next > maximum ? next : maximum, value);
  return best === worst ? scale : ratio(worst - value, worst - best);
}

export function rankSuppliers(candidates: Candidate[]) {
  const eligible = candidates.filter(candidate => candidate.reasons.length === 0);
  const prices = eligible.map(candidate => exactMoney(candidate.supplier.cost));
  const leads = eligible.map(candidate => BigInt(candidate.supplier.leadDays));
  const ranked = candidates.map(candidate => {
    const { supplier } = candidate;
    const reliability = supplier.promised >= 3 ? ratio(BigInt(supplier.onTime), BigInt(supplier.promised)) : null;
    const quality = supplier.qualityReceipts >= 3 && BigInt(supplier.inspected) > 0n
      ? ratio(BigInt(supplier.inspected) - BigInt(supplier.rejected), BigInt(supplier.inspected)) : null;
    const actualLead = supplier.samples >= 3 ? supplier.leadSum / supplier.samples : null;
    const score = candidate.reasons.length === 0 && reliability !== null && quality !== null
      ? Number((35n * normalized(exactMoney(supplier.cost), prices) + 25n * normalized(BigInt(supplier.leadDays), leads)
        + 25n * reliability + 15n * quality) / 100n) / 100
      : null;
    return { ...candidate, score, reliability: reliability === null ? null : Number(reliability) / 100,
      quality: quality === null ? null : Number(quality) / 100, actualLead };
  });
  return ranked.sort((a, b) => Number(a.reasons.length > 0) - Number(b.reasons.length > 0) ||
    Number(b.score !== null) - Number(a.score !== null) || (b.score ?? 0) - (a.score ?? 0) ||
    (a.cost !== b.cost && a.cost !== null && b.cost !== null ? a.cost < b.cost ? -1 : 1 : 0) ||
    a.supplier.leadDays - b.supplier.leadDays || a.supplier.id.localeCompare(b.supplier.id));
}
