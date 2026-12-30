import type { DocumentContent } from '@converge/shared';
import { dependencyGraph, normalize, type Finding } from './semantic.js';

// Only evaluate statements coexisting in the actual proposed result, not
// concatenated branch snapshots. Baseline findings remain visible separately.
export function analyzeMergePreview(base: DocumentContent, candidate: DocumentContent) {
  const signature = (finding: Finding) => JSON.stringify([
    finding.validator, finding.status, finding.evidence.map(item => normalize(item.excerpt)).sort(),
  ]);
  const baseline = dependencyGraph(base, 'base');
  const graph = dependencyGraph(candidate, 'candidate');
  const existing = new Set(baseline.findings.map(signature));
  const introduced = graph.findings.filter(item => !existing.has(signature(item)));
  const preexisting = graph.findings.filter(item => existing.has(signature(item)));
  return {
    version: 'merge-preview-rules-v1',
    introduced, preexisting,
    examinedRegions: graph.nodes.length,
    comparisons: graph.comparisons,
    productionAutoEligible: false as const,
    decision: 'REVIEW_REQUIRED' as const,
  };
}
