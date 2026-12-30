import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest,requestedWritingPlan} from './writing-contract.js';
import {generateSourceRewrite} from './source-rewrite.js';
import {neuralWritingIssues,type WritingTransport,type WritingTrace} from './neural-writing.js';

export const guidedNoteNotice='Model đã biên tập từ khung lập luận có kiểm soát về công cụ và thói quen, không tự viết toàn bộ lập luận. Ví dụ tìm kiếm là giả định, không phải tính năng đã xác nhận của một sản phẩm.';

/** A deliberately bounded fallback, not a free-writing success. These are
 * controlled analytical premises, never user evidence or research labels. */
export function toolHabitGuide(input:ProviderInput){
 const p=requestedWritingPlan(input);
 if(!sourceFreeDraftRequest(input)||!p?.wordRange||p.paragraphs!==2||p.sentencesPerParagraph||p.wordRange.min<100||p.wordRange.max<140||p.wordRange.max>180||!/ghi chú nghiên cứu/iu.test(input.request)||!/phân tích|phân biệt|so sánh/iu.test(input.request)||!/công cụ|phần mềm|điện tử/iu.test(input.request)||!/thói quen|cách ghi|đặt tên/iu.test(input.request)||/không.*(?:ví dụ|giả định)|tốc độ|bảo mật|đồng bộ|ngoại tuyến|viết tay|giấy|trí nhớ|ưu điểm|nhược điểm|lợi ích|rủi ro|so sánh thêm|theo phong cách|chỉ tập trung|tiếng Anh|song ngữ/iu.test(input.request))return null;
 return [
  'Khi đánh giá việc tìm lại ghi chú, cần nêu dữ liệu dùng để thử và thao tác người viết đã thực hiện.',
  'Nếu công cụ hỗ trợ tìm theo từ khóa trong ghi chú đã lưu, người viết có thể thử một từ đã ghi để xem phạm vi kết quả.',
  'Việc đặt tên và chọn nội dung không chứng minh tính năng tìm kiếm đã được phần mềm cung cấp.',
  'Với nội dung lấy từ tài liệu, người viết có thể lưu tên nguồn và vị trí trích dẫn để đối chiếu.',
  'Khi xem lại ghi chú, có thể kiểm tra ý cần tìm nằm trong tiêu đề, nội dung hay nhận xét riêng của người viết.',
  'Nhận định về tốc độ hoặc độ chính xác cần bằng chứng kiểm tra riêng, không thể suy ra từ cách ghi chép.'
 ].join(' ');
}

export async function generateGuidedNoteDraft(input:ProviderInput,transport:WritingTransport,signal:AbortSignal,onTrace?:(trace:WritingTrace)=>void){
 const guide=toolHabitGuide(input);if(!guide)return null;
 const attempt=await generateSourceRewrite({...input,tasks:['REWRITE'],selectedText:guide},transport,signal,onTrace,{minimumRewrites:1});if(!attempt)return null;
 if(attempt.result){
  const issues=neuralWritingIssues(input,attempt.result.output.answer);if(issues.length)return{...attempt,result:null,issues};
  attempt.result={...attempt.result,generationMethod:'controlled-draft',output:{...attempt.result.output,proposedText:null,warnings:[guidedNoteNotice,...attempt.result.output.warnings.map(w=>w.replace('Bản nháp do model tự viết','Câu chữ được model biên tập').replaceAll('câu nguồn','câu trong khung lập luận'))],assumptions:['Tình huống tìm theo từ khóa là giả định phân tích.']},writingProcess:{method:'neural-guided-draft',calls:attempt.calls,templateUsed:true,...attempt.result.writingProcess?.retainedSourceIds?{retainedSourceIds:attempt.result.writingProcess.retainedSourceIds}:{}}};
 }
 return attempt;
}
