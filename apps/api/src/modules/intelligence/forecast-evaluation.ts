
import { modelInput, models, naive, type DemandDay, type Model } from './forecast-models';

type ErrorSample = { actual: number; predicted: number; lead: number };
export type Fold = {
  origin: string; start: string; end: string; possible: number; samples: ErrorSample[];
};

export function metrics(samples: readonly ErrorSample[], possible: number) {
  const total = samples.reduce((sum, row) => sum + row.actual, 0);
  const absolute = samples.reduce((sum, row) => sum + Math.abs(row.predicted - row.actual), 0);
  const signed = samples.reduce((sum, row) => sum + row.predicted - row.actual, 0);
  return {
    observations: samples.length,
    coverage: possible > 0 ? samples.length / possible : 0,
    mae: samples.length > 0 ? absolute / samples.length : null,
    wape: total > 0 ? absolute / total : null,
    signedBias: signed,
    normalizedBias: total > 0 ? signed / total : null,
  };
}

export function evaluate(days: readonly DemandDay[], values: readonly (number | null)[], model: Model, horizon: number) {
  const folds: Fold[] = [];
  const first = Math.max(28, days.length - 112);
  for (let origin = first; origin < days.length; origin += 7) {
    const training = values.slice(0, origin);
    if (training.filter(value => value !== null).length < 10) continue;
    const length = Math.min(horizon, days.length - origin);
    const predictions = model.predict(training, length);
    const samples = [];
    for (let lead = 0; lead < length; lead++) {
      const actual = values[origin + lead];
      const predicted = predictions[lead];
      if (actual == null || predicted == null) continue;
      samples.push({ actual, predicted: Math.round(predicted), lead: lead + 1 });
    }
    folds.push({
      origin: days[origin - 1].date, start: days[origin].date, end: days[origin + length - 1].date,
      possible: length, samples,
    });
  }
  return folds;
}

function dateAfter(date: string, days: number) {
  const instant = new Date(`${date}T00:00:00.000Z`);
  instant.setUTCDate(instant.getUTCDate() + days);
  return instant.toISOString().slice(0, 10);
}

function absoluteErrorBand(samples: readonly ErrorSample[], lead: number) {
  const comparable = samples.filter(row => row.lead === lead)
    .map(row => Math.abs(row.predicted - row.actual)).sort((a, b) => a - b);
  return comparable.length >= 8 ? comparable[Math.ceil(0.9 * comparable.length) - 1] : null;
}

export function forecast(days: readonly DemandDay[], horizon: number) {
  const values = modelInput(days);
  const eligible = values.filter(value => value !== null).length;
  const quality = {
    eligible, days: days.length,
    missing: days.filter(day => day.source === 'missing').length,
    censored: days.filter(day => day.censored).length,
    synthetic: days.filter(day => day.source === 'synthetic').length,
    excluded: days.length - eligible,
    coverage: days.length ? eligible / days.length : 0,
  };
  const end = days.at(-1)?.date;
  if (!end || eligible < 14 || quality.coverage < 0.35 ||
    values.slice(-28).filter(value => value !== null).length < 7) {
    return { status: 'insufficient' as const, quality, model: null, evaluations: [], points: [] };
  }
  const comparisons = models.map(model => {
    const folds = evaluate(days, values, model, horizon);
    const holdout = folds.slice(-2);
    const holdoutStart = holdout[0]?.start;
    const validation = folds.slice(0, -2).filter(fold => holdoutStart && fold.end < holdoutStart);
    const summarize = (items: Fold[]) =>
      metrics(items.flatMap(fold => fold.samples), items.reduce((sum, fold) => sum + fold.possible, 0));
    return { model, folds, calibration: validation.flatMap(fold => fold.samples), validation: summarize(validation), holdout: summarize(holdout) };
  });
  const baseline = comparisons[0].validation;
  const selected = comparisons
    .filter(candidate => candidate.validation.observations >= 8 &&
      candidate.validation.observations === baseline.observations &&
      candidate.validation.mae !== null &&
      candidate.model.predict(values, horizon).every(value => value !== null))
    .sort((a, b) => a.validation.mae! - b.validation.mae!)[0] ?? comparisons[0];
  const predicted = selected.model.predict(values, horizon);
  const residuals = selected.calibration;
  return {
    status: 'succeeded' as const, quality, model: selected.model?.name ?? naive.name,
    evaluations: comparisons.map(({ model, folds, validation, holdout }) => ({
      model: model.name, validation, holdout,
      folds: folds.map(({ samples, ...window }) => ({ ...window, metrics: metrics(samples, window.possible) })),
    })),
    points: predicted.map((value, index) => {
      const expected = Math.round(value!);
      const error = absoluteErrorBand(residuals, index + 1);
      return { date: dateAfter(end, index + 1), expected: String(expected),
        lower: error === null ? null : String(Math.max(0, Math.floor(expected - error))),
        upper: error === null ? null : String(Math.ceil(expected + error)) };
    }),
  };
}
