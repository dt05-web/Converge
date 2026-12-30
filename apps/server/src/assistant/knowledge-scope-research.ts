import type {KnowledgeLabel} from './knowledge-evidence-research.js';
export type ScopeEvidence={id:string;kind:'GENERAL_REFERENCE'|'EMPIRICAL_RECORD'|'UNKNOWN';quote:string};
// Narrow local-measurement gate: a definition is not a measurement record.
// No inference that an unsupported measurement is false; never promotes support.
const local=/(?:\bconverge\b|(?:^|[\s,])(?:của (?:dự án|ứng dụng|nhóm|lớp|tôi|đơn vị|phòng thí nghiệm|máy thử)|ở máy thử|trên máy (?:tôi|thử nghiệm|của nhóm)|trong (?:lần thử|ca kiểm thử|đợt thử|thí nghiệm) (?:này|của|số)|hôm (?:nay|qua)|sáng nay)(?=$|[\s,.!?]))/iu;
const measurement=/(?:^|[^\p{L}\p{N}])\d+(?:[.,]\d+)?\s*(?:ms|s|giây|phút|giờ|%|kb|mb|gb|byte|bytes|commit|hàng|dòng|lượt|lần|kết nối|yêu cầu|bản ghi|phần tử|header|trang|mẫu|người|chương trình|báo cáo|giao dịch)(?=$|[^\p{L}\p{N}])/iu;
const mixed=/(?:[;:\r\n]|(?:^|\s)(?:và|hoặc|nhưng|nếu|chỉ khi|theo quy định|theo chuẩn|bắt buộc|phải|luôn|mọi|không bao giờ)(?=$|\s))/iu;
export function scopeKnowledgeVerdict(claim:string,sources:readonly ScopeEvidence[],hypothesis:KnowledgeLabel|null){
 const result=(label:KnowledgeLabel|null,reason:string)=>({label,reason,semanticProof:false as const,autoApply:false as const});
 if(!sources.length)return result('INSUFFICIENT','NO_SOURCE');
 if(sources.every(s=>s.kind==='GENERAL_REFERENCE')&&local.test(claim)&&measurement.test(claim)&&!mixed.test(claim))
  return result('INSUFFICIENT','LOCAL_MEASUREMENT_WITHOUT_EMPIRICAL_RECORD');
 return result(hypothesis,'UNCHANGED_HYPOTHESIS');
}
