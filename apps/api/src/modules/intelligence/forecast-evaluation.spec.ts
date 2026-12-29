
import { evaluate, forecast, metrics } from './forecast-evaluation';
import { modelInput, naive, type DemandDay } from './forecast-models';

function series(values: readonly (number | null)[]): DemandDay[] {
  return values.map((value, index) => ({
    date: new Date(Date.UTC(2026, 0, index + 1)).toISOString().slice(0, 10),
    demand: value === null ? null : String(value),
    source: value === null ? 'missing' : 'imported',
    censored: false,
  }));
}

describe('chronological demand forecasting', () => {
  const constant = Array.from({ length: 112 }, () => 40);
  const scenarios: [string, number[]][] = [
    ['constant', constant],
    ['rising', constant.map((_, index) => index + 1)],
    ['falling', constant.map((_, index) => 112 - index)],
    ['seasonal', constant.map((_, index) => (index % 7 + 1) * 5)],
    ['intermittent', constant.map((_, index) => index % 9 === 0 ? 40 : 0)],
    ['all-zero', constant.map(() => 0)],
  ];

  test.each(scenarios)('%s yields reproducible nonnegative forecasts', (name, observations) => {
    const history = series(observations);
    const result = forecast(history, 7);
    expect(result).toEqual(forecast(history, 7));
    expect(result.status).toBe('succeeded');
    expect(result.points).toHaveLength(7);
    expect(result.points.every(point => Number(point.expected) >= 0)).toBe(true);
    if (name === 'constant') expect(result.points.every(point => point.expected === '40')).toBe(true);
    if (name === 'all-zero') expect(result.evaluations.every(evaluation => evaluation.holdout.wape === null)).toBe(true);
    if (name === 'seasonal') expect(result.model).toBe('seasonal-naive-7');
  });

  it('does not impute zero for missing, censored or synthetic observations', () => {
    const history = series([0, null, 120, 95]);
    history[2].censored = true;
    history[3].source = 'synthetic';
    expect(modelInput(history)).toEqual([0, null, null, null]);
    expect(forecast(history, 7)).toMatchObject({ status: 'insufficient', points: [], quality: { eligible: 1, missing: 1, censored: 1, synthetic: 1 } });
  });

  it('only trains each fold on dates before its origin', () => {
    const history = series(constant);
    const initial = evaluate(history, modelInput(history), naive, 14);
    const first = initial[0];
    const perturbed = history.map(day => day.date > first.origin ? { ...day, demand: '999' } : day);
    const changed = evaluate(perturbed, modelInput(perturbed), naive, 14);
    expect(changed[0].samples.map(row => row.predicted)).toEqual(first.samples.map(row => row.predicted));
    expect(changed[0].samples[0].actual).toBe(999);
    for (const fold of changed) expect(fold.origin < fold.start && fold.start <= fold.end).toBe(true);
  });

  it('computes signed bias, evaluation coverage and undefined zero-denominator WAPE', () => {
    const samples = [{ actual: 10, predicted: 8, lead: 1 }, { actual: 30, predicted: 34, lead: 2 }];
    expect(metrics(samples, 4)).toEqual({ observations: 2, coverage: 0.5, mae: 3, wape: 0.15, signedBias: 2, normalizedBias: 0.05 });
    expect(metrics([{ actual: 0, predicted: 1, lead: 1 }], 1).wape).toBeNull();
  });
});
