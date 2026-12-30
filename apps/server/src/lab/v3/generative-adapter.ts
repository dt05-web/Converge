import { z } from 'zod';
import type { CandidateQuality, RichMergeInput } from '@converge/shared';
import { contentToText } from '@converge/shared';
import { suggestMergeText } from '../../merge/ai/openai.js';
import type { Config } from '../../config.js';
import { qualityCandidate } from './generator.js';
import { analyzeHybrid } from '../hybrid/engine.js';
export const synthesisOutputSchema=z.object({suggestion:z.string().max(2400).nullable(),strategy:z.enum(['FACT_PRESERVING_REWRITE','SEMANTIC_SYNTHESIS','REQUEST_HUMAN_REVIEW']),preservedFacts:z.array(z.string()),removedFacts:z.array(z.string()),introducedFacts:z.array(z.string()),provenance:z.array(z.object({side:z.enum(['base','source','target']),quote:z.string()})),unresolvedRegions:z.array(z.string()),assumptions:z.array(z.string()),reason:z.string().max(800)}).strict();
/** Opt-in adapter only. No remote inference is enabled merely by having a key. */
export async function generateWithRemoteProvider(input:RichMergeInput,config:Extract<Config['mergeAI'],{provider:'openai'}>|undefined,consent:boolean):Promise<{status:'DISABLED'|'READY';candidate:CandidateQuality|null;output:z.infer<typeof synthesisOutputSchema>|null;reason:string}>{
  if(!config||!consent)return{status:'DISABLED',candidate:null,output:null,reason:'Chưa có đồng ý gửi đúng vùng này ra dịch vụ ngoài; không gọi API.'};
  const versions=[input.base,input.source,input.target];if(versions.some(node=>node.content?.length!==1||node.content[0]?.type!=='paragraph'||contentToText(node).length>2400))throw Error('Remote generation is restricted to one selected plain paragraph');
  if(versions.some(node=>node.content?.[0]?.content?.some(child=>child.type!=='text'||child.marks?.length)))throw Error('Formatted content requires preservation review; remote rewrite unavailable');
  const text={base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)},baseline=qualityCandidate(input,input.target,'deterministic','KEEP_TARGET'),hybrid=analyzeHybrid(text);
  const context={...text,region:{id:input.regionId,revisions:input.revisions,contextComplete:input.contextComplete},sourceOperations:baseline.sourceOperations,targetOperations:baseline.targetOperations,relatedRegions:hybrid.documents.flatMap(doc=>doc.regions),intentHypotheses:{source:['UNKNOWN'],target:['UNKNOWN'],confirmed:false},factsToConsider:baseline.alignments,constraints:['Chỉ xử lý vùng được chọn.','Không tự sửa chính tả, số liệu, ngày tháng, tên, phủ định hoặc định dạng.','Không thêm kết luận hoặc xóa ý kiến; giả thuyết intent không phải nhãn xác nhận.'],conflicts:hybrid.graph.findings,evidence:hybrid.evidence};
  const reply=await suggestMergeText(config,context);
  if(!reply.suggestion)return{status:'READY',candidate:null,output:synthesisOutputSchema.parse({suggestion:null,strategy:'REQUEST_HUMAN_REVIEW',preservedFacts:[],removedFacts:[],introducedFacts:[],provenance:[],unresolvedRegions:[input.regionId],assumptions:['Chưa có phương án được xác minh.'],reason:reply.reason}),reason:reply.reason};
  const candidate=qualityCandidate(input,{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:reply.suggestion}]}]},'llm','SEMANTIC_SYNTHESIS',[],[{side:'model:openai',start:0,end:reply.suggestion.length,method:config.model}]);candidate.reasoning=reply.reason;
  const output=synthesisOutputSchema.parse({suggestion:reply.suggestion,strategy:'SEMANTIC_SYNTHESIS',preservedFacts:candidate.preservedFacts,removedFacts:candidate.removedFacts,introducedFacts:candidate.introducedFacts,provenance:hybrid.documents.flatMap(doc=>doc.regions.filter(region=>Boolean(region.text)&&reply.suggestion!.includes(region.text)).map(region=>({side:doc.side,quote:region.text}))),unresolvedRegions:candidate.unresolvedRegions,assumptions:candidate.assumptions,reason:reply.reason});
  return{status:'READY',candidate,output,reason:'Đề xuất đã qua verifier riêng, vẫn cần người duyệt; không tự áp dụng.'};
}
