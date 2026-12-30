import type {ProviderInput} from './provider.js';
import {requestedWritingPlan,inspectRequestedWriting,sourceFreeDraftRequest} from './writing-contract.js';
import {verifyAssistantProposal} from './verification.js';
import {unsupportedFreeDraftAssurances} from './unsupported-edit-claims.js';
import {draftProseIssues} from './draft-prose-quality.js';
import {vagueNoteDraftIssues,separatesNoteSourceAndCommentary} from './note-editorial.js';

const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const repetitionStopWords=new Set(['nguoi','viet','co','the','nen','can','de','va','khi','moi','viec','nay','la','mot','cua','cho','duoc','khong','theo','nhung']);
export const neuralWritingNote='Bản nháp do model tự viết; kiểm tra tự động chỉ bao phủ một số ràng buộc, chưa xác nhận toàn bộ ngữ nghĩa.';
export type WritingStage={name:'plan'|'write'|'revise';system:string;payload:unknown;schema:Record<string,unknown>|null;maxTokens:number;allowPartialProse?:boolean;onText?:(text:string)=>void;seed?:number;temperature?:number;repeatPenalty?:number};
export type WritingReply={value:unknown;inputTokens:number|null;outputTokens:number|null};
export type WritingTransport=(stage:WritingStage,signal:AbortSignal)=>Promise<WritingReply>;
export type WritingTrace={stage:WritingStage;reply:WritingReply;issues?:string[]};
const ideaStopWords=new Set('người viết ghi chú nghiên cứu công cụ mỗi các một những này đó việc trong theo khi để và là có thể nên cần được với cho từ của hoặc cũng vẫn đã sẽ như bằng thì'.split(' '));
/** Review signal for AI-generated prose only; similarity is not proof that
 * two author statements have the same entity, time or meaning. */
export function repeatedWritingIdeas(input:ProviderInput,text:string){
 if(input.selectedText||input.history.length||input.regions.length||!/ghi chú/iu.test(input.request))return [];
 const sentences=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(s=>s.segment.trim()).filter(Boolean);
 const sets=sentences.map(s=>new Set((s.toLocaleLowerCase('vi').match(/[\p{L}\p{M}]+/gu)??[]).filter(w=>!ideaStopWords.has(w))));
 const evidenceUse=(s:string)=>/(?:sử dụng|dùng|đưa vào|làm).{0,40}(?:luận cứ|lập luận)|(?:khi|trước khi).{0,35}(?:sử dụng|dùng|đưa vào).{0,35}(?:nhận định|khẳng định)/iu.test(s)&&/đọc lại|đối chiếu|kiểm tra|xác minh/iu.test(s)&&/đoạn gốc|văn bản gốc|nguồn|căn cứ|bằng chứng/iu.test(s)
  ||/(?:đọc|xem|mở|quay) lại (?:đoạn gốc|nguồn).{0,65}(?:hỗ trợ|chứng minh).{0,20}(?:nhận định|luận điểm)/iu.test(s);
 const essayRequest=/tiểu luận/iu.test(input.request);
 const comparesClaim=(s:string)=>/(?:đối chiếu|so sánh) .{0,35}(?:tác giả|đoạn gốc|nguồn).{0,25}với .{0,15}(?:nhận định|luận điểm)|(?:đối chiếu|so sánh) .{0,25}(?:nhận định|luận điểm).{0,25}với .{0,20}(?:đoạn gốc|nguồn|lời tác giả)/iu.test(s);
 const recordsAuthorIdea=(s:string)=>/^(?:(?:ngay )?(?:khi|lúc) đọc[^,]{0,25},\s*)?(?:(?:hãy|có thể|bạn có thể)\s+)?ghi (?:ngay |lại |rõ |riêng )?(?:ý(?: chính)?|lời) (?:của )?tác giả/iu.test(s);
 const recordsScope=(s:string)=>/(?:ghi|nêu|đánh dấu).{0,40}(?:giới hạn|điều kiện|phạm vi áp dụng)/iu.test(s);
 const separatesComment=(s:string)=>/(?:tách|ghi|đặt|viết) riêng (?:phần )?(?:nhận xét|ý kiến|suy nghĩ)/iu.test(s);
 const revisesComment=(s:string)=>/đọc lại|xem lại|đối chiếu lại/iu.test(s)&&/(?:bổ sung|cập nhật|điều chỉnh) (?:phần )?(?:nhận xét|ý kiến|suy nghĩ)/iu.test(s);
 const distinctNoteActions=(first:string,second:string)=>(
  recordsAuthorIdea(first)&&!recordsScope(first)&&recordsScope(second)||
  separatesComment(first)&&!revisesComment(first)&&revisesComment(second)
 );
 const limitsClaim=sentences.map(s=>essayRequest&&/(?:nếu|khi) (?:(?:một )?đoạn|nguồn|căn cứ|bằng chứng).{0,55}(?:chỉ.{0,30}một (?:phần|khía cạnh)|thiếu|chưa đủ|không đủ).{0,75}(?:thu hẹp|giới hạn|(?:điều chỉnh|rút gọn) nhận định|để mở)/iu.test(s));
 const tentativeRecord=(s:string)=>!evidenceUse(s)&&/câu hỏi|giả thuyết|điều chưa chắc/iu.test(s)&&/ghi lại|ghi nhận|ghi câu hỏi|đánh dấu|lưu|đặt (?:câu hỏi|giả thuyết)/iu.test(s)&&/chưa|kiểm tra|xác nhận|đối chiếu|xem lại/iu.test(s);
 const defersEvidenceUse=(s:string)=>essayRequest&&/(?:thiếu|chưa đủ|không (?:có |cung cấp )?đủ).{0,30}(?:căn cứ|bằng chứng|cơ sở)/iu.test(s)&&/(?:không|chưa|đừng|khoan|hoãn) (?:đưa|dùng|sử dụng).{0,35}(?:bài|lập luận|luận cứ)/iu.test(s);
 const recordsForLater=sentences.map(s=>tentativeRecord(s)&&/(?:đối chiếu|kiểm tra)(?: lại)? (?:sau|khi)/iu.test(s));
 const noteSelection=(s:string)=>/(?:chọn|lọc) (?:các |những )?ghi chú/iu.test(s);
 const recordingMethod=(s:string)=>!noteSelection(s)&&/(?:chọn|đổi|thử) (?:một )?(?:cách|phương pháp) ghi(?: chép| chú)?\b/iu.test(s);
 const pairs:{first:string;second:string;firstText:string;secondText:string}[]=[];
 for(let i=0;i<sentences.length;i++)for(let j=i+1;j<sentences.length;j++){
  const sameDeferredAction=recordsForLater[i]&&recordsForLater[j]&&/câu hỏi|giả thuyết/iu.test(sentences[i]!)&&/câu hỏi|giả thuyết/iu.test(sentences[j]!);
  if(essayRequest&&(distinctNoteActions(sentences[i]!,sentences[j]!)||distinctNoteActions(sentences[j]!,sentences[i]!)))continue;
  if(!sameDeferredAction&&/không|chưa|chẳng/iu.test(sentences[i]!)!==/không|chưa|chẳng/iu.test(sentences[j]!))continue;
  if(tentativeRecord(sentences[i]!)&&evidenceUse(sentences[j]!)||tentativeRecord(sentences[j]!)&&evidenceUse(sentences[i]!))continue;
  if(tentativeRecord(sentences[i]!)&&defersEvidenceUse(sentences[j]!)||tentativeRecord(sentences[j]!)&&defersEvidenceUse(sentences[i]!))continue;
  if(essayRequest&&(recordingMethod(sentences[i]!)&&noteSelection(sentences[j]!)||recordingMethod(sentences[j]!)&&noteSelection(sentences[i]!)))continue;
  if(essayRequest&&(recordsAuthorIdea(sentences[i]!)&&comparesClaim(sentences[j]!)||recordsAuthorIdea(sentences[j]!)&&comparesClaim(sentences[i]!)))continue;
  // Checking an existing claim and narrowing it after finding partial support are distinct actions.
  const other=limitsClaim[i]?sentences[j]!:sentences[i]!;
  if(limitsClaim[i]!==limitsClaim[j]&&(evidenceUse(other)||comparesClaim(other)))continue;
  const overlap=[...sets[i]!].filter(w=>sets[j]!.has(w)).length,dice=2*overlap/(sets[i]!.size+sets[j]!.size||1);
  const topicGrouping=(s:string)=>/theo chủ đề/iu.test(s)&&/phân loại|chia|sắp xếp|nhóm/iu.test(s),sameAction=topicGrouping(sentences[i]!)&&topicGrouping(sentences[j]!);
  const relevanceCriterion=(s:string)=>/ghi chú|nội dung|đoạn/iu.test(s)&&/câu hỏi|chủ đề|mục tiêu/iu.test(s)&&/dựa trên|liên quan|phù hợp|gắn liền|phản ánh.{0,15}mối liên hệ/iu.test(s)&&!/đối chiếu|kiểm tra|xem xét|so sánh/iu.test(s);
  if(sameDeferredAction||sameAction||relevanceCriterion(sentences[i]!)&&relevanceCriterion(sentences[j]!)||overlap>=4&&dice>=.30)pairs.push({first:'Q'+(i+1),second:'Q'+(j+1),firstText:sentences[i]!,secondText:sentences[j]!});
 }
 return pairs.slice(0,3);
}
/** Preserve the source's explicit lack of human evaluation as evidence. It is
 * not equivalent to lack of all feedback or evaluation by users only. */
export function protectedSourceReviewQuotes(input:ProviderInput){return input.selectedText?[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(input.selectedText)].map(s=>s.segment.trim()).filter(s=>/(?:chưa|không) có/iu.test(s)&&/đánh giá|thẩm định/iu.test(s)&&/người thật|con người/iu.test(s)):[];}
/** A conservative lexical repair signal, not semantic duplicate detection. */
export function repeatedWritingPhrases(input:ProviderInput,text:string){
 if(input.selectedText)return [];
 const seen=new Set<string>(),repeated=new Set<string>(),request=fold(input.request);
 const requestWords=new Set(request.match(/[\p{L}\p{N}]+/gu)??[]);
 for(const {segment} of new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)){
  const words=fold(segment).match(/[\p{L}\p{N}]+/gu)??[],phrases=new Set<string>();
  for(let i=0;i+5<=words.length;i++){const group=words.slice(i,i+5),phrase=group.join(' ');if(group.filter(w=>!repetitionStopWords.has(w)&&!requestWords.has(w)).length>=2&&!request.includes(phrase))phrases.add(phrase);}
  for(const phrase of phrases){if(seen.has(phrase))repeated.add(phrase);seen.add(phrase);}
 }
 return [...repeated].slice(0,6);
}
export function neuralWritingScope(input:ProviderInput){
 const plan=requestedWritingPlan(input);
 if(!plan?.wordRange||plan.paragraphs>3||plan.wordRange.max>320||input.writingRepair||input.verificationFeedback||input.history.length||input.mergeGroup||input.researchExample||input.userDeclaredConstraints)return null;
 const source=Boolean(input.selectedText)&&input.selectedText!.length<=2400&&input.tasks.length===1&&['REWRITE','EXPAND'].includes(input.tasks[0]!);
 if(!source&&!sourceFreeDraftRequest(input))return null;
 // Actual development outputs still invented transfer schedules and ACK
 // semantics. Keep source-free offline-system prose on its existing declared
 // composition path until those semantics can be verified beyond word rules.
 if(!source&&/\b(?:ngoai tuyen|offline)\b/u.test(fold(input.request)))return null;
 if(/\b(?:dua tren phan truoc|lan truoc|lich su|o tren|nhu da noi|tieng anh|tieng phap|tieng trung|tieng nga|tieng nhat|tieng han|english|song ngu)\b/u.test(fold(input.request)))return null;
 return{plan,kind:source?'source' as const:'new-draft' as const,evidence:source?[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(input.selectedText!)].map((p,i)=>({id:'S'+(i+1),text:p.segment.trim()})).filter(p=>p.text):[]};
}
export function neuralWritingIssues(input:ProviderInput,text:string,fragment=false){
 const output={answer:text,proposedText:input.selectedText?text:null,citations:[],warnings:[],assumptions:[],needsVerification:true};
 const issues=[...fragment?[]:inspectRequestedWriting(input,output).issues,...draftProseIssues(input,text),...vagueNoteDraftIssues(input,text),...unsupportedFreeDraftAssurances(input,text).map(f=>f.reason)];
 const proof=verifyAssistantProposal(input.selectedText??'',text,input.request,input.selectedText&&!fragment?'replace':'insert');if(proof.verification==='FAIL')issues.push(...proof.warnings);
 if(!fragment&&input.selectedText?.includes('người thật')&&!/người thật|con người/iu.test(text)&&/người dùng/iu.test(text))issues.push('SOURCE_REVIEWER_SCOPE: Nguồn nói đánh giá của người thật, không chỉ người dùng. Giữ đúng nhóm đối tượng này, không tự thu hẹp thành phản hồi người dùng.');
 const sentences=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(p=>p.segment.trim()).filter(Boolean);if(new Set(sentences).size!==sentences.length)issues.push('REPETITION: Có câu lặp nguyên văn; mỗi câu cần đóng góp ý riêng.');
 const request=fold(input.request);
 if(!fragment&&!input.selectedText&&/ghi chu/u.test(request)&&/chuan bi.{0,25}tieu luan/u.test(request)&&!/tieu luan|luan diem|lap luan|bai viet/u.test(fold(text)))issues.push('REQUIRED_TOPICS: Cần phát triển cách dùng ghi chú để chuẩn bị viết tiểu luận, không chỉ hướng dẫn lưu ghi chú.');
 if(!fragment&&!input.selectedText&&/tach|phan biet/u.test(request)&&/nhan xet|y kien|suy nghi/u.test(request)&&/tai lieu|nguon/u.test(request)&&!separatesNoteSourceAndCommentary(text))issues.push('REQUIRED_TOPICS: Cần thể hiện rõ ý từ tài liệu/nguồn được phân biệt với nhận xét của người viết, không chỉ nói tách từng ý rồi ghi thêm nhận xét.');
 if(!input.selectedText&&/ghi chu/u.test(request)&&sentences.some(s=>/chua co (?:nghien cuu|thu nghiem).{0,60}nao/u.test(fold(s))&&!/^neu\b/u.test(fold(s))))issues.push('UNSUPPORTED_NOTE_RESEARCH: Không có dữ liệu tổng quan để kết luận chưa có nghiên cứu nào. Viết gợi ý thao tác, không tự báo cáo tình trạng nghiên cứu.');
 if(!fragment&&input.selectedText?.includes('đánh giá')&&input.selectedText.includes('người thật')&&sentences.some(s=>/người thật|con người/iu.test(s)&&/phản hồi/iu.test(s)&&!/đánh giá|thẩm định/iu.test(s)))issues.push('SOURCE_EVALUATION_SCOPE: Chưa có đánh giá chất lượng không chứng minh chưa có mọi phản hồi. Giữ loại đánh giá và nhóm người thật như nguồn, không mở rộng phát biểu phủ định sang mọi phản hồi.');
 if(!fragment&&!input.selectedText&&/chuc nang/u.test(fold(input.request))&&/ngu nghia/u.test(fold(input.request))&&(!/chuc nang/u.test(fold(text))||!/ngu nghia/u.test(fold(text))))issues.push('REQUIRED_TOPICS: Yêu cầu gồm cả kiểm thử chức năng và đánh giá ngữ nghĩa. Phát triển cả hai nội dung, giữ rõ hai tiêu chí; không thay bài bằng hướng dẫn kiểm thử chung.');
 if(!fragment&&!input.selectedText&&/phan biet/u.test(request)&&/kha nang|chuc nang/u.test(request)&&/thoi quen/u.test(request)&&(!/kha nang|chuc nang|tinh nang/u.test(fold(text))||!/thoi quen|cach (?:nguoi viet )?ghi|cach to chuc|cach lam/u.test(fold(text))))issues.push('REQUIRED_TOPICS: Giữ cả hai vế: chức năng/khả năng của công cụ và thói quen/cách tổ chức ghi chú của người viết. Không chỉ giữ một vế sau biên tập.');
 if(!fragment&&!input.selectedText&&/chuc nang/u.test(fold(input.request))&&/ngu nghia/u.test(fold(input.request))&&!text.split(/\n+/u).some(p=>/ngu nghia/u.test(fold(p))&&/y nghia|y dinh|dung y|bao toan|mau thuan|nhat quan|dien giai|noi dung.{0,60}yeu cau|yeu cau.{0,60}noi dung/u.test(fold(p))))issues.push('REQUIRED_TOPICS: Phần đánh giá ngữ nghĩa cần bàn về ý nghĩa, ý định, tính nhất quán hoặc bảo toàn nội dung theo yêu cầu. Chỉ chèn tên tiêu chí ở cuối bài không phát triển ý được hỏi.');
 if(!fragment&&repeatedWritingPhrases(input,text).length)issues.push('REPEATED_PHRASE: Các câu dùng lại cụm dài ngoài yêu cầu: '+repeatedWritingPhrases(input,text).join('; ')+'. Kiểm tra ý trùng; giữ vai trò riêng của mỗi câu, không chỉ đổi từ đồng nghĩa.');
 if(!fragment&&repeatedWritingIdeas(input,text).length)issues.push('REPEATED_IDEA: Có các câu chia sẻ nhiều ý chính; xem xét gộp ý trùng, không chỉ đổi từ đồng nghĩa.');
 if(!input.selectedText&&/ngoai tuyen|offline/u.test(fold(input.request))&&sentences.some(sentence=>{const s=fold(sentence);return /khong co (?:co che|kenh truyen)|khong (?:qua|co kenh truyen nao)|mo lai tai lieu|ket thuc phien/u.test(s)&&!/^neu\b|chua (?:biet|du)|khong (?:du|the ket luan)/u.test(s);}))issues.push('UNSPECIFIED_IMPLEMENTATION: Unknown does not mean absent. Do not invent a missing mechanism, a reopen requirement or a session-end trigger. Explain the distinction using the supplied conditional premises.');
 if(!input.selectedText&&/ngoai tuyen|offline/u.test(fold(input.request))&&sentences.some(sentence=>/kenh truyen.{0,25}la ban sao|thiet bi chinh|nguon du lieu trung tam|ban sao moi duoc tao|xac minh.{0,25}thong diep|thieu xac thuc|chi xuat hien khi.{0,25}ket noi lai|gui lai toan bo thay doi/u.test(fold(sentence))))issues.push('UNSUPPORTED_ARCHITECTURE: No primary device, central server, copy-creation rule or message-verification protocol was specified. Keep editing, triggering, communication and receipt distinct without inventing implementation details.');
 if(!input.selectedText&&/ghi chu nghien cuu/u.test(fold(input.request))&&sentences.some(sentence=>/tranh (?:mat(?: mat)?|sai lech) thong tin|duy tri tinh chinh xac/u.test(fold(sentence))))issues.push('UNSUPPORTED_NOTE_OUTCOME: Organization and updating are proposed practices; do not infer prevention of data loss or guaranteed accuracy from them. Retain the practical advice and its purpose.');
 if(!input.selectedText&&/ghi chu nghien cuu/u.test(fold(input.request))&&sentences.some(sentence=>/giup.{0,60}(?:tim|tra cuu|nhan dien).{0,20}nhanh/u.test(fold(sentence))&&!/\bneu\b/u.test(fold(sentence))))issues.push('UNSUPPORTED_NOTE_SPEED: No retrieval speed was measured. Present classification as a proposed practice and its purpose; “when needed” is not a condition establishing speed.');
 if(!input.selectedText&&/ngoai tuyen|offline/u.test(fold(input.request))&&sentences.some(sentence=>/truyen.{0,100}bat dau khi.{0,50}nhan|kenh truyen.{0,25}(?:dien ra|nam) trong thiet bi|xac thuc tu nguon goc|khong (?:tu dong )?lan (?:ra|toa den)/u.test(fold(sentence))))issues.push('TRANSFER_STAGE_SCOPE: Do not equate starting transmission with receiving it, call local editing a communication channel, invent authentication, or assert changes cannot propagate. Explain local editing separately from sending and receipt, conditional on the available channel.');
 if(!input.selectedText&&sentences.some(sentence=>{const s=fold(sentence);return /(?:ket qua|ket luan).{0,80}(?:van|deu) chua (?:duoc )?(?:xac minh|kiem chung)/u.test(s)&&!/^neu\b/u.test(s);}))issues.push('UNSUPPORTED_REVIEW_STATUS: No actual review status was supplied. Recommend how to report unverified findings if any; do not assert that unspecified real results are unverified.');
 const provided=input.request+' '+(input.selectedText??'');
 if([...(text.match(/(?<![\p{L}\p{M}])[đĐD]\s+[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ][\p{L}\p{M}]*/gu)??[])].some(fragment=>!provided.includes(fragment)))issues.push('WRITING_SURFACE: Có chữ tiếng Việt bị tách bất thường; viết lại câu tự nhiên, không tự nối chữ bằng phép thay thế.');
 if([...(text.match(/[\p{Script=Han}\p{Script=Cyrillic}\p{Script=Arabic}]+/gu)??[])].some(token=>!provided.includes(token)))issues.push('WRITING_LANGUAGE: New non-Vietnamese script appeared; write fluent Vietnamese without new foreign terms.');
 if([...(text.match(/[\p{L}\p{M}]+/gu)??[])].some(token=>/\p{M}/u.test(token.normalize('NFD'))&&(fold(token).match(/[aeiouy]+/gu)?.length??0)>1&&!provided.includes(token)))issues.push('WRITING_SURFACE: Repair joined syllables or malformed accented words; do not change source names or facts.');
 if(text.split(/\n+/u).some(p=>p.trim()&&!/[.!?。！？]$/u.test(p.trim())))issues.push('WRITING_COMPLETE: End each paragraph with a complete sentence.');
 return [...new Set(issues)];
}
