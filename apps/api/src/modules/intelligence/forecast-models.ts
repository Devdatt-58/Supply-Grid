
export type DemandDay = {
  date: string;
  demand: string | null;
  source: 'operational' | 'imported' | 'missing' | 'synthetic';
  censored: boolean;
};

export type Model = {
  name: string;
  minimum: number;
  predict(history: readonly (number | null)[], horizon: number): (number | null)[];
};

const known = (values: readonly (number | null)[]): number[] =>
  values.filter((value): value is number => value !== null);

const repeat = (value: number | null, horizon: number) =>
  Array.from({ length: horizon }, () => value);

export const naive: Model = {
  name: 'naive',
  minimum: 1,
  predict(history, horizon) {
    return repeat(known(history).at(-1) ?? null, horizon);
  },
};

export const movingAverage: Model = {
  name: 'moving-average-7',
  minimum: 4,
  predict(history, horizon) {
    const values = known(history.slice(-7));
    return repeat(values.length >= this.minimum
      ? values.reduce((sum, value) => sum + value, 0) / values.length
      : null, horizon);
  },
};

function smoothing(alpha: number): Model {
  return {
    name: `exponential-smoothing-${alpha}`,
    minimum: 4,
    predict(history, horizon) {
      const values = known(history);
      const first = values[0];
      if (first === undefined || values.length < this.minimum) return repeat(null, horizon);
      const level = values.slice(1).reduce((prior, demand) => alpha * demand + (1 - alpha) * prior, first);
      return repeat(level, horizon);
    },
  };
}

export const seasonalNaive: Model = {
  name: 'seasonal-naive-7',
  minimum: 21,
  predict(history, horizon) {
    if (history.length < 21 || known(history.slice(-21)).length < 18) return repeat(null, horizon);
    const week = history.slice(-7);
    return Array.from({ length: horizon }, (_, index) => week[index % 7] ?? null);
  },
};

export const models = Object.freeze([naive, movingAverage, smoothing(0.2), smoothing(0.5), smoothing(0.8), seasonalNaive]);

export function modelInput(days: readonly DemandDay[]) {
  // Orders observed during a stockout are a lower bound on total demand.
  return days.map(day => {
    if (day.demand === null || day.censored || day.source === 'synthetic' || day.source === 'missing') return null;
    const value = BigInt(day.demand);
    return value >= 0n && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
  });
}
