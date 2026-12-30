import {extractDocument,factIdentity,compareFacts} from '../lab/hybrid/facts.js';
import {compareActionClaims,parseActionClaims} from './learning-claim-binding.js';
import {protectedMismatches} from './semantic-pair-audit.js';

export type EvidenceRelation='EQUIVALENT'|'NEAR'|'DIFFERENT'|'CONTRADICTION'|'UNKNOWN';
export type RelationEvidence={relation:EvidenceRelation;proof:string;autoApply:false;requiresReview:boolean};
const result=(relation:EvidenceRelation,proof:string):RelationEvidence=>({relation,proof,autoApply:false,requiresReview:relation!=='EQUIVALENT'});
/** Research-only proof layer. A similarity score or LLM agreement is not a
 * proof. Unknown scope, mixed or unparsed claims never yield equivalence.
 * NEAR means strict information inclusion, not a general similarity judgment. */
export function compareRelationEvidence(a:string,b:string):RelationEvidence{
 if(!a.trim()||!b.trim()||a.length>3000||b.length>3000)return result('UNKNOWN','INPUT_BOUNDS');
 const ac=parseActionClaims(a),bc=parseActionClaims(b);
 if(ac&&bc){
  const action=compareActionClaims(a,b);
  const signature=(c:(typeof ac)[number])=>JSON.stringify([c.actor,c.action,c.object,c.time??null,c.condition??null,c.status,!!c.continuing]);
  const binding=(c:(typeof ac)[number])=>JSON.stringify([c.actor,c.action,c.object,c.time??null,c.condition??null]);
  // Do not classify inconsistent statements as equivalent.
  const conflicts=(x:typeof ac,y:typeof ac)=>x.some(p=>y.some(q=>binding(p)===binding(q)&&!!p.time&&!p.condition&&((p.status==='completed'&&q.status==='not-yet')||(q.status==='completed'&&p.status==='not-yet'))));
  if(conflicts(ac,ac)||conflicts(bc,bc))return result('UNKNOWN','INTERNAL_CONFLICT');
  if(conflicts(ac,bc))return result('CONTRADICTION','EXPLICIT_ACTION_STATUS');
  if(action.status==='MATCH_PARSED_ACTIONS'&&!protectedMismatches(a,b).length)return result('EQUIVALENT','COMPLETE_ACTION_MULTISET');
  const counts=(cs:typeof ac)=>{const out=new Map<string,number>();for(const c of cs){const k=signature(c);out.set(k,(out.get(k)??0)+1);}return out;};
  const x=counts(ac),y=counts(bc),subset=(p:Map<string,number>,q:Map<string,number>)=>[...p].every(([k,n])=>(q.get(k)??0)>=n);
  if(ac.length!==bc.length&&(subset(x,y)||subset(y,x)))return result('NEAR','STRICT_ACTION_INCLUSION');
  if(action.status==='DIFFERENT_PARSED_ACTIONS')return result('DIFFERENT','ACTION_BINDING_OR_STATUS_CHANGED');
  return result('UNKNOWN','ASPECT_OR_LITERAL_NOT_PROVED');
 }
 const x=extractDocument(a,'source'),y=extractDocument(b,'candidate');
 if(!x.complete||!y.complete||!x.facts.length||!y.facts.length||x.invalidDurations.length||y.invalidDurations.length)return result('UNKNOWN','INCOMPLETE_FACT_PARSE');
 // Only use structured assertion types with closed value/permission
 // semantics. Free-form definition/reference or causal text is out of scope.
 const allowed=new Set(['count','metric-value','capacity','validity-duration','expiry-duration','retention-duration','deadline','permission','obligation']);
 if([...x.facts,...y.facts].some(f=>!allowed.has(f.predicate)||!f.provenance.assertion))return result('UNKNOWN','UNSUPPORTED_FACT_TYPE');
 // The fact extractor does not resolve pronouns, deixis, or omitted context.
 const unresolved=/(?:^|\s)(?:họ|nó|đó|ấy|kia|này|người ta|chúng tôi|chúng ta|chúng nó|trước đây|hôm nay|hôm qua|ngày mai)(?:$|[\s,.])/iu;
 if([...x.facts,...y.facts].some(f=>[f.subject,f.object,f.scope,f.condition,f.time].some(s=>s&&unresolved.test(s))))return result('UNKNOWN','UNRESOLVED_CONTEXT');
 const contradictory=(p:typeof x.facts,q:typeof y.facts)=>p.some(f=>q.some(g=>compareFacts(f,g).relation==='CONTRADICTORY'));
 if(contradictory(x.facts,x.facts)||contradictory(y.facts,y.facts))return result('UNKNOWN','INTERNAL_CONFLICT');
 if(contradictory(x.facts,y.facts))return result('CONTRADICTION','BOUND_FACT_CONTRADICTION');
 const before=x.facts.map(factIdentity).sort(),after=y.facts.map(factIdentity).sort();
 if(JSON.stringify(before)===JSON.stringify(after)){
  // Unit conversions are proven by canonical quantities; never ignore a
  // differing acronym or quoted literal even when a parser missed it.
  if(protectedMismatches(a,b).some(m=>m!=='NUMBER'))return result('UNKNOWN','PROTECTED_LITERAL_CHANGED');
  // A differing number outside the parsed value (e.g. subject, scope) is
  // already part of factIdentity. This is still a finite grammar proof only.
  return result('EQUIVALENT','COMPLETE_NORMALIZED_FACT_MULTISET');
 }
 const subset=(p:string[],q:string[])=>{const remaining=q.slice();for(const f of p){const i=remaining.indexOf(f);if(i<0)return false;remaining.splice(i,1);}return true;};
 if(before.length!==after.length&&(subset(before,after)||subset(after,before)))return result('NEAR','STRICT_FACT_INCLUSION');
 return result('DIFFERENT','FACT_BINDING_OR_CONSTRAINT_CHANGED');
}
