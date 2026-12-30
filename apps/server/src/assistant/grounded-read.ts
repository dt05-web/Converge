import type {AssistantCitation,AssistantGrounding,AssistantSourceWarning} from '@converge/shared';
import type {RuntimeSemanticService} from '../lab/v3/runtime.js';
import {citation} from './context.js';
import {auditGrounding,validateSourceWarnings} from './grounding.js';
import {validateGroundedAnswer} from './verification.js';
import {providerOutputSchema,type AssistantProvider,type ProviderInput,type ProviderResult} from './provider.js';
const repairable=new Set(['INVALID_CITATION','INVALID_WARNING_QUOTE','UNSUPPORTED_ANSWER_QUANTITY','UNSUPPORTED_ANSWER_REFERENCE','MISSING_SUPPORTING_CITATION','IRRELEVANT_CITATION','UNSUPPORTED_CITATION_BINDING','UNSUPPORTED_TABLE_ROW','CONTRADICTED_CITATION_FACT','CITATION_NLI_CONTRADICTION']);
export class GroundedReadFailure extends Error{constructor(code:string,readonly attempts:number,readonly failures:string[]){super(code);}}
/** At most one local regeneration; every attempt passes the same independent
 * checks. The feedback contains no oracle answer or out-of-scope document data. */
export async function generateGroundedRead(provider:AssistantProvider,input:ProviderInput,runtime:Pick<RuntimeSemanticService,'infer'>|undefined,signal:AbortSignal,onDelta?:((text:string)=>void),onReset?:()=>void){
 const started=performance.now(),failures:string[]=[];let first:ProviderResult|undefined;
 for(let attempt=0;attempt<2;attempt++){
  try{
   const feedback=attempt?`Kiểm chứng độc lập báo ${failures.at(-1)}. Giữ request gốc và chỉ dùng các vùng đã cấp. Mỗi câu một phát biểu có chủ thể rõ; không đánh số/đặt nhãn điều kiện. Chọn đủ regionId thực sự hỗ trợ từng phát biểu. Không bỏ ý được hỏi để né kiểm tra.`:undefined;
   const result=await provider.generate({...input,...feedback?{verificationFeedback:feedback}:{}},signal,onDelta);if(signal.aborted)throw Error('ABORTED');first??=result;
   const output=providerOutputSchema.parse(result.output),citations:AssistantCitation[]=[];
   if(output.proposedText!==null)throw Error('UNREQUESTED_EDIT');
   for(const cite of output.citations){let region=input.regions.find(region=>region.regionId===cite.regionId);if(!region||!region.text.includes(cite.quote)){const exact=input.regions.filter(region=>region.text.includes(cite.quote));if(exact.length!==1)throw Error('INVALID_CITATION');region=exact[0]!;}citations.push(citation(region,cite.quote));}
   const sourceWarnings:AssistantSourceWarning[]=validateSourceWarnings(output.sourceWarnings,input.regions);validateGroundedAnswer(output.answer,input.regions,input.request);
   const grounding:AssistantGrounding[]=await auditGrounding(output.answer,citations.map(cite=>({region:input.regions.find(region=>region.regionId===cite.regionId)!,quote:cite.quote})),input.regions,input.request,runtime,signal);
   const total=(field:'inputTokens'|'outputTokens')=>attempt&&first?.[field]!==null&&result[field]!==null?first![field]!+result[field]!:result[field];
   return{result:{...result,repairAttempts:attempt,inputTokens:total('inputTokens'),outputTokens:total('outputTokens'),timeToFirstTokenMs:first.timeToFirstTokenMs},citations,sourceWarnings,grounding,failures};
  }catch(error){const code=error instanceof Error?error.message:'SCHEMA_OR_TRANSPORT';failures.push(/^[A-Z_]+$/u.test(code)?code:'SCHEMA_OR_TRANSPORT');if(signal.aborted)throw Error('ABORTED');
   if(attempt||provider.config.name!=='local'||provider.remote||!repairable.has(code)||performance.now()-started>(provider.config.timeoutMs??120000)-8000)throw new GroundedReadFailure(failures.at(-1)!,attempt,failures);
   onReset?.();
  }
 }
 throw Error('UNREACHABLE_READ_STATE');
}
