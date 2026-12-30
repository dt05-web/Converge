import {createYDoc,readContent,editorSchema,type RichMergeInput,type NeuralObservation} from '@converge/shared';
import type {AssistantProvider} from '../../assistant/provider.js';
import {buildContext} from '../../assistant/context.js';
import {planAssistantEdit} from '../../../../../packages/shared/src/assistant-edit.js';
import {buildSemanticMergeGroups} from './semantic-groups.js';
import {qualityCandidate} from '../v3/generator.js';
/** Bounded proposals only. Any uncovered group/unsafe mapping aborts the full
 * candidate, rather than silently keeping target and dropping a source change. */
export async function generateGroupedCandidate(input:RichMergeInput,provider:AssistantProvider,signal:AbortSignal,observations:NeuralObservation[]){
 const analysis=buildSemanticMergeGroups(input),started=performance.now(),groups=analysis.groups;
 if(analysis.status!=='READY'||!groups.length||groups.length>3||groups.some(group=>!group.eligible))return{status:'REVIEW_REQUIRED' as const,candidate:null,groups:analysis,reason:'Nhóm chưa đóng, vượt ngân sách hoặc cấu trúc chưa ánh xạ; cần rà soát, không tự cắt phụ thuộc.'};
 const controller=AbortSignal.any([signal,AbortSignal.timeout(120000)]),doc=createYDoc(input.target),warnings:string[]=[],assumptions:string[]=[],receipts:Array<{groupId:string;regions:string[];requiredRegions:string[];attempts:number;inputTokens:number|null;outputTokens:number|null}>=[];let retried=false;
 try{
  const replacements:Array<{path:number[];before:string;text:string}>=[];
  for(const group of groups){
   const changed=group.regions.filter(region=>region.changed),planning=changed.map(region=>({regionId:region.regionId,hypothesis:region.versions.source===region.versions.target?'identical':region.versions.source===region.versions.base?'target-only':region.versions.target===region.versions.base?'source-only':'competing',confirmedHistory:false})),edits:Array<{regionId:string;text:string}>=[];let attempts=0,inputTokens:number|null=0,outputTokens:number|null=0;
   // Definitions/table headers precede consumers in the context. Planning only
   // describes snapshot differences; it does not confirm author identity/intent.
   while(edits.length<changed.length){
    const missing=changed.filter(region=>!edits.some(edit=>edit.regionId===region.regionId)),generated=await provider.generate({request:'Đề xuất bản nháp giữ thay đổi bổ sung của cả hai nhánh tại đúng vùng. Không đòi thay đổi mới phải có sẵn trong Base. Nếu có xung đột hoặc không đủ mapping, abstain. Không viết kết luận vượt bằng chứng.',tasks:['MERGE_ASSISTANCE'],regions:[],history:[],mergeGroup:{...group,planning},mergeRegionIds:missing.map(region=>region.regionId),...edits.length?{mergeResolvedEdits:edits.map(edit=>({...edit}))}:{}},controller);attempts+=1+(generated.repairAttempts??0);
    inputTokens=inputTokens===null||generated.inputTokens===null?null:inputTokens+generated.inputTokens;outputTokens=outputTokens===null||generated.outputTokens===null?null:outputTokens+generated.outputTokens;
    warnings.push(...generated.output.warnings);assumptions.push(...generated.output.assumptions);
    if(controller.aborted)throw Error('ABORTED');if(generated.output.mergeAbstained)throw Error('MODEL_ABSTAINED');const next=generated.output.regionEdits??[];
    if(new Set(next.map(edit=>edit.regionId)).size!==next.length||next.some(edit=>!missing.some(region=>region.regionId===edit.regionId)||!edit.text.trim()||/[\r\n\u0000]/u.test(edit.text)))throw Error('INVALID_GROUP_PROPOSAL');edits.push(...next);
    if(edits.length<changed.length){if(retried||120000-(performance.now()-started)<8000)throw Error('INCOMPLETE_GROUP_PROPOSAL');retried=true;}
   }
   for(const edit of edits){const region=changed.find(region=>region.regionId===edit.regionId)!;replacements.push({path:region.path,before:region.versions.target!,text:edit.text});}
   receipts.push({groupId:group.id,regions:edits.map(edit=>edit.regionId),requiredRegions:changed.map(region=>region.regionId),attempts,inputTokens,outputTokens});
  }
  for(const replacement of replacements){if(replacement.before===replacement.text)continue;const content=readContent(doc),region=buildContext(content,input.family,'target',input.revisions.target).regions.find(region=>region.path.join('/')===replacement.path.join('/'));if(!region||region.text!==replacement.before)throw Error('GROUP_MAPPING_CHANGED');const change=planAssistantEdit(content,{from:region.from,to:region.to,text:region.text,blockIndex:region.blockIndex},replacement.text,'replace');change.patch(doc);if(JSON.stringify(editorSchema.nodeFromJSON(readContent(doc)).toJSON())!==JSON.stringify(editorSchema.nodeFromJSON(change.content).toJSON()))throw Error('GROUP_PATCH_MISMATCH');}
  const candidate=qualityCandidate(input,readContent(doc),'llm','LOCAL_LLM_DEPENDENCY_GROUP_PROPOSAL',observations,receipts.map(receipt=>({side:'base/source/target',start:0,end:0,method:`bounded-dependency-group:${receipt.groupId}; same-path snapshot hypothesis; not CRDT history`})));candidate.assumptions.push(...assumptions,...warnings,'Các vùng được liên kết bằng cấu trúc hoặc giả thuyết từ vựng; chưa xác nhận identity và ý định tác giả.');candidate.annotationStatus='pending-review';candidate.reasoning='Đề xuất Qwen từ các nhóm phụ thuộc đóng trong ngân sách. Mọi vùng thay đổi phải có kết quả; đối chiếu độc lập toàn candidate, không tự áp dụng.';
  candidate.verification.checks.push({type:'INFORMATION_LOSS',status:'UNKNOWN',scope:'snapshot-identity-and-intent',reason:'Không có lịch sử thao tác thật để xác nhận mapping và ý định; cần người dùng duyệt.',evidence:[]});if(candidate.verification.status==='PASS')candidate.verification.status='UNKNOWN';candidate.riskFeatures.uncertainty=Math.max(.75,candidate.riskFeatures.uncertainty);candidate.autoApply=false;
  return{status:'READY' as const,candidate,groups:analysis,receipts,elapsedMs:performance.now()-started,model:provider.config.model,humanReviewed:false,autoApply:false};
 }catch(error){return{diagnosticCode:error instanceof Error&&/^[A-Z_]+$/u.test(error.message)?error.message:'SCHEMA_OR_PATCH',status:'REVIEW_REQUIRED' as const,candidate:null,groups:analysis,reason:'Model từ chối, chưa đủ mọi vùng hoặc không giữ được ánh xạ rich-text. Không tạo candidate một phần.',elapsedMs:performance.now()-started};}finally{doc.destroy();}
}
