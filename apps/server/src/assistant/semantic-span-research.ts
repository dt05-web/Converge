// Research-only binding. The model selects text; the program resolves
// each selection to a unique, verbatim source span. Categorical hypotheses
// are deliberately separate from source quotes. No semantic proof implied.
export type Span={start:number;end:number;text:string};
export type Claim={subject:Span|null;predicate:Span;object:Span|null;recipient:Span|null;scope:Span|null;quantity:Span|null;condition:Span|null;polarity:'POSITIVE'|'NEGATIVE'|'UNCERTAIN';modality:'ASSERTION'|'PERMISSION'|'OBLIGATION'|'NECESSITY'|'SUFFICIENCY'|'OTHER';evidence:Span};
export type BoundExtraction={id:string;status:'COMPLETE'|'UNRESOLVED'|'INCOMPLETE';claims:Claim[]};
const keys=['subject','predicate','object','recipient','scope','quantity','condition','evidence'] as const;
export function bindUniqueSpan(source:string,quote:string):Span|null{
 if(!quote)return null;
 if(!quote.trim()||quote.length>source.length)throw Error('INVALID_SPAN');
 // Case-insensitive comparison is only for matching a literal quote to
 // original text. Return original spelling, not the model's version.
 // Reject ambiguous repeated occurrences rather than choose one.
 const q=quote.normalize('NFC').toLocaleLowerCase('vi');
 let hit:Span|null=null;
 for(let i=0;i<source.length;i++){
  const part=source.slice(i,i+quote.length);
  if(part.normalize('NFC').toLocaleLowerCase('vi')!==q)continue;
  if(hit)throw Error('AMBIGUOUS_SPAN');
  hit={start:i,end:i+quote.length,text:part};
 }
 if(!hit)throw Error('UNANCHORED_SPAN');
 return hit;
}
export function bindExtraction(raw:unknown,id:string,source:string):BoundExtraction{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('INVALID_EXTRACTION');
 const r=raw as Record<string,unknown>;
 if(r.id!==id||!['COMPLETE','UNRESOLVED','INCOMPLETE'].includes(String(r.status))||!Array.isArray(r.claims)||r.claims.length>8)throw Error('INVALID_EXTRACTION');
 const claims=r.claims.map(c=>{
  if(!c||typeof c!=='object'||keys.some(k=>typeof c[k]!=='string')||!['POSITIVE','NEGATIVE','UNCERTAIN'].includes(c.polarity)||!['ASSERTION','PERMISSION','OBLIGATION','NECESSITY','SUFFICIENCY','OTHER'].includes(c.modality))throw Error('INVALID_CLAIM');
  const spans=Object.fromEntries(keys.map(k=>[k,bindUniqueSpan(source,c[k])])) as Record<typeof keys[number],Span|null>;
  if(!spans.predicate||!spans.evidence)throw Error('MISSING_PREDICATE_OR_EVIDENCE');
  const ev=spans.evidence;
  // Predicate must be inside the asserted evidence. Scope or actor may be
  // elsewhere (e.g. in a sentence prefix); preserve those exact offsets.
  if(spans.predicate.start<ev.start||spans.predicate.end>ev.end)throw Error('PREDICATE_OUTSIDE_EVIDENCE');
  return {...spans,predicate:spans.predicate,evidence:ev,polarity:c.polarity,modality:c.modality} as Claim;
 });
 if(r.status==='COMPLETE'&&!claims.length)throw Error('EMPTY_COMPLETE');
 return{id,status:r.status as BoundExtraction['status'],claims};
}
