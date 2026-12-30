import {boundedMeaningKey,inspectEvidenceClaim} from './language-evidence.js';
import {explicitLanguageDomain,type LanguageHint} from './language-understanding.js';
import {inspectDirectList,type DirectListContract} from './direct-writing-check.js';
// Narrow, auditable checks. A clean result is NOT proof of semantic accuracy.
export type QualityIssue='REPEATED_ITEM'|'UNQUALIFIED_TECHNICAL_GUARANTEE'|'DOMAIN_DRIFT'|'UNREQUESTED_REGULATORY_CLAIM'|'MISSING_COMPARISON_OBJECT'|'REPEATED_PROPOSITION'|'CONTRADICTED_EVIDENCE';
const fold=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/gu,' ').trim();
const ascii=(s:string)=>fold(s).normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d');
export function inspectLanguageListQuality(answer:string,request:string,contract:DirectListContract):QualityIssue[]{
 if(inspectDirectList(answer,contract).issues.length||contract.count<2)return [];
 const q=ascii(request);
 // Avoid interpreting requests for headings, keywords, or exact quotations.
 if(/\b(?:tieu de|dan y|bo cuc|ten muc|tu khoa|trich|liet ke ten|lap lai|giong nhau)\b/u.test(q))return [];
 const items=answer.split(/\r?\n/u).flatMap(line=>{const m=/^\s{0,3}[-*+•]\s+(\S.*)$/u.exec(line);return m?[fold(m[1]!).replace(/[.!?]+$/u,'')]:[];});
 const issues:QualityIssue[]=[];
 // Exact content duplication after case, whitespace and terminal punctuation
 // normalization. Preserve Vietnamese accents, numbers and negation.
 if(new Set(items).size!==items.length)issues.push('REPEATED_ITEM');
 const keys=items.map(boundedMeaningKey).filter((k):k is string=>k!==null);
 if(new Set(keys).size!==keys.length&&!issues.includes('REPEATED_ITEM'))issues.push('REPEATED_PROPOSITION');
 if(items.some(item=>{
  const finding=inspectEvidenceClaim(item);
  if(finding.status!=='CONTRADICTED')return false;
  // Source scope must match the requested domain. Do not treat a
  // computing reference as evidence about financial accounting.
  if(finding.sourceId==='AZURE-CACHE-ASIDE')return /\bcache-aside\b/u.test(q);
  if(finding.sourceId==='MDN-HTTP-NO-CACHE'||finding.sourceId==='MDN-HTTP-NO-STORE')return /\bhttp\b/u.test(q)&&/\b(?:no-cache|no-store|cache-control)\b/u.test(q);
  return /\b(?:fifo|lifo)\b/u.test(q)&&/\b(?:cau truc du lieu|hang doi|ngan xep|phan tu)\b/u.test(q)&&!/\b(?:ke toan|hang ton kho|gia von)\b/u.test(q);
 }))issues.push('CONTRADICTED_EVIDENCE');
 if(/\b(?:sao luu du lieu|dong bo du lieu|bo nho dem)\b/u.test(q)&&!/\b(?:tuyet doi|dam bao|bao dam|chac chan|luon)\b/u.test(q)){
  if(items.some(item=>{
   const s=ascii(item);
   if(/\b(?:khong phai|khong the|khong nen|khong dam bao|khong bao dam|khong luon|chi khi|tuy thuoc|neu|voi dieu kien)\b/u.test(s))return false;
   return /\b(?:luon|chac chan|tuyet doi|100%)\s+(?:co the\s+)?(?:dam bao|bao dam|ngan chan|tranh|khong mat|khong bi mat|nhat quan|dong bo)\b/u.test(s)||/\b(?:dam bao|bao dam)\s+(?:rang\s+)?(?:du lieu\s+)?(?:khong bao gio bi mat|khong bao gio mat|an toan tuyet doi|nhat quan tuyet doi)\b/u.test(s);
  }))issues.push('UNQUALIFIED_TECHNICAL_GUARANTEE');
 }
 return issues;
}
export function inspectLanguageDomainQuality(answer:string,request:string,hint:LanguageHint|null):QualityIssue[]{
 const domain=explicitLanguageDomain(request,hint);
 if(!domain)return [];
 const q=ascii(request),s=ascii(answer),issues:QualityIssue[]=[];
 if(['fifo','lifo'].some(term=>new RegExp('\\b'+term+'\\b','u').test(q)&&!new RegExp('\\b'+term+'\\b','u').test(s)))issues.push('MISSING_COMPARISON_OBJECT');
 // Detect explicit vocabulary of the other domain, not every possible
 // irrelevant fact. These are relevance checks, not truth verification.
 if(domain==='DATA_STRUCTURE'&&answer.split(/\r?\n|[;.!?]+/u).some(claim=>inspectEvidenceClaim(claim).status==='CONTRADICTED'))issues.push('CONTRADICTED_EVIDENCE');
 if(domain==='DATA_STRUCTURE'&&/\b(?:hang ton kho|gia von|ke toan|nhap kho|xuat kho)\b/u.test(s))issues.push('DOMAIN_DRIFT');
 if(domain==='INVENTORY_ACCOUNTING'&&/\b(?:cau truc du lieu|ngan xep|hang doi|enqueue|dequeue|push|pop)\b/u.test(s))issues.push('DOMAIN_DRIFT');
 if(domain==='INVENTORY_ACCOUNTING'&&!/\b(?:thue|luat|phap ly|chuan muc|quy dinh|ifrs|gaap|vas|viet nam|quoc gia)\b/u.test(q)&&/\b(?:thue|phap ly|chuan muc|quy dinh|ifrs|gaap|vas|khong duoc phep|cam su dung)\b/u.test(s))issues.push('UNREQUESTED_REGULATORY_CLAIM');
 return issues;
}
export function languageQualityFeedback(issues:readonly QualityIssue[]):string{
 return issues.map(issue=>({
 REPEATED_PROPOSITION:'Hai mục biểu đạt cùng một mệnh đề dù dùng từ khác nhau. Hãy nêu hai ý độc lập, không thêm dữ kiện không có căn cứ.',
 CONTRADICTED_EVIDENCE:'Có mệnh đề mâu thuẫn với quy tắc kiến thức đã đối chiếu nguồn. Đối chiếu đúng quy tắc liên quan: thứ tự FIFO/LIFO, giới hạn nhất quán của Cache-Aside hoặc chỉ thị Cache-Control của phản hồi HTTP.',
 REPEATED_ITEM:'Các mục có nội dung trùng nguyên văn. Mỗi mục phải nêu một ý khác biệt thực sự.',
 UNQUALIFIED_TECHNICAL_GUARANTEE:'Tránh cam kết kỹ thuật tuyệt đối; nêu khả năng, giới hạn và điều kiện liên quan.',
 MISSING_COMPARISON_OBJECT:'Giữ đầy đủ các đối tượng FIFO/LIFO được nêu trong yêu cầu.',
 DOMAIN_DRIFT:'Chỉ trả lời trong lĩnh vực được nêu rõ trong yêu cầu; bỏ ví dụ và thuật ngữ thuộc lĩnh vực khác.',
 UNREQUESTED_REGULATORY_CLAIM:'Không mở rộng sang thuế, pháp luật hoặc chuẩn mực kế toán khi không được hỏi và không có nguồn kiểm chứng.'
 }[issue])).join(' ');
}
