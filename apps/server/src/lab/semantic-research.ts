import type { DocumentContent, TrainingInput } from '@converge/shared';
import { compareRegions, dependencyGraph, facts, regions, verifySemanticCandidate } from '../merge/semantic.js';

/** New research adapter; original v2 module/artifacts remain frozen. */
export function sentenceDocument(content: DocumentContent): DocumentContent {
  const paragraphs = regions(content).flatMap(region => region.text.split(/(?<=[.!?])\s+/u).filter(Boolean));
  return { type: 'doc', content: (paragraphs.length ? paragraphs : ['']).map(text => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })) };
}
export const textDocument = (text: string): DocumentContent => ({ type: 'doc', content: text.split('\n').map(text => ({ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) })) });
export function researchAnalysis(input: TrainingInput) {
  const source = sentenceDocument(textDocument(input.source)), target = sentenceDocument(textDocument(input.target));
  const combined = { type: 'doc', content: [...source.content!, ...target.content!] };
  const graph = dependencyGraph(combined, 'sentence');
  const baseGraph = dependencyGraph(sentenceDocument(textDocument(input.base)), 'base');
  const signature = (finding: typeof graph.findings[number]) => JSON.stringify([finding.validator, finding.evidence.map(e => e.excerpt).sort()]);
  const previous = new Set(baseGraph.findings.map(signature));
  const findings = graph.findings.map(finding => ({ ...finding, origin: previous.has(signature(finding)) ? 'preexisting' : 'introduced-or-unresolved' }));
  const pair = compareRegions({ id: 's', text: input.source, type: 'paragraph', path: [] }, { id: 't', text: input.target, type: 'paragraph', path: [] });
  return { relation: pair.relation, findings, graph, facts: [...regions(source, 'source'), ...regions(target, 'target')].flatMap(facts), productionAutoEligible: false };
}
export function researchVerification(input: TrainingInput, text: string) {
  const docs = { base: sentenceDocument(textDocument(input.base)), source: sentenceDocument(textDocument(input.source)), target: sentenceDocument(textDocument(input.target)) };
  return verifySemanticCandidate(docs, sentenceDocument(textDocument(text)));
}
