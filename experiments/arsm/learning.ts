/** CPU baselines with fitted parameters. No LLM, pretrained embedding, or network. */
export const sigmoid = (x: number) => 1 / (1 + Math.exp(-Math.max(-35, Math.min(35, x))));
export type Logistic = { weights: number[]; featureCount: number };
export type Tree = { probability: number; feature?: number; threshold?: number; left?: Tree; right?: Tree };
export type Example = { x: number[]; y: number; family: string; category: string; sampleId: string };
export function predictLogit(model: Logistic, x: number[]) { return model.weights.reduce((sum, w, index) => sum + w * (index === x.length ? 1 : x[index]!), 0); }
export function fitLogistic(rows: Example[], epochs = 800, rate = 0.15, regularization = 0.001) {
  if (!rows.length || new Set(rows.map(row => row.y)).size !== 2) throw new Error('Training requires both labels');
  const model: Logistic = { weights: Array(rows[0]!.x.length + 1).fill(0), featureCount: rows[0]!.x.length };
  const losses: { epoch: number; loss: number }[] = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradient: number[] = model.weights.map(() => 0); let loss = 0;
    for (const row of rows) {
      const probability = sigmoid(predictLogit(model, row.x)), error = probability - row.y;
      loss -= row.y * Math.log(Math.max(1e-12, probability)) + (1 - row.y) * Math.log(Math.max(1e-12, 1 - probability));
      gradient.forEach((_value, index) => { gradient[index]! += error * (index === row.x.length ? 1 : row.x[index]!); });
    }
    model.weights = model.weights.map((weight, index) => weight - rate * (gradient[index]! / rows.length + (index === model.featureCount ? 0 : regularization * weight)));
    if (epoch % 100 === 0 || epoch === epochs - 1) losses.push({ epoch, loss: loss / rows.length });
  }
  return { model, losses };
}
export function fitTree(rows: Example[], depth = 3): Tree {
  const probability = rows.reduce((sum, row) => sum + row.y, 0) / rows.length;
  if (!depth || rows.length < 10 || probability === 0 || probability === 1) return { probability };
  const gini = (part: Example[]) => { const mean = part.reduce((sum, row) => sum + row.y, 0) / part.length; return part.length * 2 * mean * (1 - mean); };
  let best: { score: number; feature: number; threshold: number; left: Example[]; right: Example[] } | undefined;
  for (let feature = 0; feature < rows[0]!.x.length; feature++) {
    const values = [...new Set(rows.map(row => row.x[feature]!))].sort((a, b) => a - b);
    for (let index = 1; index < values.length; index++) {
      const threshold = (values[index - 1]! + values[index]!) / 2;
      const left = rows.filter(row => row.x[feature]! <= threshold), right = rows.filter(row => row.x[feature]! > threshold);
      if (Math.min(left.length, right.length) < 4) continue;
      const score = gini(left) + gini(right);
      if (!best || score < best.score) best = { score, feature, threshold, left, right };
    }
  }
  if (!best || best.score >= gini(rows)) return { probability };
  return { probability, feature: best.feature, threshold: best.threshold, left: fitTree(best.left, depth - 1), right: fitTree(best.right, depth - 1) };
}
export function predictTree(tree: Tree, x: number[]): number { return tree.feature === undefined ? tree.probability : predictTree(x[tree.feature]! <= tree.threshold! ? tree.left! : tree.right!, x); }
export function calibrate(model: Logistic, rows: Example[]) {
  let best = { temperature: 1, nll: Infinity };
  for (const temperature of [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5]) {
    const nll = rows.reduce((sum, row) => { const p = sigmoid(predictLogit(model, row.x) / temperature); return sum - row.y * Math.log(Math.max(p, 1e-12)) - (1 - row.y) * Math.log(Math.max(1 - p, 1e-12)); }, 0) / rows.length;
    if (nll < best.nll) best = { temperature, nll };
  }
  return best;
}
export function metrics(rows: Example[], probabilities: number[], threshold = 0.5) {
  let tp = 0, tn = 0, fp = 0, fn = 0;
  rows.forEach((row, index) => { const prediction = probabilities[index]! >= threshold; if (row.y) { if (prediction) tp++; else fn++; } else { if (prediction) fp++; else tn++; } });
  const bins = Array.from({ length: 10 }, (_value, bin) => rows.map((row, index) => ({ y: row.y, p: probabilities[index]! })).filter(item => Math.min(9, Math.floor(item.p * 10)) === bin));
  const brier = rows.reduce((sum, row, index) => sum + (probabilities[index]! - row.y) ** 2, 0) / rows.length;
  const ece = bins.reduce((sum, bin) => bin.length ? sum + Math.abs(bin.reduce((s, r) => s + r.p - r.y, 0)) / rows.length : sum, 0);
  const curve = [...new Set([0, ...probabilities, 1])].sort((a, b) => a - b).map(cutoff => {
    const accepted = rows.filter((_row, index) => probabilities[index]! <= cutoff);
    return { cutoff, accepted: accepted.length, coverage: accepted.length / rows.length, risk: accepted.length ? accepted.reduce((sum, row) => sum + row.y, 0) / accepted.length : null };
  });
  const unsafeCount = tp + fn, safeCount = tn + fp;
  let aucCredit = 0;
  for (let i = 0; i < rows.length; i++) if (rows[i]!.y) {
    for (let j = 0; j < rows.length; j++) if (!rows[j]!.y) aucCredit += probabilities[i]! > probabilities[j]! ? 1 : probabilities[i] === probabilities[j] ? 0.5 : 0;
  }
  const descending = [...new Set(probabilities)].sort((a, b) => b - a);
  let previousRecall = 0, averagePrecision = 0;
  for (const cutoff of descending) {
    const selected = rows.filter((_row, index) => probabilities[index]! >= cutoff), hits = selected.reduce((sum, row) => sum + row.y, 0);
    const recall = unsafeCount ? hits / unsafeCount : 0;
    averagePrecision += (recall - previousRecall) * hits / selected.length; previousRecall = recall;
  }
  let previousCoverage = 0, aurc = 0;
  for (const point of curve) { if (point.risk !== null) aurc += (point.coverage - previousCoverage) * point.risk; previousCoverage = point.coverage; }
  return { total: rows.length, accuracy: (tp + tn) / rows.length, unsafePrecision: tp + fp ? tp / (tp + fp) : null,
    unsafeRecall: tp + fn ? tp / (tp + fn) : null, macroF1: ((2 * tp / Math.max(1, 2 * tp + fp + fn)) + (2 * tn / Math.max(1, 2 * tn + fp + fn))) / 2,
    confusion: { tp, tn, fp, fn }, auroc: unsafeCount && safeCount ? aucCredit / (unsafeCount * safeCount) : null,
    averagePrecision: unsafeCount ? averagePrecision : null, aurc, brier, ece, reliability: bins.map(bin => ({ count: bin.length, probability: bin.length ? bin.reduce((s, r) => s + r.p, 0) / bin.length : null, unsafeFrequency: bin.length ? bin.reduce((s, r) => s + r.y, 0) / bin.length : null })), riskCoverage: curve };
}
