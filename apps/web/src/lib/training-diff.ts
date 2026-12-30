export function trainingDiff(before: string, after: string): { kind: 'same' | 'added' | 'removed'; text: string }[] {
  const a = before.match(/\s+|\S+/gu) ?? [], b = after.match(/\s+|\S+/gu) ?? [];
  if (a.length > 400 || b.length > 400) return before === after ? [{ kind: 'same', text: after }] : [{ kind: 'removed', text: before }, { kind: 'added', text: after }];
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? 1 + dp[i + 1]![j + 1]! : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const result: { kind: 'same' | 'added' | 'removed'; text: string }[] = []; let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { result.push({ kind: 'same', text: a[i]! }); i++; j++; }
    else if (j < b.length && (i === a.length || dp[i]![j + 1]! >= dp[i + 1]![j]!)) result.push({ kind: 'added', text: b[j++]! });
    else result.push({ kind: 'removed', text: a[i++]! });
  }
  return result;
}
