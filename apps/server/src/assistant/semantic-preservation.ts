import {extractDocument,factIdentity} from '../lab/hybrid/facts.js';
import {verifyAssistantProposal} from './verification.js';
import type {RuntimeSemanticService} from '../lab/v3/runtime.js';
export type PreservationKind='EXACT_MATCH'|'SEMANTIC_EQUIVALENT'|'COMPLEMENTARY'|'PARTIAL_PRESERVATION'|'INFORMATION_LOSS'|'UNSUPPORTED_ADDITION'|'CONTRADICTION'|'UNKNOWN';
/** Separate semantic assessment from literal-contract ranker and structural
 * provenance. Weak NLI predictions never upgrade edit/merge acceptance. */
export async function semanticPreservation(original:string,proposed:string,runtime?:Pick<RuntimeSemanticService,'infer'>,signal?:AbortSignal,request=''){
 const guard=verifyAssistantProposal(original,proposed,request),a=extractDocument(original,'source'),b=extractDocument(proposed,'candidate');
 const result=(kind:PreservationKind,status:'PASS'|'FAIL'|'UNKNOWN',reason:string)=>({kind,status,reason,guard,semanticGold:false,requiresReview:status!=='PASS',autoApply:false});
 if(original===proposed)return result('EXACT_MATCH','PASS','Nguyên văn giống nhau; chưa xác nhận dữ kiện ngoài tài liệu.');
 if(guard.verification==='FAIL')return result('UNKNOWN','FAIL','Hard gate dữ kiện/phủ định/tham chiếu thất bại; chưa ép thành nhãn mâu thuẫn ngữ nghĩa.');
 if(a.complete&&b.complete&&a.facts.length&&b.facts.length){const before=a.facts.map(factIdentity),after=b.facts.map(factIdentity),lost=before.some(f=>!after.includes(f)),added=after.some(f=>!before.includes(f));if(!lost&&!added)return result('SEMANTIC_EQUIVALENT','PASS','Các fact trong ngữ pháp hữu hạn tương đương; không xác nhận văn phong/ý định.');if(lost&&!added)return result('INFORMATION_LOSS','FAIL','Thiếu fact phân tích được.');if(!lost&&added)return result('UNSUPPORTED_ADDITION','UNKNOWN','Có fact bổ sung; cần đối chiếu ý định và nguồn.');}
 if(runtime){const observation=await runtime.infer({base:original,source:original,target:proposed},{signal,contextComplete:true});return{...result('UNKNOWN','UNKNOWN','Ngôn ngữ vượt hợp đồng parser; NLI hai chiều chỉ là giả thuyết.'),hypothesis:observation.observations.find(o=>o.source==='nli-normalized')?.relation??'UNKNOWN',observation};}
 return result('UNKNOWN','UNKNOWN','Không có chứng minh bảo toàn ngữ nghĩa; không dùng literal-contract risk để thay thế.');
}
