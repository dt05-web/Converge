import { contentToText,type RichMergeInput,type NeuralObservation } from '@converge/shared';
import type { AssistantProvider } from '../../assistant/provider.js';
import { buildContext } from '../../assistant/context.js';
import {generateGroupedCandidate} from './grouped-candidates.js';
import { qualityCandidate } from '../v3/generator.js';
/** The LLM proposes text; the independent ARSM verifier supplies findings.
 * Neither the LLM's confidence nor its self-evaluation is a gold label. */
export async function generateLocalSemanticCandidate(input:RichMergeInput,provider:AssistantProvider|undefined,signal:AbortSignal,observations:NeuralObservation[]=[]){
 if(!provider||provider.remote||provider.config.name!=='local')return{status:'UNAVAILABLE' as const,reason:'Chưa có LLM cục bộ; không chuyển sang dịch vụ ngoài.',candidate:null};
 const versions=[input.base,input.source,input.target];if(versions.some(d=>d.content?.length!==1||d.content[0]?.type!=='paragraph'||d.content[0].content?.some(n=>n.type!=='text'||n.marks?.length)))return generateGroupedCandidate(input,provider,signal,observations);
 if(versions.reduce((s,d)=>s+contentToText(d).length,0)>3000)return{status:'LIMITED' as const,reason:'Nhóm vượt ngân sách ngữ cảnh cục bộ.',candidate:null};
 const regions=versions.flatMap((d,i)=>buildContext(d,'merge-input',String(i),input.revisions[i===1?'source':'target']).regions.map(r=>({...r,regionId:['base','source','target'][i]!,headingPath:[['Base — bản gốc','Source — nhánh phụ','Target — bản chính'][i]!]})));
 const started=performance.now();try{
  const generated=await provider.generate({request:'Đề xuất một câu/đoạn hợp nhất từ Base, Source, Target. Kết hợp các thay đổi bổ sung có căn cứ, không chỉ nối nguyên văn hai bản. Không tự chọn quy định đúng khi mâu thuẫn; trong trường hợp đó hãy nói cần tác giả xác nhận. answer chỉ chứa văn bản đề xuất. assumptions nêu các giả thuyết ý định và quan hệ, warnings nêu xung đột/câu hỏi cho tác giả. proposedText=null. Không tự tạo số liệu, nguồn hoặc kết luận.',tasks:['MERGE_ASSISTANCE'],regions,history:[]},AbortSignal.any([signal,AbortSignal.timeout(provider.config.timeoutMs??120000)]));
  if(signal.aborted)throw Error('ABORTED');const text=generated.output.answer;if(text.length>6000||/[\r\n\u0000]/u.test(text))throw Error('UNSUPPORTED_RESULT_STRUCTURE');
  const candidate=qualityCandidate(input,{type:'doc',content:[{...structuredClone(input.target.content![0]!),content:[{type:'text',text}]}]},'llm','LOCAL_LLM_SEMANTIC_PROPOSAL',observations,[{side:'base/source/target',start:0,end:0,method:`local-llm-inference:${provider.config.model}; independent ARSM verification, not semantic gold`}]);
  candidate.reasoning='Phương án do LLM cục bộ sinh từ ba bản. Điểm xếp hạng không xác nhận an toàn; xem kiểm chứng và những giả thuyết chưa được xác nhận.';candidate.assumptions.push(...generated.output.assumptions,...generated.output.warnings);candidate.annotationStatus='pending-review';
  return{status:'READY' as const,candidate,model:provider.config.model,elapsedMs:performance.now()-started,usage:{inputTokens:generated.inputTokens,outputTokens:generated.outputTokens},humanReviewed:false,autoApply:false};
 }catch{return{status:'UNAVAILABLE' as const,candidate:null,reason:'LLM cục bộ chưa trả phương án hoàn chỉnh hợp lệ. Không có nội dung nào được áp dụng.',elapsedMs:performance.now()-started};}
}
