import type { AssistantTask,AssistantFinding } from '@converge/shared';
import { isDocumentOverview } from '@converge/shared';
import { citation,terms,type ContextIndex,selectContext } from './context.js';
import {foldQuery} from './query-language.js';

export function missingBudgetEvidence(request:string,index:ContextIndex){
 const query=foldQuery(request).replace(/[?.!]+$/u,'').trim();
 if(index.limited||!index.regions.length||!/^(?:tai lieu|bao cao|van ban) (?:nay )?(?:co (?:neu|de cap(?: den)?|noi (?:den|ve)|ghi|cho biet) (?:ve )?)?(?:ngan sach|kinh phi)(?: cua du an)? (?:khong|khong vay|la bao nhieu|bao nhieu)$/u.test(query))return null;
 const financial=/\b(?:ngan sach|kinh phi|chi phi|tong muc|von|dau tu|du toan|tai chinh|tien|vnd|dong|usd|trieu|ty|budget|funding|cost|expense|finance|gia tri|thanh tien)\b|[$₫€]/u;
 if(index.regions.some(region=>financial.test(foldQuery(region.text+' '+region.headingPath.join(' ')))))return null;
 return 'Mình không tìm thấy thông tin về ngân sách trong phần văn bản đã đọc.';
}

function describeDocument(regions:ContextIndex['regions']){
 const ordered=regions.slice().sort((a,b)=>a.from-b.from);
 const prose=ordered.filter(r=>!r.structure||r.structure.kind==='list-item');
 const instruction=prose.find(r=>/fill in the missing letter|điền (?:chữ|ký tự|chữ cái) còn thiếu/iu.test(r.text));
 const word=ordered.find(r=>r.structure?.kind==='table-cell'&&!r.structure.header&&/\p{L}_+\p{L}/u.test(r.text));
 const meaning=word&&ordered.find(r=>r.structure?.container===word.structure?.container&&r.structure?.row===word.structure?.row&&r.structure?.labels.some(label=>/^nghĩa$/iu.test(label.trim())));
 if(instruction){
  const examples=word&&meaning?[word,meaning]:[];
  const example=word&&meaning?` Ví dụ, bảng có từ “${word.text}” với nghĩa “${meaning.text}”.`:'';
  return {answer:`Tài liệu có bài tập điền chữ cái còn thiếu để hoàn thành từ. Hướng dẫn ghi “${instruction.text}”${example}`,citations:[instruction,...examples].map(r=>citation(r))};
 }
 const titles=prose.filter(r=>r.kind==='heading').slice(0,3);
 const excerpts=prose.filter(r=>r.kind!=='heading'&&r.text.trim().length>3).slice(0,2);
 const evidence=[...titles,...excerpts];
 if(!evidence.length)evidence.push(...ordered.slice(0,4));
 const lines=evidence.map(r=>'• '+r.text.slice(0,240)+(r.text.length>240?'…':''));
 return {answer:lines.length?'Nội dung nổi bật trong tài liệu theo các đoạn đã đọc:\n'+lines.join('\n'):'Tài liệu chưa có nội dung để tóm tắt.',citations:evidence.map(r=>citation(r))};
}
/** Deterministic fallback returns literal evidence, never a model-like synthesis. */
export function extractiveRead(tasks:AssistantTask[],request:string,index:ContextIndex,context:ReturnType<typeof selectContext>,findings:AssistantFinding[],analysis:boolean){
 if(tasks.some(t=>t==='SUMMARIZATION'||t==='QUESTION_ANSWERING')&&isDocumentOverview(request))return describeDocument(context.regions);
 if(analysis){const ids=new Set(findings.flatMap(f=>f.regionIds));return{answer:findings.length?`Bộ kiểm tra cục bộ tìm thấy ${findings.length} dấu hiệu cần xem xét. Các cảnh báo không tự xác định quy định hay kết luận đúng.`:'Chưa tìm thấy dấu hiệu trong phạm vi bộ quy tắc đã triển khai. Điều này không xác nhận tài liệu hoàn toàn đúng.',citations:index.regions.filter(r=>ids.has(r.regionId)).slice(0,12).map(r=>citation(r))};}
 if(tasks.includes('SUMMARIZATION')||tasks.includes('KEY_POINTS')){const prose=context.regions.filter(r=>r.kind!=='heading');const picked=(prose.length?prose:context.regions).slice().sort((a,b)=>a.from-b.from).slice(0,6);return{citations:picked.map(r=>citation(r)),answer:picked.length?(tasks.includes('KEY_POINTS')?'Ý chính trích xuất — giữ nguyên câu chữ từ các vùng liên quan:\n':'Tóm lược trích xuất — giữ nguyên câu chữ từ các đoạn đã đọc:\n')+picked.map(r=>`• ${r.text}`).join('\n'):'Chưa có nội dung để trích xuất.'};}
 const identifiers=request.match(/\b[A-Z][A-Z0-9]{1,}(?:[-_][A-Z0-9]+)+\b/gu)??[],words=context.queryTerms.filter(word=>!word.startsWith('quantity:')),relevant=context.regions.filter(r=>{const tokens=new Set(terms(r.text+' '+r.headingPath.join(' '))),hits=words.filter(word=>tokens.has(word)).length;return context.scores[r.regionId]>0&&context.scores[r.regionId]>=context.topScore*.6&&hits>=Math.min(2,words.length)&&hits/Math.max(1,words.length)>=.35&&identifiers.every(id=>r.text.includes(id));}).slice(0,3);
 return{citations:relevant.map(r=>citation(r)),answer:relevant.length?'Các đoạn trích liên quan dưới đây là nguyên văn tài liệu; chưa có LLM để tổng hợp suy luận:\n'+relevant.map(r=>`• ${r.text}`).join('\n'):'Không tìm thấy câu trả lời có căn cứ trong các vùng tài liệu đã truy hồi. Hãy thử hỏi bằng từ khóa hoặc tên mục có trong tài liệu.'};
}
