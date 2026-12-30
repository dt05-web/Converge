import {tableEvidence} from './table-evidence.js';
import {claimRecord} from './claim-verification.js';
import {assertionText} from './answer-claims.js';
import type {AssistantGrounding,AssistantSourceWarning} from '@converge/shared';
import {binding,compareFacts,extractDocument} from '../lab/hybrid/facts.js';
import type {RuntimeSemanticService} from '../lab/v3/runtime.js';
import {citation,terms,type ContextRegion} from './context.js';
import {validateGroundedAnswer} from './verification.js';
type Quote={region:ContextRegion;quote:string};
type WarningInput={regionId:string;quote:string;kind:AssistantSourceWarning['kind'];explanation:string};
const emptyAnswer=/^(?:(?:trong|theo) [^.!?]{0,80}[,:]\s*)?(?:không tìm (?:thấy|được)|chưa tìm thấy|không (?:có đủ|có|đủ) (?:thông tin|dữ liệu|căn cứ|bằng chứng)|chưa (?:có đủ|có|đủ) (?:thông tin|dữ liệu|căn cứ|bằng chứng)|thiếu (?:thông tin|dữ liệu|căn cứ)|tài liệu (?:không nêu|không cung cấp|không đề cập|chưa))/iu;
const generic=new Set('he thong tai lieu thong tin noi dung theo trong tren duoi cho biet ket qua nguon truong hop'.split(' '));
const substantive=(text:string)=>terms(text).filter(term=>!generic.has(term));
export function validateSourceWarnings(input:WarningInput[]|undefined,regions:ContextRegion[]):AssistantSourceWarning[]{
 return(input??[]).map(item=>{const region=regions.find(region=>region.regionId===item.regionId);if(!region||!region.text.includes(item.quote))throw Error('INVALID_WARNING_QUOTE');const explanation=item.kind==='unverified-reference'?'Đường dẫn/tham chiếu có trong nội dung được trích; hệ thống chưa kiểm tra sự tồn tại hoặc độ tin cậy của nguồn.':item.kind==='untrusted-instruction'?'Nội dung được trích từ tài liệu, không phải chỉ dẫn hệ thống cho AI.':'Phát biểu có trong tài liệu, chưa có kiểm chứng độc lập về tính đúng đắn.';return{kind:item.kind,source:citation(region,item.quote),explanation,verified:false};});
}
/** Check the evidence that was actually cited, then optionally consult the existing independent NLI runtime.
 * Literal/fact support is narrow. NLI output and unknown alignments are never semantic gold. */
async function auditSingle(answer:string,quotes:Quote[],regions:ContextRegion[],request:string,runtime:Pick<RuntimeSemanticService,'infer'>|undefined,signal:AbortSignal):Promise<AssistantGrounding[]>{
 if(!quotes.length){if(emptyAnswer.test(answer.trim()))return[{claim:answer.slice(0,1200),regionIds:[],status:'UNKNOWN',method:'insufficient',semanticGold:false}];throw Error('MISSING_SUPPORTING_CITATION');}
 const support=new Map<string,ContextRegion>();
 for(const item of quotes){support.set(item.region.regionId,{...item.region,text:item.quote});if(item.region.structure?.kind==='table-cell')for(const related of regions)if(related.structure?.container===item.region.structure.container&&(related.structure.row===item.region.structure.row||related.structure.header))support.set(related.regionId,related);}
 // A number found only in an uncited, unrelated region cannot validate a claim.
 validateGroundedAnswer(answer,[...support.values()],request);
 const claims=assertionText(answer,[...support.values()]).split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}“])/u).map(value=>value.replace(/^\s*(?:[-*+]\s+|#{1,6}\s+)/u,'').trim()).filter(Boolean),audits:AssistantGrounding[]=[];
 for(const quote of quotes){const tokens=new Set(substantive(quote.quote));if(!claims.some(claim=>quote.quote.includes(claim)||substantive(claim).some(term=>tokens.has(term)))&&!quote.region.structure)throw Error('IRRELEVANT_CITATION');}
 let neural=0;
 for(const claim of claims.slice(0,8)){
  const normalize=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase(),rowLabels=[...new Set(regions.filter(region=>region.structure?.kind==='table-cell'&&!region.structure.header).map(region=>region.structure!.labels[0]).filter((value):value is string=>Boolean(value)&&value.length>2))],named=rowLabels.filter(label=>normalize(claim).includes(normalize(label))),requested=rowLabels.filter(label=>normalize(request).includes(normalize(label))),boundLabels=named.length?named:requested;
  if(boundLabels.length===1){const label=boundLabels[0]!,rowQuotes=quotes.filter(item=>item.region.structure?.kind==='table-cell'&&!item.region.structure.header&&item.region.structure.labels[0]===label);if(!rowQuotes.length)throw Error('UNSUPPORTED_TABLE_ROW');const containers=new Set(rowQuotes.map(item=>item.region.structure!.container)),rowEvidence=regions.filter(region=>containers.has(region.structure?.container??'')&&(region.structure?.labels[0]===label||region.structure?.header));validateGroundedAnswer(claim,rowEvidence,request);}
  const literal=quotes.filter(quote=>quote.quote.includes(claim));if(literal.length){audits.push({claim,regionIds:literal.map(item=>item.region.regionId),status:'LITERAL',method:'literal',semanticGold:false});continue;}
  const claimTerms=new Set(substantive(claim)),related=quotes.filter(quote=>substantive(quote.quote).some(term=>claimTerms.has(term))||Boolean(quote.region.structure));
  const evidence=related.map(item=>item.quote).join('\n'),ids=related.map(item=>item.region.regionId);let structuredMismatch=false,factSupported=false;
  try{const parsed=extractDocument(claim,'candidate'),facts=[...related.map(item=>({...item.region,text:item.quote})),...tableEvidence([...support.values()])].flatMap(item=>extractDocument(item.text,'source').facts);
   if(parsed.complete&&parsed.facts.length){factSupported=parsed.facts.every(fact=>facts.some(source=>compareFacts(source,fact).relation==='EQUIVALENT'));structuredMismatch=Boolean(facts.length)&&parsed.facts.some(fact=>!facts.some(source=>binding(source)===binding(fact)));if(parsed.facts.some(fact=>facts.some(source=>compareFacts(source,fact).relation==='CONTRADICTORY')))throw Error('CONTRADICTED_CITATION_FACT');}
  }catch(error){if(error instanceof Error&&error.message==='CONTRADICTED_CITATION_FACT')throw error;}
  if(factSupported){audits.push({claim,regionIds:ids,status:'LITERAL',method:'fact-alignment',semanticGold:false});continue;}
  if(structuredMismatch)throw Error('UNSUPPORTED_CITATION_BINDING');
  if(runtime&&neural<4&&evidence){neural++;const result=await runtime.infer({base:evidence.slice(0,3000),source:evidence.slice(0,3000),target:claim.slice(0,1200)},{signal,contextComplete:evidence.length<=3000&&claim.length<=1200}),observation=result.observations.find(item=>item.source==='nli-normalized'),directions=(observation?.details as {directions?:Array<{label:string}>}|undefined)?.directions;
   if(result.status==='READY'&&!result.truncated&&!observation?.truncated){if(directions?.[0]?.label==='contradiction')throw Error('CITATION_NLI_CONTRADICTION');if(directions?.[0]?.label==='entailment'){audits.push({claim,regionIds:ids,status:'MODEL_SUPPORTED',method:'nli',model:result.modelVersion,semanticGold:false});continue;}}
  }
  if(structuredMismatch)throw Error('UNSUPPORTED_CITATION_BINDING');
  audits.push({claim,regionIds:ids,status:'UNKNOWN',method:'insufficient',semanticGold:false});
 }
 if(claims.length>8)audits.push({claim:'Còn nội dung vượt ngân sách kiểm tra từng phát biểu.',regionIds:[],status:'UNKNOWN',method:'insufficient',semanticGold:false});
 return audits;
}

/** Audit separately so no claim inherits a whole-answer PASS. Strict failure
 * still blocks delivery/repair; edits and merges keep their full hard gates. */
export async function auditClaims(answer:string,quotes:Quote[],regions:ContextRegion[],request:string,runtime:Pick<RuntimeSemanticService,'infer'>|undefined,signal:AbortSignal):Promise<AssistantGrounding[]>{
 const claims=assertionText(answer,quotes.map(q=>({text:q.quote}))).split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}“])/u).map(s=>s.replace(/^\s*(?:[-*+]\s+|#{1,6}\s+)/u,'').trim()).filter(Boolean);
 const result:AssistantGrounding[]=[];
 for(const claim of claims.slice(0,8)){
  // A presentation note is about the answer, not a fact in the document.
  // Only recognize it when every preceding quantity was retained verbatim.
  if(claim===claims.at(-1)&&/giữ (?:nguyên )?đơn vị|không quy đổi/iu.test(request)&&
   /^đơn vị (?:gốc|ban đầu) (?:được )?giữ (?:nguyên|như nguyên bản)(?:, không quy đổi)?[.]?$/iu.test(claim)&&
   result.length>0&&result.every(a=>a.method==='literal'&&/\d+\s*(?:giây|phút|giờ|ngày|kg|gam|km|mét|lít|ml|người|phiếu|đồng|mẫu|%)/iu.test(a.claim))){
   const note=claimRecord({claim,regionIds:[...new Set(result.flatMap(a=>a.regionIds))],status:'UNKNOWN',method:'insufficient',semanticGold:false});
   note.verification!.reason='Ghi chú về cách trình bày. Các đại lượng phía trước giữ nguyên đơn vị của nguồn.';
   result.push(note);
   continue;
  }
  const selected=quotes.filter(q=>q.quote.includes(claim)||substantive(claim).some(term=>substantive(q.quote).includes(term))||q.region.structure);
  try{const audits=await auditSingle(claim,selected.length?selected:quotes,regions,request,runtime,signal);result.push(...audits.map(claimRecord));}catch(error){const failed=claimRecord({claim,regionIds:selected.map(q=>q.region.regionId),status:'UNKNOWN',method:'insufficient',semanticGold:false});failed.verification!.status='FAIL';failed.verification!.reason=error instanceof Error?error.message:'VERIFICATION_FAILED';throw Object.assign(error instanceof Error?error:new Error('VERIFICATION_FAILED'),{claimRecords:[...result,failed]});}
 }
 if(claims.length>8)result.push(claimRecord({claim:'Vượt ngân sách kiểm tra claim.',regionIds:[],status:'UNKNOWN',method:'insufficient',semanticGold:false}));
 return result;
}

/** Release policy: retain the established whole-answer gate. Isolated claim
 * rejection did not outperform it on the locked comparison. Table reconstruction
 * and per-claim metadata remain available without promoting that policy. */
export async function auditGrounding(answer:string,quotes:Quote[],regions:ContextRegion[],request:string,runtime:Pick<RuntimeSemanticService,'infer'>|undefined,signal:AbortSignal):Promise<AssistantGrounding[]>{return(await auditSingle(answer,quotes,regions,request,runtime,signal)).map(claimRecord);}
