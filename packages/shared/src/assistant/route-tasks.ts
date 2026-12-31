
import { ASSISTANT_TASKS,type AssistantTask } from './types';
import {isStandaloneAssistantRequest} from './request-intent';
const foldQuery=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
export function isDocumentOverview(request:string):boolean {
 const text=foldQuery(request).replace(/[?.!]+$/u,'').trim().replace(/\s+/gu,' ');
 const subject='(?:tai lieu|van ban|bao cao|ban thao|file|bai|noi dung)(?: (?:nay|na|do|tren|dang mo|hien tai|cua toi))?';
 const question='(?:(?:viet|noi|de cap|trinh bay|ban) ve (?:cai |van de |chu de )?gi|co noi dung gi|(?:co )?chu de (?:la )?gi|la gi)';
 return new RegExp(`^(?:(?:hay |cho toi |ban )?cho biet )?(?:${subject} ${question}|(?:chu de|noi dung) (?:chinh )?(?:cua )?${subject} (?:la )?gi|(?:day|nay) la (?:tai lieu |bai )?gi)$`,'u').test(text);
}
export function routeTasks(request:string,explicit?:AssistantTask):AssistantTask[]{
 if((!explicit||explicit==='UNKNOWN'||explicit==='QUESTION_ANSWERING')&&isDocumentOverview(request))return ['SUMMARIZATION'];
 if(explicit&&explicit!=='UNKNOWN')return [explicit];
 if(isStandaloneAssistantRequest(request))return ['GENERAL_QUESTION'];
 const matches:AssistantTask[]=[];const add=(task:AssistantTask,pattern:RegExp)=>{if(pattern.test(request)||new RegExp(foldQuery(pattern.source),pattern.flags).test(foldQuery(request)))matches.push(task);};
 add('DRAFT',/tạo bản nháp|soạn bản nháp|draft/iu);add('TITLE_SUGGESTION',/gợi ý (?:tiêu đề|nhan đề)|đặt tiêu đề|suggest titles?/iu);add('OUTLINE',/tạo dàn ý|lập dàn ý|outline/iu);add('TABLE_GENERATION',/tạo (?:một )?bảng|lập bảng|generate (?:a )?table/iu);add('KEY_POINTS',/trích xuất ý chính|liệt kê ý chính|key points/iu);
 add('SUMMARIZATION',/tóm tắt|tổng hợp (?:nội dung|ý chính)|summary/iu);add('PROOFREAD',/chính tả|ngữ pháp|sửa lỗi|proofread|khoảng trắng thừa/iu);add('REWRITE',/đổi (?:thời gian|số liệu|số lượng|tên|ngày|giá trị)|tách đoạn|nối đoạn|gộp đoạn|chuyển.{0,40}(?:sang|thành)\s+(?:danh sách|đoạn)|đổi.{0,40}danh sách|viết lại|trau chuốt|hay hơn|chỉnh.{0,30}mạch lạc|văn phong|diễn đạt|học thuật|làm rõ|rewrite/iu);add('EXPAND',/mở rộng|chi tiết hơn|giải thích thêm|expand/iu);add('SHORTEN',/rút gọn|ngắn gọn|ngắn hơn|shorten/iu);add('TRANSLATE',/dịch(?!\s+chuyển)|translate|chuyển.{0,65}sang\s+(?:tiếng|ngôn ngữ)/iu);add('CONTINUE_WRITING',/viết tiếp|viết (?:phần|mục|chương)|soạn (?:đoạn|phần)|continue/iu);add('CONSISTENCY_CHECK',/nhất quán|mâu thuẫn|liên chương|liên vùng|so sánh chương/iu);add('DOCUMENT_ANALYSIS',/phân tích|kiểm tra|lỗi logic|thiếu dẫn chứng/iu);add('MERGE_ASSISTANCE',/hợp nhất|gộp nhánh|merge/iu);
 // Bounded paraphrases of explicit document operations; educational requests
 // have already returned above. No fuzzy match grants editing permission.
 add('REWRITE',/(?:sửa|làm|chỉnh).{0,60}(?:tự nhiên hơn|dễ hiểu hơn|rõ ràng hơn|mạch lạc hơn)/iu);
 add('SHORTEN',/rút ngắn|cô đọng.{0,35}(?:đoạn|phần|nội dung)|lược bớt.{0,35}(?:đoạn|phần|nội dung)/iu);
 add('EXPAND',/làm dài.{0,35}(?:đoạn|phần|nội dung)|bổ sung chi tiết.{0,35}(?:đoạn|phần|nội dung)/iu);
 add('SUMMARIZATION',/tóm lược|tóm gọn.{0,35}(?:chương|mục|tài liệu|báo cáo)/iu);
 add('KEY_POINTS',/(?:những|các) (?:điểm|ý) chính (?:của|trong).{0,50}(?:mục|chương|đoạn|tài liệu)|nêu (?:các )?ý chính/iu);
 add('CONSISTENCY_CHECK',/đối chiếu.{0,50}(?:số liệu|chương|mục)|so sánh.{0,35}giữa.{0,35}chương/iu);
 add('MERGE_ASSISTANCE',/ghép (?:hai |các )?nhánh|kết hợp (?:hai |các )?nhánh/iu);
 if(!matches.length)matches.push(/\?|gì|bao nhiêu|mấy|ở đâu|tại sao|như thế nào|cho biết/iu.test(request)||/gi|bao nhieu|may|o dau|tai sao|nhu the nao|cho biet/u.test(foldQuery(request))?'QUESTION_ANSWERING':'UNKNOWN');return[...new Set(matches)].filter(task=>(ASSISTANT_TASKS as readonly string[]).includes(task));
}
export const providerPreviewTasks=new Set<AssistantTask>(['DRAFT','TITLE_SUGGESTION','OUTLINE','TABLE_GENERATION']);
export const editTasks=new Set<AssistantTask>(['REWRITE','PROOFREAD','EXPAND','SHORTEN','TRANSLATE','CONTINUE_WRITING']);
export const isBroadReadTask=(tasks:AssistantTask[])=>tasks.length>0&&tasks.every(task=>['QUESTION_ANSWERING','SUMMARIZATION','KEY_POINTS','DOCUMENT_ANALYSIS','CONSISTENCY_CHECK','UNKNOWN'].includes(task));
