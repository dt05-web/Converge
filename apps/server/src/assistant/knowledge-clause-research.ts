import {segmentKnowledgeText,type Region} from './knowledge-multisource-research.js';
// Extract candidate clauses, not proof of independent propositions.
// Only split explicit semicolon delimiters with recognized topic/subject
// and predicate in every segment, with no shared scope or reference risk.
const risky=/(?:^|[\s,;])(?:nếu|khi|trừ khi|chỉ khi|miễn là|với điều kiện|hoặc|do đó|vì vậy|bởi vậy|đồng thời|tuy nhiên|ngoại trừ|nó|họ|điều này|điều đó|việc này|việc đó|như trên|cái đó)(?=$|[\s,.!?;])/iu;
const prefix=/^(?:Theo |Trong |Đối với |Tại |Vào |Năm |Ở |Sau |Trước |Tính đến )/u;
const subject=/^(?:Python(?: \d+(?:\.\d+)?)?|Yjs|(?:API )?WebSocket(?: truyền thống)?|Purdue OWL|NIST|HHS|Báo cáo|Số liệu|Nhật ký|Hệ thống|Dữ liệu|(?:Nhóm|Trạm|Máy chủ|Kho|Mẫu|Đội|Ban|Phòng) [\p{Lu}][\p{L}\p{N}-]*)\s+/iu;
const pred=/^(?:không |chưa |đã |vẫn )?(?:có|nặng|chứa|tính|ghi|lưu|gửi|chuyển|yêu cầu|hỗ trợ|cho phép|coi|xác nhận|phải|được|cần|đạt|chạy|sử dụng|cung cấp|là)(?=$|\s)/iu;
export function proposeKnowledgeClauses(region:Region){
 const whole=(reason:string)=>({status:'REVIEW_REGION' as const,reason,parts:[region],atomicityProved:false as const});
 if(!region.text.includes(';'))return whole('NO_EXPLICIT_BOUNDARY');
 if(risky.test(region.text)||/["“”'‘’()[\]{}:\x60]/u.test(region.text)||prefix.test(region.text))return whole('POSSIBLE_SHARED_SCOPE');
 const raw=region.text.split(';');if(raw.length>8)return whole('TOO_MANY_PARTS');
 const parts:Region[]=[];let cursor=0;
 for(const [i,chunk] of raw.entries()){
  const text=chunk.trim(),start=region.start+cursor+chunk.indexOf(text);
  cursor+=chunk.length+1;
  const s=subject.exec(text);
  if(!s||!pred.test(text.slice(s[0].length))||text.split(/\s+/u).length<3||prefix.test(text))return whole('UNVERIFIED_SUBJECT_PREDICATE');
  parts.push({id:region.id+'.'+(i+1),start,end:start+text.length,text,needsDecomposition:true});
 }
 return{status:'CANDIDATE_CLAUSES' as const,reason:'EXPLICIT_SEMICOLON_AND_LOCAL_SUBJECT_PREDICATE',parts,atomicityProved:false as const};
}
export function proposeDocumentClauses(text:string){return segmentKnowledgeText(text).map(proposeKnowledgeClauses);}
