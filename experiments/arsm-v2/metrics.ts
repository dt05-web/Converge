export function classification(labels: string[], predictions: string[], classes: string[]) {
  if (labels.length !== predictions.length || !labels.length) throw new Error('Invalid evaluation size');
  const perClass = Object.fromEntries(classes.map(label => {
    const tp = labels.filter((value, i) => value === label && predictions[i] === label).length;
    const fp = labels.filter((value, i) => value !== label && predictions[i] === label).length;
    const fn = labels.filter((value, i) => value === label && predictions[i] !== label).length;
    return [label, { support: tp + fn, precision: tp + fp ? tp / (tp + fp) : 0, recall: tp + fn ? tp / (tp + fn) : 0, f1: 2 * tp / Math.max(1, 2 * tp + fp + fn) }];
  }));
  return { total: labels.length, accuracy: labels.filter((value, i) => value === predictions[i]).length / labels.length, macroF1: Object.values(perClass).reduce((sum, item) => sum + item.f1, 0) / classes.length, perClass,
    confusion: Object.fromEntries(classes.map(label => [label, Object.fromEntries(classes.map(prediction => [prediction, labels.filter((value, i) => value === label && predictions[i] === prediction).length]))])) };
}
/** Tied scores are accepted as complete groups, never arbitrarily ordered. */
export function riskMetrics(y: number[], scores: number[]) {
  if (!y.length || y.length !== scores.length || y.some(value => value !== 0 && value !== 1) || scores.some(score => !Number.isFinite(score) || score < 0 || score > 1)) throw new Error('Invalid risk data');
  const thresholds = [...new Set(scores)].sort((a, b) => a - b);
  const curve = [{ threshold: null as number | null, accepted: 0, coverage: 0, risk: null as number | null }, ...thresholds.map(threshold => {
    const selected = scores.flatMap((score, i) => score <= threshold ? [y[i]!] : []);
    return { threshold, accepted: selected.length, coverage: selected.length / y.length, risk: selected.reduce((sum, value) => sum + value, 0) / selected.length };
  })];
  let rightStepAURC = 0;
  for (let i = 1; i < curve.length; i++) rightStepAURC += (curve[i]!.coverage - curve[i - 1]!.coverage) * curve[i]!.risk!;
  const unsafe = y.reduce((a, b) => a + b, 0), safe = y.length - unsafe;
  let wins = 0;
  y.forEach((label, i) => { if (label) y.forEach((other, j) => { if (!other) wins += scores[i]! > scores[j]! ? 1 : scores[i] === scores[j] ? 0.5 : 0; }); });
  let previousRecall = 0, averagePrecision = 0;
  for (const threshold of thresholds.slice().reverse()) {
    const selected = scores.flatMap((score, i) => score >= threshold ? [y[i]!] : []), hits = selected.reduce((a, b) => a + b, 0);
    const recall = unsafe ? hits / unsafe : 0;
    averagePrecision += (recall - previousRecall) * hits / selected.length; previousRecall = recall;
  }
  const bins = Array.from({ length: 10 }, (_, index) => {
    const indices = scores.flatMap((score, i) => Math.min(9, Math.floor(score * 10)) === index ? [i] : []);
    return { count: indices.length, probability: indices.length ? indices.reduce((s, i) => s + scores[i]!, 0) / indices.length : null, unsafeFrequency: indices.length ? indices.reduce((s, i) => s + y[i]!, 0) / indices.length : null };
  });
  const binary = classification(y.map(String), scores.map(score => score >= 0.5 ? '1' : '0'), ['0', '1']);
  return { n: y.length, prevalence: unsafe / y.length, curve, rightStepAURC, auroc: unsafe && safe ? wins / (unsafe * safe) : null, averagePrecision: unsafe ? averagePrecision : null,
    macroF1: binary.macroF1, brier: y.reduce((sum, value, i) => sum + (value - scores[i]!) ** 2, 0) / y.length,
    ece: bins.reduce((sum, bin) => sum + bin.count / y.length * Math.abs((bin.probability ?? 0) - (bin.unsafeFrequency ?? 0)), 0), bins };
}
