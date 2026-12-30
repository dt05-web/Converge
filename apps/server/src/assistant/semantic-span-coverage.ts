import type {BoundExtraction,Span} from './semantic-span-research.js';
// Research-only audit: source literals must be covered by semantic slots,
// never merely by the full evidence quote. This checks literal coverage,
// not association correctness, semantic entailment, or completeness of prose.
export function auditSpanCoverage(source:string,extraction:BoundExtraction){
 const slots:Span[]=extraction.claims.flatMap(c=>[c.subject,c.predicate,c.object,c.recipient,c.scope,c.quantity,c.condition].filter((s):s is Span=>s!==null));
 const anchors=[...source.matchAll(/\d+(?:[.,:/-]\d+)*(?:\s*%)?|(?<![\p{L}\p{N}])[A-Z]{2,12}(?![\p{L}\p{N}])/gu)].map(m=>({start:m.index!,end:m.index!+m[0].length,text:m[0]}));
 const invalid=slots.filter(s=>s.start<0||s.end>s.start+source.length||s.end>source.length||s.start>=s.end||source.slice(s.start,s.end)!==s.text);
 const uncovered=anchors.filter(a=>!slots.some(s=>s.start<=a.start&&s.end>=a.end));
 const status=invalid.length||uncovered.length?'INCOMPLETE':extraction.status;
 return{status,anchors:anchors.length,covered:anchors.length-uncovered.length,uncovered,invalidSlots:invalid.length,semanticProof:false,autoApply:false};
}
