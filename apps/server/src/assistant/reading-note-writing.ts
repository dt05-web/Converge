import {z} from 'zod';
import type {ProviderInput} from './provider.js';
import type {WritingStage} from './neural-writing.js';
import {neuralWritingIssues} from './neural-writing.js';
import {sourceFreeDraftRequest,requestedWritingPlan} from './writing-contract.js';
import {separatesNoteSourceAndCommentary} from './note-editorial.js';

const sentence=z.string().trim().min(1).max(1000).regex(/^[^.!?\r\n]+[.]$/u);
const paragraph=z.string().trim().min(1).max(1800).regex(/^[^\r\n]+[.!?]$/u);
const paragraphSchema={type:'string',minLength:1,maxLength:1800};
const alternativesSchema={type:'object',additionalProperties:false,required:['alternatives'],properties:{alternatives:{type:'array',minItems:2,maxItems:3,items:{type:'string',minLength:15,maxLength:500,pattern:'^[^.!?\r\n]+[.]$'}}}};
const alternatives=z.object({alternatives:z.array(z.string()).min(1).max(4)});
const replacementSchema={type:'object',additionalProperties:false,required:['replacement'],properties:{replacement:{type:'string',minLength:15,maxLength:500}}};
const replacement=z.object({replacement:sentence}).strict();
const result=z.object({readingNotes:paragraph,essayPreparation:paragraph}).strict();
const segmenter=new Intl.Segmenter('vi',{granularity:'sentence'});

function proseSentences(text:string){
 // Mask punctuation without moving offsets so sentence edits can keep quoted
 // material together and still refer to the original draft.
 const masked=text.replace(/"[^"\r\n]+"|“[^”\r\n]+”|'[^'\r\n]+'|‘[^’\r\n]+’/gu,(quote,index:number)=>{
  const endsSentence=/[.!?]["”'’]$/u.test(quote)&&(!text.slice(index+quote.length).trim()||/^\s+\p{Lu}/u.test(text.slice(index+quote.length)));
  return endsSentence?quote.slice(0,-2).replace(/[.!?]/gu,' ')+quote.slice(-2):quote.replace(/[.!?]/gu,' ');
 }).replace(/([.!?][ \t]+)(để|nhằm)(?=\s)/gu,(_,boundary:string,word:string)=>boundary+word[0]!.toUpperCase()+word.slice(1));
 return [...segmenter.segment(masked)].map(({segment,index})=>({segment:text.slice(index,index+segment.length),index}));
}

const commonWritingBrief = 'Viết cho một bạn học đang chuẩn bị tiểu luận. Nối mỗi gợi ý với một việc cụ thể. Chi tiết minh họa có thể là nhãn hoặc cách sắp xếp. Đề bài chưa cung cấp chủ đề tiểu luận hay tài liệu, nên giữ câu hỏi và nội dung tài liệu ở mức chung. Không tự viết câu hỏi, trích dẫn hay số liệu minh họa.';
const baseParagraphBriefs = [
 'Chỉ nói về lúc đang đọc. Gợi ý hai mục riêng trên trang ghi chú dành cho ý của tác giả và nhận xét của bạn. Có thể nói thêm cách ghi chỗ tìm lại đoạn gốc hoặc đánh dấu một điều còn băn khoăn. Tập trung vào cách ghi và cách xem lại trang ấy.',
 'Bắt đầu từ ghi chú đã có và câu hỏi của bài. Phát triển cách chọn luận cứ, đối chiếu đoạn gốc và đặt ý đã chọn vào dàn ý. Khi đoạn gốc chỉ hỗ trợ một phần nhận định, có thể dùng phần có căn cứ sau khi thu hẹp nhận định. Mọi gợi ý trong đoạn này áp dụng ở bước viết tiểu luận.',
];
const evidenceDecisionsBrief='Khi viết tiểu luận, chọn ghi chú theo câu hỏi của bài. Đối chiếu nhận định với đoạn gốc để biết nguồn nói về đối tượng nào và trong điều kiện nào. Nếu nguồn chỉ hỗ trợ một phần, thu hẹp nhận định theo phạm vi đó. Nếu chưa đủ căn cứ, giữ ý để đọc thêm và hoãn dùng làm luận cứ.';
const partialSupport=/(?:chỉ|mới)\s+.{0,45}(?:một phần|một khía cạnh|một phạm vi hẹp)/iu;
const insufficientSupport=/(?:chưa|không)(?:\s+(?:có|cung cấp|đưa ra|tìm được|xác định được))?\s+đủ\s+(?:căn cứ|bằng chứng|cơ sở|dẫn chứng|thông tin để (?:xác minh|kiểm chứng|đối chiếu))|(?:chưa|không) có (?:căn cứ|bằng chứng|cơ sở|dẫn chứng)|thiếu (?:căn cứ|bằng chứng|cơ sở|dẫn chứng)|(?:căn cứ|bằng chứng|cơ sở|dẫn chứng) (?:còn thiếu|chưa đủ|không đủ)/iu;
const scopeLimit=/(?:(?:thu hẹp|giới hạn|rút gọn|điều chỉnh)(?:\s+(?:lại|phạm vi))? (?:nhận định|luận điểm|kết luận|tuyên bố|ý đó)|chỉ (?:khẳng định|nêu|dùng|giữ lại) phần (?:được (?:hỗ trợ|chứng minh)|có căn cứ|đó với (?:lời |phạm vi )?giới hạn))/iu;
const deferUse=/(?:(?:chưa|không|khoan|đừng|tránh|hoãn|tạm ngừng)\s+(?:nên |vội )?(?:dùng|sử dụng|đưa|coi|trình bày|khẳng định)|(?:để ngỏ|tạm gác|để lại|cất lại).{0,40}(?:ý|nhận định|luận điểm|đối chiếu|kiểm tra)|(?:giữ|lưu) (?:lại )?(?:ý (?:đó|này|ấy)|nhận định|ghi chú).{0,45}(?:kiểm tra|đối chiếu|chờ))/iu;
const rejectsPartialSource=/(?:không (?:được |nên )?(?:dùng|sử dụng)|loại bỏ) (?:những |các )?(?:đoạn|nguồn|ghi chú)(?: gốc)?(?: nào)? chỉ (?:hỗ trợ|nói được|chứng minh) một phần/iu;
const rejectsPartialConclusion=/(?:chỉ|mới)\s+.{0,45}(?:một phần|một khía cạnh)[^.!?]{0,65}(?:không|đừng|khoan) (?:nên )?(?:dùng|lấy|đưa)[^.!?]{0,35}(?:kết luận|lập luận|luận cứ)/iu;
const recordingRepair = 'Nối hai thời điểm bằng việc người đọc làm với cùng một ý. Lúc đọc, người đọc có thể lưu ý chưa chắc cùng chỗ tìm lại trong tài liệu. Lúc viết, điều kiện có căn cứ áp dụng khi muốn dùng ý ấy như một khẳng định làm luận cứ. Nếu căn cứ còn thiếu, ý vẫn có thể ở lại trong ghi chú để đối chiếu. Dùng câu chuyển gọn để dẫn từ việc ghi sang việc chọn và dùng ghi chú cho tiểu luận.';

/** Semantic goals for new reading/essay guidance, never a paragraph bank or
 * a substitute for author source. The model provides the prose, with minor
 * copy edits on its own draft. Coverage follows the requested ideas. Supporting ideas
 * and paragraph length are chosen by the model, not a fixed outline. */
export function readingNotePlan(input:ProviderInput){
 const plan=requestedWritingPlan(input);
 if(!sourceFreeDraftRequest(input)||!plan?.wordRange||plan.paragraphs!==2||plan.wordRange.min<100||!/ghi chú/iu.test(input.request)||!/đọc|tài liệu/iu.test(input.request)||!/tiểu luận/iu.test(input.request)||!/tách|phân biệt/iu.test(input.request)||!/nhận xét|ý kiến|suy nghĩ/iu.test(input.request)||/phân tích|so sánh|lợi ích|hiệu quả|công cụ|phần mềm/iu.test(input.request))return null;
 return plan.wordRange;
}

export function readingNoteWriting(input:ProviderInput){
 const range=readingNotePlan(input);
 if(!range)return null;
 const requiresEvidenceDecisions=partialSupport.test(input.request)&&insufficientSupport.test(input.request);
 const paragraphBriefs=[
  requiresEvidenceDecisions?'Trong lúc đọc, gợi ý cách ghi ý của tác giả bằng lời mình và đánh dấu vị trí đoạn gốc. Nói rõ cách ghi nhận xét cá nhân ở phần riêng và bổ sung cách hiểu khi đọc lại. Có thể ghi một câu hỏi còn bỏ ngỏ.':baseParagraphBriefs[0],
  requiresEvidenceDecisions?evidenceDecisionsBrief:baseParagraphBriefs[1],
 ] as const;
 const endingBrief=requiresEvidenceDecisions?'Viết như trao đổi với bạn học. Mỗi đoạn khoảng bốn câu. Mỗi câu có một thao tác riêng. Chỉ nói về việc chọn luận cứ ở đoạn sau. Dừng ngay sau quyết định về ý thiếu căn cứ.':'Câu cuối nói việc người đọc có thể làm tiếp ở bước đang nói.';
 const targetWords=Math.round((range.min+range.max)/2);
 const defersClaim=(part:string)=>deferUse.test(part)&&!/trước khi (?:quyết định|cân nhắc) (?:không|chưa) (?:dùng|đưa|sử dụng)/iu.test(part);
 const flexibleLayout=requiresEvidenceDecisions&&!/chỉ khi|bắt buộc|quy định|dấu chấm phẩy/iu.test(input.request);
 const noteQuestion=/câu hỏi|điều còn (?:băn khoăn|bỏ ngỏ)|chỗ chưa (?:rõ|hiểu)|hỏi lại|(?:tự|rồi|hãy) hỏi|\?/iu;
 const questionReminder=/^(?:đặt|ghi|viết) (?:một )?câu hỏi.{0,55}(?:giúp|để) (?:bạn )?(?:kiểm tra|xác minh|đánh giá)|^câu hỏi (?:cần|nên|phải) (?:phản ánh|bám sát|gắn với|liên quan|tập trung)/iu;
 const essaySentenceIssue=(text:string)=>{
  const prose=text.trim();
  const instruction=prose.split(/[,;]\s*(?:ví dụ|chẳng hạn|để)(?=[\s:])/iu,1)[0]??prose;
  const opening=instruction.split(/[,;]/u,1)[0]??instruction;
  const recordingWhileReading=/^(?:(?:thực hành|hãy|có thể|bạn có thể)\s+)?(?:đặt ghi chú|ghi chú|ghi lại|viết (?:ghi chú|nhận xét)|đánh dấu).{0,55}ngay (?:khi|lúc) đọc/iu;
  const readingFirst=/^(?:ngay )?(?:khi|lúc) đọc(?: (?!lại(?:\s|,))[^,]{1,45})?,\s*(?:(?:hãy|có thể|bạn có thể)\s+)?(?:đặt ghi chú|ghi chú|ghi lại|viết (?:ghi chú|nhận xét)|đánh dấu)(?=\s)/iu;
  const noteLayout=/^(?:câu hỏi|nhận xét(?: cá nhân)?|ý của tác giả) (?:(?:nên|có thể|cần) )?(?:xuất hiện|nằm|được (?:ghi|đặt)) (?:ở|vào) (?:đầu|cuối|bên cạnh) (?:trang |đoạn |phần )?ghi chú/iu;
  const placeQuestionOnNotes=/(?:đặt|ghi|viết) câu hỏi[^.!?]{0,65}(?:vào|ở) đầu (?:trang ghi chú|(?:phần |đoạn )?ghi chú|đoạn đọc|phần đọc)/iu;
  const readingMechanics=/^(?:(?:khi|lúc|trong lúc|trong quá trình) (?:đọc|ghi chép|ghi chú)(?=[\s,])|thực hành ghi chú(?=\s)).{0,140}(?:chia nhỏ|chia.{0,25}thành|ghi chú.{0,25}bên cạnh|đặt nhãn|dấu hỏi|dấu chấm phẩy|đánh dấu từng đoạn|sau mỗi đoạn)/iu;
  const argumentConnection=/luận cứ|luận điểm|lập luận|dàn ý|căn cứ|dẫn chứng|đối chiếu|đưa vào bài/iu;
  const prematureSelection=requiresEvidenceDecisions&&/chọn ghi chú.{0,65}trước khi đọc(?=\s*[.!?])/iu.test(prose);
  if(prematureSelection||recordingWhileReading.test(opening)||readingFirst.test(instruction)||noteLayout.test(opening)||placeQuestionOnNotes.test(instruction)||readingMechanics.test(instruction)&&!argumentConnection.test(instruction)){
   return 'READING_ESSAY_SCOPE: Đoạn hai bắt đầu từ ghi chú đã có. Phát triển cách chọn và kiểm tra căn cứ hoặc đưa ghi chú vào lập luận. Chuyển thao tác chia hoặc đánh dấu nội dung khi đọc về đoạn đầu nếu còn cần.';
  }
  if(!/ví dụ|minh họa/iu.test(input.request)&&/(?:câu hỏi (?:của |cho )?(?:bài(?: tiểu luận)?|tiểu luận).{0,40}(?:ví dụ|chẳng hạn|như\s*:)\s*:?\s*[^.!?]+\?|câu hỏi[^.!?]{0,65}[:：]\s*["“'‘][^.!?]{1,130}\?)/iu.test(prose)){
   return 'READING_ESSAY_EXAMPLE: Dùng câu hỏi của người đọc để nói cách chọn ghi chú. Đề bài chưa cung cấp chủ đề để đặt câu hỏi tiểu luận minh họa.';
  }
  if(requiresEvidenceDecisions&&/^nếu (?:vẫn )?(?:chưa|không) đủ\s*[,;]/iu.test(prose)&&deferUse.test(prose)){
   return 'READING_VAGUE_EVIDENCE: Nêu rõ nhận định chưa đủ căn cứ trước khi khuyên người đọc hoãn đưa nó vào bài.';
  }
  return null;
 };
 const notesSentenceIssue=(text:string)=>{
  const prose=text.trim();
  if(flexibleLayout&&/(?:tách|phân biệt|ngăn cách).{0,55}bằng dấu (?:chấm|phẩy)|^ghi chú (?:cần|phải) phản ánh (?:sự |điều )?thắc mắc/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Phân biệt nội dung của tác giả với nhận xét riêng qua cách ghi, tránh quy định dấu câu.';
  }
  if(requiresEvidenceDecisions&&/^(?:trước khi (?:dùng|viết)|khi (?:viết|chọn)|để viết).{0,100}(?:câu hỏi của (?:bài )?tiểu luận|luận cứ|lập luận)/iu.test(prose)){
   return 'READING_NOTES_SCOPE: Để việc đối chiếu luận cứ với câu hỏi của tiểu luận ở đoạn hai.';
  }
  if(flexibleLayout&&/chỉ trích dẫn.{0,60}không thêm (?:giải thích|nhận xét)/iu.test(prose)){
   return 'NOTE_EXCLUSIVE_ADVICE: Gợi ý cách tóm tắt ý tác giả, để người đọc tự chọn có ghi thêm nhận xét riêng hay không.';
  }
  if(flexibleLayout&&questionReminder.test(prose)){
   return 'READING_NOTES_EDITORIAL: Giữ một gợi ý ghi điều chưa rõ. Tránh thêm tiêu chí đặt câu hỏi hoặc lời hứa kiểm tra được độ chính xác.';
  }
  if(requiresEvidenceDecisions&&/(?:phản ánh|cho thấy|chứng tỏ|khẳng định|chỉ ra)\s+(?:sự |những |các )?(?:thiếu sót|sai lầm|sai sót|lỗ hổng|điểm yếu)\s+(?:trong|của)\s+(?:lập luận|tài liệu|tác giả|nguồn)/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Chỉ hướng dẫn ghi điều kiện áp dụng. Chưa có căn cứ để đánh giá lập luận của tác giả.';
  }
  if(requiresEvidenceDecisions&&!/ví dụ|minh họa/iu.test(input.request)&&/(?:trang|dòng|đoạn)\s+\d|^(?:tác giả|tài liệu) (?:nói|viết|nêu) rằng (?!\.{3}|…)|(?:tôi|mình) (?:nhận ra|phát hiện|thấy rằng|hiểu rằng) (?!\.{3}|…)/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Chỉ hướng dẫn cách ghi, không đặt nội dung, số trang hoặc lời của tác giả khi chưa có tài liệu.';
  }
  if(requiresEvidenceDecisions&&!/ví dụ|minh họa/iu.test(input.request)&&/(?:như|ví dụ|chẳng hạn|(?:ghi|nhận xét|bổ sung|viết|nêu|tóm tắt|điều kiện|câu hỏi)[^.!?]{0,35}:)\s*[:,]?\s*["“‘'][^"”’']{10,}["”’']/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Hướng dẫn cách ghi ý hoặc câu hỏi, không tự viết lời trích hay ví dụ thay người đọc.';
  }
  if(/^(?:lựa chọn|chọn|nêu) (?:một )?(?:phương pháp|thao tác|việc) chưa (?:dùng|có|nêu)(?=[\s,.])/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Viết lời hướng dẫn trực tiếp, bỏ câu nhắc người viết chọn một thao tác chưa có trong bản nháp.';
  }
  if(/^thực hành (?:viết )?ghi chú (?:như vậy|ngay khi đọc|mỗi lần đọc).{0,55}\s(?:để|nhằm) (?:nắm vững|củng cố|phát triển)/iu.test(prose)){
   return 'READING_NOTES_EDITORIAL: Nói rõ người đọc viết thêm gì hoặc ghi ở đâu. Bỏ lời nhắc thực hành chung và nhận xét về lợi ích.';
  }
  const recordingGate=/(?:^|[;:]\s*|cá nhân[^.!?]{0,30}\s)chỉ (?:nên )?(?:ghi(?: chú| lại)?|viết(?: lại)?|giữ(?: lại)?) (?:khi|nếu)\b/iu;
  const requiresImmediateUse=/chỉ (?:ghi(?: lại)?|giữ(?: lại)?) .{0,45}(?:có thể|sẽ) dùng.{0,20}(?:tiểu luận|luận cứ|lập luận)/iu;
  const requiresEssayRelevance=/^chỉ (?:ghi(?: lại| chú)?|giữ(?: lại)?) .{0,45}liên quan (?:trực tiếp )?đến câu hỏi (?:của bài|tiểu luận)/iu;
   const editorialAside=requiresEvidenceDecisions&&/^(?:không ép|không cần|không bắt buộc).{0,20}ghi theo (?:mẫu|khuôn|một cách)/iu.test(prose);
  if((recordingGate.test(prose)||requiresImmediateUse.test(prose)||requiresEssayRelevance.test(prose)||editorialAside)&&!/điều kiện bắt buộc|quy định|chỉ khi/iu.test(input.request)){
   return 'NOTE_EXCLUSIVE_ADVICE: Ở lúc đọc, người đọc có thể ghi cả câu hỏi và cách hiểu còn bỏ ngỏ. Đặt giới hạn dùng làm luận cứ ở đoạn về viết tiểu luận.';
  }
  const selectsNotes=/^(?:(?:khi đọc|trong lúc đọc)[^,]{0,35},\s*)?(?:(?:lựa )?chọn|lọc) (?:các |những )?ghi chú/iu;
  const reviewsForEssay=/^(?:sau khi (?:đọc|ghi chép)[^,]{0,20},\s*)?(?:xem|đọc) lại.{0,45}để (?:xác định|chọn|lọc).{0,40}(?:dùng|đưa vào).{0,25}(?:tiểu luận|luận cứ|lập luận)/iu;
  if(!reviewsForEssay.test(prose)&&!(selectsNotes.test(prose)&&/câu hỏi (?:của bài|tiểu luận)|luận điểm|lập luận/iu.test(prose)))return null;
  return 'READING_NOTES_SCOPE: Đoạn đầu tập trung vào cách ghi khi đọc. Nêu cách chọn ghi chú đã có cho câu hỏi tiểu luận ở đoạn hai.';
 };
 const editorialSentenceIssues=(text:string,role:number)=>{
  const issues:string[]=[];
  if(requiresEvidenceDecisions&&/^(?:mỗi (?:bước|ý) chỉ (?:nên )?(?:thực hiện|nêu|nói) một lần|mỗi ghi chú nên là một câu hỏi|không lồng ghép nhiều ý vào một câu)/iu.test(text.trim())){
   issues.push('READING_PROSE_LABEL: Bỏ chỉ dẫn biên tập bài viết và quy định hình thức ghi chú. Giữ lời khuyên về nội dung người đọc cần ghi hoặc đối chiếu.');
  }
  const scopeIssue=role===1?essaySentenceIssue(text):notesSentenceIssue(text);
  if(scopeIssue)issues.push(scopeIssue);
  if((role===1||requiresEvidenceDecisions)&&(rejectsPartialSource.test(text)||rejectsPartialConclusion.test(text))&&
   !/toàn bộ|cả nhận định|vượt phạm vi|rộng hơn phần (?:được|có)/iu.test(text)){
   issues.push('READING_PARTIAL_EVIDENCE: Có thể dùng phần có căn cứ sau khi thu hẹp nhận định. Phân biệt hỗ trợ một phần với tình huống chưa đủ căn cứ để dùng ý đang xét.');
  }
  if(/^\s*(?:thao tác|việc cần làm)\s*:/iu.test(text)){
   issues.push('READING_PROSE_LABEL: Nối lời khuyên vào mạch văn của đoạn và bỏ nhãn đứng trước câu.');
  }
  if(/^(?:để (?:tự |có thể )?(?:đặt câu hỏi|tìm lại|hiểu|kiểm tra|đối chiếu|xác minh|phân biệt)|nhằm) [^,:;]+[.!?]$/iu.test(text.trim())){
   issues.push('READING_FRAGMENT: Nêu một việc có thể thực hiện bằng câu hoàn chỉnh. Tránh để riêng mệnh đề chỉ mục đích.');
  }
  return issues;
 };
 const sentenceIssues=(text:string,role:number)=>[...neuralWritingIssues(input,text,true),...editorialSentenceIssues(text,role)];
 const essayIssues=(text:string)=>{
  const issues:string[]=[];
  const sentences=proseSentences(text).map(({segment})=>segment);
  const selectsByQuestion=/chọn|lọc|giữ lại|ưu tiên/iu.test(text)&&/câu hỏi|luận điểm|vấn đề|chủ đề/iu.test(text)&&
   /(?:chọn|lọc|giữ lại|ưu tiên)(?: (?:các |những )?ghi chú)?\s+theo|dựa (?:vào|trên)|phục vụ|trả lời|liên quan|phù hợp|gắn với|làm rõ/iu.test(text);
  const startsFromRelevantNotes=sentences.some(part=>/^(?:khi [^,]{1,35},\s*)?bắt đầu (?:từ|bằng|với) (?:các |những )?ghi chú (?:có )?(?:liên quan|phù hợp).{0,35}(?:câu hỏi|luận điểm)/iu.test(part.trim()));
  const checksRelevanceToQuestion=/chọn ghi chú/iu.test(text)&&/câu hỏi (?:của bài|tiểu luận)/iu.test(text)&&/hỗ trợ câu hỏi (?:đó|của bài)|làm rõ câu hỏi (?:đó|của bài)/iu.test(text);
  const asksHowItSupportsClaim=sentences.some(part=>/chọn ghi chú.{0,75}(?:hỗ trợ|làm rõ|trả lời).{0,35}(?:luận điểm|nhận định|câu hỏi).{0,35}\?/iu.test(part));
  if(!selectsByQuestion&&!startsFromRelevantNotes&&!checksRelevanceToQuestion&&!asksHowItSupportsClaim){
   issues.push('READING_SELECTION: Chọn ghi chú theo mức liên quan với câu hỏi hoặc luận điểm mà bài tiểu luận cần làm rõ.');
  }
  const comparesAuthorWithSource=/^(?:hãy )?(?:so sánh|đối chiếu) (?:nhận định|quan điểm|ý kiến) của tác giả với (?:đoạn gốc|văn bản gốc)/iu;
  const checksEvidence=sentences.some(part=>{
   if(requiresEvidenceDecisions&&/^(?:khi (?:chọn|dùng) ghi chú.{0,55},\s*)?(?:hãy )?(?:đặt câu hỏi|tự hỏi)\s*:\s*(?:đoạn gốc|văn bản gốc) (?:có )?(?:hỗ trợ|chứng minh|làm rõ) .{0,40}(?:nhận định|luận điểm).{0,35}\?/iu.test(part.trim()))return true;
   const review=/đối chiếu|kiểm tra|xác minh|kiểm chứng|xem lại|đọc lại|so (?:lại|với|sánh)|(?:tìm|mở) lại (?:đoạn|trang) nguồn.{0,45}trước khi dùng/iu.exec(part);
   if(!review)return false;
   if(!requiresEvidenceDecisions)return /nguồn|đoạn gốc|văn bản gốc|căn cứ|tài liệu|bằng chứng/iu.test(part);
   if(!/nguồn|đoạn gốc|văn bản|tài liệu/iu.test(part)||comparesAuthorWithSource.test(part.trim()))return false;
   const gap=insufficientSupport.exec(part);
   const pause=deferUse.exec(part);
   return !(gap&&pause&&review.index>Math.min(gap.index,pause.index));
  });
  if(!checksEvidence||!/luận cứ|luận điểm|lập luận|tiểu luận|bài viết|bài của bạn/iu.test(text)){
   issues.push('READING_EVIDENCE: Đoạn về tiểu luận cần nêu thao tác đối chiếu căn cứ với nguồn trước khi dùng một nhận định làm luận cứ.');
  }
  if(requiresEvidenceDecisions){
   const decisions=sentences.flatMap(part=>part.split(/;\s*|,\s*(?=(?:còn |và |riêng )(?:nếu|khi|trường hợp)\s)/iu));
   if(sentences.some((part,i)=>insufficientSupport.test(part)&&deferUse.test(part)&&
    sentences.slice(i+1).some(next=>/chờ|đọc thêm|kiểm tra|đánh giá lại|xem xét thêm/iu.test(next)&&/thêm (?:thông tin|căn cứ|bằng chứng|tài liệu)|khi có thêm/iu.test(next)&&
     !/đối chiếu (?:với )?(?:đoạn gốc|nguồn)|điều kiện|phạm vi|luận điểm/iu.test(next)))){
    issues.push('REPEATED_IDEA: Kết đoạn ở quyết định tạm giữ ý thiếu căn cứ, bỏ câu nhắc lại việc chờ thêm thông tin.');
   }
   if(!decisions.some(part=>partialSupport.test(part)&&scopeLimit.test(part))){
    issues.push('READING_LIMIT_CLAIM: Giải thích khi nào thu hẹp nhận định theo phần được đoạn gốc hỗ trợ.');
   }
   if(!decisions.some(part=>insufficientSupport.test(part)&&defersClaim(part))){
    issues.push('READING_DEFER_CLAIM: Nói rõ khi chưa đủ căn cứ để dùng ý đang xét thì hoãn đưa ý đó vào bài và có thể giữ lại để đối chiếu.');
   }
  }
  const setQuestion=/^(?:khi [^,]{1,45},\s*)?(?:(?:bạn|hãy|nên) )*(?:(?:lập|đặt) (?:một )?câu hỏi|bắt đầu (?:bằng|với|từ) (?:một )?câu hỏi)/iu;
  const questionAsStartingPoint=/^câu hỏi.{0,40}(?:là|nên là) (?:điểm khởi đầu|điểm xuất phát)(?=[\s,.])/iu;
  if(sentences.filter(part=>setQuestion.test(part.trim())||questionAsStartingPoint.test(part.trim())).length>1){
   issues.push('REPEATED_IDEA: Chỉ nói một lần về việc đặt câu hỏi cho tiểu luận. Dùng câu còn lại để giải thích một thao tác khác.');
  }
  const narrowsClaim=/^(?:nếu|khi) (?=.{0,65}(?:chỉ.{0,24}một (?:phần|khía cạnh)|không đủ(?: mạnh)?[,;]))[^.!?]{0,120}(?:(?:thu hẹp|điều chỉnh|rút gọn) nhận định|chọn một (?:phần|khía cạnh) cụ thể hơn)/iu;
  if(sentences.filter(part=>narrowsClaim.test(part.trim())).length>1){
   issues.push('REPEATED_IDEA: Hai câu cùng khuyên thu hẹp ý khi nguồn chỉ hỗ trợ một phần. Giữ lời khuyên rõ phạm vi căn cứ và dành phần còn lại cho một thao tác khác.');
  }
  const scopeIssue=sentences.map(essaySentenceIssue).find(Boolean);
  if(scopeIssue)issues.push(scopeIssue);
  return issues;
 };
 const check=(text:string)=>{
  const paragraphs=text.trim().split(/\n+/u);
  const paragraphIssues=paragraphs.flatMap((part,role)=>{
   const sentences=proseSentences(part);
   const issues=sentences.flatMap(({segment})=>editorialSentenceIssues(segment,role));
   if(requiresEvidenceDecisions&&sentences.some(({segment})=>/^(?:mỗi bước chỉ nêu|mỗi (?:ý|việc) (?:chỉ )?(?:nêu|nói|viết) một lần)/iu.test(segment.trim()))){
    issues.push('READING_NOTES_EDITORIAL: Bỏ chỉ dẫn biên tập bị lẫn vào bài viết.');
   }
   if(role===0){
    const paraphraseAdvice=/^(?:khi (?:ghi chú|đọc)[^,]{0,30},\s*)?(?:hãy )?(?:ghi|viết|tách|diễn đạt) (?:rõ |lại |riêng )?(?:ý|lời|nội dung) (?:của )?tác giả.{0,35}bằng lời (?:riêng|mình|của bạn)/iu;
    if(flexibleLayout&&sentences.filter(({segment})=>paraphraseAdvice.test(segment.trim())).length>1){
     issues.push('REPEATED_IDEA: Chỉ nêu cách diễn đạt ý tác giả bằng lời riêng một lần. Dành câu khác cho cách ghi điều kiện hoặc bổ sung nhận xét sau khi đọc lại.');
    }
   if(flexibleLayout&&sentences.filter(({segment})=>noteQuestion.test(segment)&&/ghi|đặt|viết|đánh dấu|kết thúc|hỏi lại|(?:tự|rồi|hãy) hỏi|để lại|dùng câu hỏi|\?/iu.test(segment)).length>1){
     issues.push('REPEATED_IDEA: Chỉ gợi ý ghi điều còn thắc mắc một lần. Giữ riêng phần nhận xét và cách tìm lại đoạn gốc.');
    }
    const commentLabels=sentences.filter(({segment})=>/nhận xét cá nhân|suy nghĩ cá nhân/iu.test(segment)&&/['"“‘](?:tôi nghĩ|có thể thấy)/iu.test(segment));
    if(commentLabels.length>1)issues.push('REPEATED_IDEA: Gợi ý cách dùng nhãn cho nhận xét cá nhân một lần. Giữ lời khuyên về việc ghi câu hỏi còn bỏ ngỏ.');
   }
   return issues;
  });
  return [...new Set([...neuralWritingIssues(input,text),...essayIssues(paragraphs[1]??''),...paragraphIssues])];
 };
 const polish=(text:string)=>{
  const [first,...rest]=text.split('\n\n');
  const notes=first&&rest.length&&separatesNoteSourceAndCommentary(first)
   ?first.replace(/\bchia (?:tài liệu|đoạn văn) thành hai phần\b/iu,match=>match.slice(0,4)+' trang ghi chú thành hai phần')
   :first;
  // These are surface edits to source-free model prose, never to document text.
  const editedNotes=flexibleLayout&&notes
   ?notes.replace(/ghi lại lời tác giả bằng cách nói lại bằng lời riêng/giu,'ghi ý của tác giả bằng lời mình')
    .replace(/(vị trí đoạn gốc\.)\s+Đánh dấu rõ ràng để sau này dễ tra cứu\./giu,'$1')
    .replace(/,?\s+(?:nhưng )?chỉ khi đó là phản ứng thực sự (?:đến|với) nội dung(?=[.!?])/giu,'')
    .replace(/ghi lại lời tác giả bằng cách diễn đạt lại bằng lời riêng/giu,'Diễn đạt lại ý của tác giả bằng lời mình')
    .replace(/để dễ tìm lại khi đọc lại/giu,'để dễ tìm lại')
    .replace(/(bằng lời mình), không diễn đạt theo cách của tác giả/giu,'$1')
    .replace(/(bằng lời (?:của bạn|mình|riêng)), không (?:trích|sao chép) nguyên văn(?=[.!?])/giu,'$1')
    .replace(/(bằng lời (?:của bạn|mình|riêng)), tránh trích nguyên văn(?=[.!?])/giu,'$1')
    .replace(/không copy nguyên bản/giu,'không chép nguyên văn')
    .replace(/(dùng dấu ngoặc [^\n]{0,170}) bằng dấu ngoặc(?=[,.])/giu,'$1')
    .replace(/(^|[.!?]\s+)dùng dấu (ngoặc(?: đơn| kép)?|chấm phẩy) để (đánh dấu|tách|phân biệt)/giu,'$1Bạn có thể dùng dấu $2 để $3')
    .replace(/khi nào đó lý luận đó/giu,'khi nào nhận định đó')
    .replace(/để (ý (?:đó|này)|nhận định (?:đó|này)) thành lập(?=[.!?])/giu,'để áp dụng $1')
    .replace(/(ghi (?:rõ |lại )?ý của tác giả bằng lời riêng\.[^\n]{0,210})\s+khi đọc, hãy viết lại bằng cách mình hiểu, không chép nguyên văn\./giu,'$1')
    .replace(/viết lại lời nguyên bản bằng cách mình/giu,'diễn đạt lại ý bằng lời mình')
    .replace(/(tách riêng nhận xét cá nhân) để tránh bị ảnh hưởng bởi quan điểm tác giả/giu,'$1')
    .replace(/, và kết thúc bằng một câu hỏi chưa trả lời/giu,'. Bạn có thể ghi thêm câu hỏi còn bỏ ngỏ')
    .replace(/(tách (?:riêng )?(?:[^.!?]{0,60})?) bằng dấu chấm phẩy(?=[.!?])/giu,'$1')
    .replace(/, đánh dấu vị trí(?: chính xác)?(?=\.[^\n]{1,220}đánh dấu đoạn gốc bằng (?:số trang|dòng))/giu,'')
    .replace(/(ghi (?:nhận xét|suy nghĩ|ý kiến) cá nhân) bằng lời mình, đặt câu hỏi/giu,'$1 bằng lời mình. Bạn có thể đặt câu hỏi')
    .replace(/(mỗi mục) nên bắt đầu bằng từ chỉ định:/giu,'$1 có thể mở đầu bằng cụm từ')
    .replace(/, bắt đầu bằng ([“"'](?:tôi nghĩ rằng|tôi nghĩ|tôi hiểu rằng)(?:…|\.\.\.)[”"'])/giu,', có thể mở đầu bằng $1')
    .trim()
    .replace(/(?:–|—)\s*phản ánh phản hồi,/giu,'– chẳng hạn như')
    .replace(/chưa có căn cứ đủ/giu,'chưa có đủ căn cứ')
    .replace(/(ghi lời tác giả nguyên bản), trích sát đoạn gốc/giu,'ghi ý của tác giả bằng lời mình hoặc trích nguyên văn')
   :notes;
  const essay=requiresEvidenceDecisions?rest.map(part=>part.replace(/(chọn ghi chú (?:dựa trên|theo) câu hỏi (?:của )?(?:bài )?tiểu luận) trước khi đọc(?=\.\s*(?:so sánh|đối chiếu|đọc lại))/giu,'$1')
   .replace(/(chọn ghi chú (?:dựa trên|theo) câu hỏi[^.!?\r\n:]{0,50}):\s*["“'‘][^.!?\r\n]{1,130}\?["”'’](?=\s+[A-ZÀ-Ỹ])/giu,'$1.')):rest;
  const textWithCopyEdits=[editedNotes,...essay].join('\n\n')
   .replace(/không dùng vào luận cứ/giu,'không dùng làm luận cứ')
   .replace(/((?:phần (?:kia|thứ hai|còn lại) là (?:nhận xét|suy nghĩ|ý kiến) cá nhân)\b[^.!?\r\n]{0,130}?)(?:\s+[–—]|,)\s+giúp (?:bạn|người đọc|người viết) (?:hiểu sâu|thấy rõ|phản ánh|phát triển|nâng cao)[^.!?\r\n]*\./giu,'$1.')
   .replace(/(dấu (?:chấm )?hỏi) hoặc dấu[ \t]+\?(?=\s+(?:nếu|khi|ở|bên cạnh)\s)/giu,'$1')
   .replace(/\bdấu[ \t]+\?(?=\s+(?:nếu|khi|ở|bên cạnh)\s)/giu,'dấu hỏi')
   .replace(/(?<![\p{L}\p{M}])dẫn[ \t]+dẫn(?=\s+hay không)/giu,'trích dẫn')
   .replace(/(?<![\p{L}\p{M}])dẫn[ \t]+dẫn(?![\p{L}\p{M}])/giu,match=>match.slice(0,3))
   .replace(/(\bmạch(?: lập luận)?\s+)từ[ \t]+từ(?=\s+(?:ghi chú|các ghi chú))/giu,'$1từ')
   .replace(/\bmạch từ rõ ràng(?=\s+từ\s)/giu,'mạch lập luận rõ ràng')
   .replace(/((?:đọc lại|đối chiếu|mở lại) (?:(?:nhận định|luận điểm)[^.!?\r\n]{0,30} với |với )?(?:(?:đoạn |văn bản )?nguồn|đoạn gốc)[^.!?\r\n]{0,65}) để (?:đảm bảo|bảo đảm) (?:độ |tính )?(chính xác|hợp lý)(?=[.!?])/giu,(_,action:string,quality:string)=>action+' để kiểm tra '+(quality==='chính xác'?'độ chính xác':'tính hợp lý'))
   .replace(/((?:đọc lại|đối chiếu|mở lại)[^.!?\r\n]{4,140})[.][ \t]+(để (?:kiểm tra|đối chiếu|xác minh)\b)/gu,'$1 $2');
  // Treat the model's suggested contents of the personal section as options.
  const softened=/điều kiện bắt buộc|quy định|chỉ khi/iu.test(input.request)?textWithCopyEdits:
   textWithCopyEdits.replace(/((?:phần|mục|cột) (?:cá nhân|nhận xét|suy nghĩ) )chỉ (?:ghi|viết)(?: lại)? khi có (?=(?:phản ứng|băn khoăn|câu hỏi|cách hiểu)(?![\p{L}\p{M}]))/giu,'$1có thể ghi lại ');
  if(/ví dụ|minh họa|tình huống/iu.test(input.request))return softened;
  // Remove an optional fabricated quoted example after a complete instruction.
  return softened.replace(/(\b(?:hãy )?(?:ghi|mô tả|nêu)[^.!?\r\n]{12,180}?),\s+(?:chẳng hạn|ví dụ như|như):\s*['“‘"](?:ví dụ|đoạn trích)[^'”’"\r\n]{24,180}['”’"](?=[.!?])/giu,'$1');
 };
 let previousParagraphWords:number[]|null=null;
 let previousSentenceIssues:{paragraph:number;sentence:number;issues:string[]}[]=[];
 const drafts:z.infer<typeof result>[]=[];
 const paragraphChoices=(index:0|1,budget?:{min:number;max:number},allowIssue?:(issue:string)=>boolean)=>drafts.flatMap((draft,from)=>{
  const prose=index===0?draft.readingNotes:draft.essayPreparation;
  const parts=proseSentences(prose).map(({segment})=>segment.trim()).filter(Boolean);
  if(!parts.length||parts.length>8)return[];
  const eligible=parts.map(part=>sentenceIssues(part,index).length===0);
  const masks=Array.from({length:(1<<parts.length)-1},(_,i)=>i+1)
   .map(mask=>({mask,selected:parts.filter((_,i)=>mask&(1<<i))}))
   .sort((a,b)=>b.selected.length-a.selected.length);
  const variants=[];
  for(const {mask,selected} of masks){
   if(eligible.some((ok,i)=>!ok&&mask&(1<<i)))continue;
   if(parts.some((s,i)=>mask&(1<<i)&&i>0&&!(mask&(1<<(i-1)))&&/^(?:Điều này|Việc này|Cách này|Từ đó|Nhờ đó|Dưới đó|Tuy nhiên)/iu.test(s)))continue;
   const text=selected.join(' ');
   const words=text.split(/\s+/u).length;
   if(budget&&(words<budget.min||words>budget.max))continue;
   if((index===0?!separatesNoteSourceAndCommentary(text):essayIssues(text).some(issue=>!allowIssue?.(issue)))||neuralWritingIssues(input,text,true).length)continue;
   variants.push({text,removed:parts.length-selected.length,from,words});
   if(variants.length===12)break;
  }
  return variants;
 });
 const recover=(edited?:{role:0|1;from:number})=>{
  // Check both paragraphs together after omitting optional AI sentences.
  const firstChoices=paragraphChoices(0).filter(p=>edited?.role!==0||p.from===edited.from);
  const secondChoices=paragraphChoices(1).filter(p=>edited?.role!==1||p.from===edited.from).map(p=>({
   ...p,hasExplicitLimit:/(?:nếu|khi) (?:(?:một )?đoạn|nguồn|căn cứ).{0,45}chỉ.{0,26}một (?:phần|khía cạnh).{0,55}(?:thu hẹp|điều chỉnh|rút gọn) nhận định/iu.test(p.text),
  }));
  const pairs=firstChoices.flatMap(first=>secondChoices.map(second=>({first,second})))
   .filter(({first,second})=>first.words+second.words>=range.min&&first.words+second.words<=range.max)
   .sort((a,b)=>a.first.removed+a.second.removed-b.first.removed-b.second.removed||
    Number(b.second.hasExplicitLimit)-Number(a.second.hasExplicitLimit)||b.first.from+b.second.from-a.first.from-a.second.from);
  for(const {first,second} of pairs.slice(0,36)){
   const text=first.text+'\n\n'+second.text;
   if(!check(text).length)return{text,removed:first.removed+second.removed,mixed:first.from!==second.from};
  }
  return null;
 };
 const weakComparison=/^(?:hãy )?(?:so sánh|đối chiếu|kiểm tra) .{0,55}(?:ý (?:của )?tác giả|nhận định|luận điểm)/iu;
 const findEvidenceRepair=()=>{
  const notes=paragraphChoices(0);
  const essays=paragraphChoices(1,undefined,issue=>issue.startsWith('READING_EVIDENCE:')).filter(p=>essayIssues(p.text).length===1&&proseSentences(p.text).some(({segment})=>weakComparison.test(segment.trim())));
  const pairs=notes.flatMap(first=>essays.map(second=>({first,second})))
   .filter(({first,second})=>first.words+second.words>=range.min-15&&first.words+second.words<=range.max+10)
   .sort((a,b)=>a.first.removed+a.second.removed-b.first.removed-b.second.removed);
  for(const {first,second} of pairs.slice(0,36)){
   const text=first.text+'\n\n'+second.text,issues=check(text);
   if(issues.some(issue=>issue.startsWith('READING_EVIDENCE:'))&&issues.every(issue=>/^(?:READING_EVIDENCE|WORD_RANGE):/u.test(issue)))return{text,issues,removed:first.removed+second.removed};
  }
  return null;
 };
 return{
  check,
  polish,
  recover,
  findEvidenceRepair,
  completeEssayDecision(){
   if(!requiresEvidenceDecisions)return null;
   const additions={
    READING_SELECTION:'Chỉ hướng dẫn cách ưu tiên ghi chú liên quan trực tiếp đến câu hỏi hoặc luận điểm của tiểu luận.',
    READING_EVIDENCE:'Chỉ hướng dẫn đọc lại đoạn gốc và xem nó có thực sự hỗ trợ nhận định trước khi dùng làm luận cứ.',
    READING_LIMIT_CLAIM:'Giải thích khi nguồn chỉ hỗ trợ một phần, giữ nhận định trong phần có căn cứ.',
    READING_DEFER_CLAIM:'Nêu rõ khi chưa đủ căn cứ, người đọc có thể giữ ý để tìm thêm tài liệu và chưa đưa vào lập luận. Kết câu tại quyết định đó.',
   };
   type EssayDecision=keyof typeof additions;
   const isDecisionIssue=(issue:string)=>Object.hasOwn(additions,issue.split(':',1)[0]!);
   const firstChoices=paragraphChoices(0);
   const secondChoices=paragraphChoices(1,undefined,isDecisionIssue);
   const pairs=firstChoices.flatMap(first=>secondChoices.map(second=>({first,second,words:first.words+second.words})))
    .filter(({words})=>words>=range.min-28&&words<=range.max-12)
    .sort((a,b)=>a.first.removed+a.second.removed-b.first.removed-b.second.removed);
   for(const {first,second,words} of pairs.slice(0,36)){
    const issues=check(first.text+'\n\n'+second.text).filter(issue=>!issue.startsWith('WORD_RANGE:'));
    if(issues.length!==1||!isDecisionIssue(issues[0]!))continue;
    const decision=issues[0]!.split(':',1)[0] as EssayDecision;
    const nextDecision=decision==='READING_LIMIT_CLAIM'||decision==='READING_EVIDENCE'
     ?proseSentences(second.text).find(({segment})=>insufficientSupport.test(segment)||decision==='READING_EVIDENCE'&&partialSupport.test(segment)):null;
    // A draft may mention keeping an idea for later but omit the decision
    // about using it. Replace that incomplete sentence instead of repeating it.
    const incomplete=decision==='READING_DEFER_CLAIM'
     ?proseSentences(second.text).find(({segment})=>insufficientSupport.test(segment)&&!defersClaim(segment)):null;
    const offset=decision==='READING_SELECTION'?0:incomplete?.index??nextDecision?.index??second.text.length;
    const before=second.text.slice(0,offset).trim();
    const after=second.text.slice(offset+(incomplete?.segment.length??0)).trim();
    const retained=words-(incomplete?.segment.trim().split(/\s+/u).length??0);
    return{
     stage:{
      name:'revise' as const,
      system:'Trả JSON có trường replacement chứa một câu hướng dẫn tiếng Việt tự nhiên. Chỉ viết phần được giao, dùng lời gợi ý. Chủ đề và tài liệu cụ thể do người đọc tự chọn.',
      payload:`${additions[decision]} Viết khoảng ${Math.min(range.max-retained,Math.max(17,Math.min(30,range.min-retained+3)))} từ.`,
      schema:replacementSchema,maxTokens:140,temperature:.5,
     },
     accept(value:unknown){
      const added=z.object({replacement:paragraph}).strict().safeParse(value);
      if(!added.success)return null;
      const parts=proseSentences(added.data.replacement);
      if(parts.length>2)return null;
      // A benefit claim after the decision adds no evidence or action.
      const firstSentence=parts[0]?.segment.trim().replace(/,\s*(?:nhằm|để) (?:đảm bảo|bảo đảm) (?:tính |độ )?chính xác[^.!?]*\.$/iu,'.');
      const main=replacement.safeParse({replacement:firstSentence});
      if(!main.success)return null;
      const text=polish(first.text+'\n\n'+[before,main.data.replacement,after].filter(Boolean).join(' '));
      const removed=first.removed+second.removed+parts.length-1;
      if(!check(text).length)return{text,removed,mixed:first.from!==second.from};
      const [readingNotes,essayPreparation]=text.split('\n\n') as [string,string];
      const from=drafts.push({readingNotes,essayPreparation})-1;
      const recovered=recover({role:1,from});
      return recovered?{...recovered,removed:recovered.removed+(recovered.mixed?0:removed)}:null;
     },
    };
   }
   return null;
  },
  stage(issues:string[]=[]):WritingStage{
   const repairHints: string[] = [];
   if (issues.some(issue => /^REPEATED_/u.test(issue))) {
    repairHints.push('Chỉ nêu mỗi thao tác một lần. Sau khi nói cách chọn theo câu hỏi của bài, chuyển sang bước đối chiếu trước khi dùng làm luận cứ.');
   }
   if (issues.some(issue => /^NOTE_SOURCE_|^NOTE_UNSPECIFIED_SOURCE/u.test(issue))) {
    repairHints.push('Chỉ đề xuất việc đọc và đối chiếu, chưa có căn cứ để nhận xét tính khách quan hay chất lượng nguồn.');
   }
   if (issues.some(issue => /^NOTE_(?:NEW_EXAMPLE|REQUIRED_COMMENT|JUDGMENT_SCOPE)/u.test(issue))) {
    repairHints.push('Thay ví dụ tự dựng bằng một thao tác ghi chú cụ thể. Người đọc có thể thêm nhận xét riêng khi hữu ích. Khi trích lại ý tác giả, phân biệt cách hiểu của mình với điều tác giả nêu.');
   }
   if (issues.some(issue => issue.startsWith('NOTE_RECORDING_SCOPE'))) {
    repairHints.push(recordingRepair);
   }
   if(issues.some(issue=>issue.startsWith('NOTE_EXCLUSIVE_ADVICE'))){
    repairHints.push('Giữ việc tách ý tác giả và nhận xét. Cho người đọc chỗ để ghi cả câu hỏi và cách hiểu còn bỏ ngỏ.');
   }
   if(issues.some(issue=>/^READING_ESSAY_(?:SCOPE|EXAMPLE):/u.test(issue))){
    repairHints.push('Đoạn cuối chỉ phát triển cách dùng các ghi chú đã chọn để lập luận. Nêu tiêu chí đưa một ý vào bài hoặc cách giới hạn nhận định theo đoạn nguồn.');
   }
   if(issues.some(issue=>/^READING_(?:LIMIT|DEFER)_CLAIM:/u.test(issue))){
    repairHints.push(evidenceDecisionsBrief);
   }
   if(issues.some(issue=>issue.startsWith('READING_NOTES_SCOPE'))){
    repairHints.push('Giữ việc chọn ghi chú cho tiểu luận ở đoạn hai. Đoạn đầu có thể nói về cách phân biệt lời trích, cách hiểu của mình hoặc điểm cần đọc lại.');
   }
   if(issues.some(issue=>issue.startsWith('NOTE_STRAY_QUESTION'))){
    repairHints.push('Kết đoạn bằng một thao tác có ích ở bước đang hướng dẫn.');
   }
   if(issues.some(issue=>issue.startsWith('DRAFT_NOTE_BENEFIT_SCOPE'))){
    repairHints.push('Bỏ câu bình luận chung nói thao tác này có ích; giữ thao tác và đối tượng cụ thể.');
   }
   return{
    name:issues.length?'revise':'write',
    system:'Viết lời hướng dẫn bằng tiếng Việt tự nhiên cho một bạn học. Mỗi trường JSON chứa một đoạn văn xuôi. Người đọc sẽ áp dụng các bước vào tài liệu và đề tài của họ. Dùng lời gợi ý về cách làm. '+endingBrief+' Bỏ lời khẳng định lợi ích và lời bảo đảm kết quả. Chỉ trả hai đoạn văn trong JSON, không kèm ví dụ về chủ đề hay nội dung của bất kỳ tài liệu nào.',
    payload:{
     request:input.request,wordRange:range,targetParagraphWords:Math.round((range.min+range.max)/4+Math.min(5,(range.max-range.min)/8)),
     lengthGoal:requiresEvidenceDecisions?`Toàn bài khoảng ${targetWords} từ. Đoạn đầu khoảng ${Math.round(targetWords*.42)} từ, đoạn sau khoảng ${Math.round(targetWords*.58)} từ. Mỗi câu chỉ nêu một ý.`:'Mỗi đoạn gần độ dài mục tiêu. Nếu còn ngắn, phát triển thêm một quyết định người đọc cần cân nhắc ở đúng bước đang nói.',
     paragraphFocus:{readingNotes:paragraphBriefs[0],essayPreparation:paragraphBriefs[1]},
     counting:'Đếm theo khoảng trắng: ghi chú là hai đơn vị, không đếm từ ghép tiếng Việt.',
     ...issues.length?{previousAttemptIssues:[...issues],previousParagraphWords,previousSentenceIssues,repairHints,
      revision:'Viết bài mới theo yêu cầu. Mỗi cách làm xuất hiện một lần. Khi cần thêm độ dài, phát triển một cách làm thiết thực còn thiếu.'}:{}
    },
    schema:{type:'object',additionalProperties:false,required:['readingNotes','essayPreparation'],properties:{readingNotes:paragraphSchema,essayPreparation:paragraphSchema}},
    maxTokens:850,temperature:.65,...issues.length?{seed:71+drafts.length*11}:{}
   };
  },
  render(value:unknown){
   const parsed=result.parse(value),text=polish(parsed.readingNotes+'\n\n'+parsed.essayPreparation);
   const paragraphs=text.split('\n\n') as [string,string];
   drafts.push({readingNotes:paragraphs[0],essayPreparation:paragraphs[1]});
   previousParagraphWords=paragraphs.map(p=>p.split(/\s+/u).length);
   previousSentenceIssues=paragraphs.flatMap((p,i)=>proseSentences(p).map(({segment},j)=>({paragraph:i+1,sentence:j+1,issues:sentenceIssues(segment,i)}))).filter(s=>s.issues.length);
   return text;
  },
  repairSingleSentence(text:string,draftIssues?:string[]){
   const paragraphs=text.split(/\n+/u).filter(p=>p.trim());
   if(paragraphs.length!==2)return null;
   const flagged=paragraphs.flatMap((p,index)=>proseSentences(p)
    .map(part=>({part,index,issues:sentenceIssues(part.segment,index)})).filter(row=>row.issues.length));
   const evidenceIssue=draftIssues?.find(issue=>issue.startsWith('READING_EVIDENCE:'));
   if(!flagged.length&&evidenceIssue){
    const part=proseSentences(paragraphs[1]!).find(item=>weakComparison.test(item.segment.trim()));
    if(part)flagged.push({part,index:1,issues:[]});
   }
   if(flagged.length!==1)return null;
   const {part,index,issues}=flagged[0]!;
   const allowedParagraphIssue=(issue:string)=>index===1&&issue.startsWith('READING_EVIDENCE:');
   if(draftIssues?.some(issue=>!issue.startsWith('WORD_RANGE:')&&!issues.includes(issue)&&!allowedParagraphIssue(issue)))return null;
   const editIssues=[...issues,...(draftIssues??[]).filter(allowedParagraphIssue)];
   const retained=paragraphs.join(' ').split(/\s+/u).length-part.segment.trim().split(/\s+/u).length;
   const wordRange={min:Math.max(1,range.min-retained),max:range.max-retained};
   if(wordRange.max<wordRange.min)return null;
   const existing=paragraphs[index]!;
   const softNoteEdit=index===0&&issues.some(issue=>/^(?:NOTE_EXCLUSIVE_ADVICE|READING_NOTES_EDITORIAL|READING_NOTES_SCOPE|READING_FRAGMENT):/u.test(issue));
   const evidenceEdit=index===1&&issues.length===0&&Boolean(evidenceIssue);
   const before=existing.slice(0,part.index),after=existing.slice(part.index+part.segment.length);
   const stage:WritingStage=softNoteEdit
    ?{
     name:'revise',
     system:'Viết một hoặc hai câu tiếng Việt cho chỗ trống trong đoạn hướng dẫn ghi chú. Chỉ trả câu văn dành cho người đọc. Nêu một việc họ có thể làm, với giọng nhẹ nhàng. Chưa có tài liệu hay đề tài cụ thể để dẫn chứng.',
     payload:`Viết khoảng ${Math.min(wordRange.max,Math.max(20,wordRange.min+5))} từ cho chỗ trống sau. Tiếp nối bằng một thao tác ở lần đọc lại: giữ câu hỏi ban đầu và ghi thêm điều vừa làm rõ, hoặc đánh dấu điều vẫn chưa chắc. Giữ các cách ghi như lựa chọn.\n\n${before}[chỗ trống]${after}`,
     schema:null,maxTokens:260,temperature:.55,
    }
    :evidenceEdit?{
     name:'revise',
     system:'Trả JSON có trường replacement chứa một câu tiếng Việt tự nhiên. Hướng dẫn đối chiếu nhận định với đoạn gốc trước khi dùng tài liệu làm luận cứ. Nhấn vào việc đoạn gốc nói gì và nhận định đi xa đến đâu.',
     payload:`Viết về lúc đã chọn được ghi chú cho luận điểm. Hướng dẫn người đọc mở lại đoạn gốc, xem nó có hỗ trợ chính nhận định đang cân nhắc hay không. Khoảng ${Math.min(wordRange.max,Math.max(wordRange.min+5,21))} từ.`,
     schema:replacementSchema,maxTokens:140,temperature:.5,
    }:{
     name:'revise',
     system:'Biên tập đúng câu được đánh dấu. Đưa hai cách diễn đạt tự nhiên, mỗi cách là một câu hoàn chỉnh. Câu mới cần tiếp nối mạch của đoạn và giữ thao tác có ích, bỏ nhận định thừa hoặc không có căn cứ. Các câu xung quanh đã có vai trò riêng. Trả JSON.',
     payload:{request:input.request,paragraphFocus:paragraphBriefs[index],sentence:part.segment.trim(),before,after,issues:editIssues,wordRange,counting:'Đếm theo khoảng trắng.'},
     schema:alternativesSchema,maxTokens:400,temperature:.55,
    };
   return{
    stage,
    retryStage:softNoteEdit?{...stage,payload:`${stage.payload}\nNói rõ người đọc có thể ghi thêm điều gì và đặt phần bổ sung ở đâu sau lần đối chiếu. Viết thành lời gợi ý có thể dùng ngay trong đoạn.`}:null,
    accept(value:unknown){
     const options=evidenceEdit?[replacement.safeParse(value).data?.replacement]:
      softNoteEdit?(typeof value==='string'?[value]:[]):alternatives.safeParse(value).data?.alternatives??[];
     for(const option of options){
      const changed=(softNoteEdit?paragraph:sentence).safeParse(option);
      if(!changed.success)continue;
      const asksForReflection=changed.data.endsWith('?')&&/hỏi (?:lại )?(?:bản thân|mình)\s*:/iu.test(changed.data);
      if(softNoteEdit&&((!changed.data.endsWith('.')&&!asksForReflection)||[...segmenter.segment(changed.data)].length>2))continue;
      const edited=[...paragraphs];
      edited[index]=before+changed.data+part.segment.slice(part.segment.trimEnd().length)+after;
      const candidate=polish(edited.join('\n\n'));
      const remainingIssues=check(candidate);
      if(!remainingIssues.length)return{ text:candidate,removed:0,mixed:false };
      if(evidenceEdit||softNoteEdit&&remainingIssues.every(issue=>issue.startsWith('WORD_RANGE:'))){
       const [readingNotes,essayPreparation]=candidate.split('\n\n') as [string,string];
       const from=drafts.push({readingNotes,essayPreparation})-1;
       if(evidenceEdit){
        const recovered=recover({role:1,from});
        if(recovered)return recovered;
       }
      }
     }
     return null;
    },
   };
  },
  rewriteMissingParagraph(){
   const first=paragraphChoices(0)[0],second=paragraphChoices(1)[0];
   if(Boolean(first)===Boolean(second))return null;
   const retained=first??second!;
   const role=first?1:0;
   const target=Math.round((range.min+range.max)/2)-retained.words;
   if(target<35)return null;
   const stage:WritingStage={
    name:'revise',
    system:'Viết một đoạn văn hướng dẫn bằng tiếng Việt, với giọng như đang trao đổi với bạn học. Chỉ trả đoạn văn. Chưa có tài liệu thật để trích dẫn, chưa có đề tài hoặc câu hỏi tiểu luận cụ thể.',
    payload:requiresEvidenceDecisions?`Viết khoảng ${target} từ, đếm theo khoảng trắng. ${paragraphBriefs[role]} Dùng lời khuyên liền mạch. Chỉ nói cách làm, không đặt câu hỏi mẫu hoặc số trang. ${role===0?'Người đọc có thể thêm nhận xét ở phần riêng.':'Bắt đầu bằng việc chọn ghi chú theo câu hỏi của tiểu luận. Kết thúc bằng quyết định chưa dùng ý thiếu căn cứ làm luận cứ.'}`:
     `Yêu cầu của bài: ${input.request}\nBạn chỉ viết đoạn ${role+1}, khoảng ${target} từ tính theo khoảng trắng. Giới hạn từ của đề áp dụng cho toàn bài sau khi ghép. ${paragraphBriefs[role]} Viết lời hướng dẫn liền mạch. ${role===0?'Có thể gọi tên các mục trên trang ghi chú.':'Nói rõ cần kiểm tra điều gì trong đoạn gốc trước khi dùng làm luận cứ.'}`,
     schema:null,maxTokens:requiresEvidenceDecisions?220:540,temperature:.55,
   };
   return{
    stage,
    accept(value:unknown){
     const generated=paragraph.safeParse(value);
     if(!generated.success)return null;
     const text=polish(role===0?generated.data+'\n\n'+retained.text:retained.text+'\n\n'+generated.data);
     if(!check(text).length)return{text,removed:retained.removed,mixed:false};
     const [readingNotes,essayPreparation]=text.split('\n\n') as [string,string];
     const from=drafts.push({readingNotes,essayPreparation})-1;
     const recovered=recover({role,from});
     if(!recovered)return null;
     return{...recovered,removed:recovered.removed+(recovered.mixed?0:retained.removed)};
    },
   };
  },
  completeShortDraft(){
   const choices=([0,1] as const).map(index=>paragraphChoices(index));
   const pairs=choices[0]!.flatMap(first=>choices[1]!.map(second=>({first,second,words:first.words+second.words})))
    .filter(pair=>pair.words<range.min)
    .sort((a,b)=>b.words-a.words||a.first.removed+a.second.removed-b.first.removed-b.second.removed);
   const pair=pairs.find(({first,second})=>check(first.text+'\n\n'+second.text).every(issue=>issue.startsWith('WORD_RANGE:')));
   if(!pair)return null;
   const {first,second,words}=pair;
   const wordRange={min:range.min-words,max:range.max-words};
   const essayAlreadyCoversUse=/dàn ý|hỗ trợ.{0,20}(?:luận điểm|lập luận)/iu.test(second.text)&&
    /(?:chỉ (?:nói|hỗ trợ) một phần|thu hẹp nhận định|phần còn thiếu|điểm thiếu)/iu.test(second.text);
   // The evidence decision is already the conclusion. Extend the reading
   // paragraph instead of adding a new topic after that conclusion.
   const addToFirst=requiresEvidenceDecisions||essayAlreadyCoversUse||
    (first.removed===second.removed?first.words<=second.words:first.removed>second.removed);
   const retained=addToFirst?second:first;
   const short=addToFirst?first:second;
   // An example label in the draft is not a prompt to supply an author's words.
   const context=requiresEvidenceDecisions
    ?proseSentences(short.text).filter(({segment})=>!/[“"'‘][^“”"'‘’\n]{0,35}(?:\.{3}|…)[”"'’]/u.test(segment)).map(({segment})=>segment).join('').trim()
    :short.text;
   const expand=wordRange.min>(requiresEvidenceDecisions?40:25);
   const paragraphRange={min:range.min-retained.words,max:range.max-retained.words};
   const deferred=/chưa (?:được )?(?:kiểm chứng|xác minh|chứng minh|chắc|rõ|hiểu)|(?:còn|chỗ|điểm) (?:bỏ ngỏ|phân vân)/iu;
   const twoActions=requiresEvidenceDecisions&&wordRange.min>22&&!expand&&noteQuestion.test(short.text);
   const scopedAddition=requiresEvidenceDecisions&&!expand;
   const targetWords=Math.min(wordRange.max,Math.max(scopedAddition?25:15,wordRange.min+6));
   const supplementContext=scopedAddition?proseSentences(context).map(({segment})=>segment.trim()).filter(s=>/điều kiện|giới hạn|đọc lại|ghi lại ý|nhận xét/iu.test(s)).slice(-2).join(' '):context;
   const guidance=requiresEvidenceDecisions
    ?(twoActions
     ?'Viết hai câu, mỗi câu một thao tác. Nêu cách ghi lại điều kiện đi kèm ý được tóm tắt. Sau đó gợi ý cách bổ sung nhận xét khi đọc lại và thay đổi cách hiểu.'
     :noteQuestion.test(short.text)
     ?'Hướng dẫn cách ghi rõ giới hạn của ý được tóm tắt nếu tài liệu có nêu điều kiện áp dụng.'
     :'Gợi ý cách ghi một câu hỏi còn bỏ ngỏ để lúc đọc lại có thể tìm đúng đoạn cần đối chiếu. Chỉ nói thao tác và mục đích, không viết câu hỏi minh họa.')
    :addToFirst
    ?(/nguyên văn|diễn giải/iu.test(short.text)
     ?'Chỉ phát triển việc cập nhật cách hiểu sau lần đọc lại. Giữ dấu vết câu hỏi hoặc cách hiểu ban đầu.'
     :'Chỉ phát triển cách phân biệt lời trích với lời diễn giải khi xem lại ghi chú.')
    :'Có thể nói cách đặt ghi chú bên cạnh luận điểm nó hỗ trợ hoặc cách xử lý trường hợp nguồn chỉ hỗ trợ một phần.';
   const newAngle=requiresEvidenceDecisions
    ?'Gợi ý cách bổ sung nhận xét khi đọc lại đoạn gốc và nhận ra cách hiểu ban đầu cần điều chỉnh. Nêu việc người đọc ghi lại cách hiểu mới bên cạnh ghi chú cũ. Chỉ nói thao tác.'
    :addToFirst
    ?'Viết về cách giữ lại điều kiện đi kèm ý của tác giả khi ghi tóm tắt.'
    :'Viết về cách xử lý hai ghi chú cùng lặp một ý trước khi đưa vào dàn ý.';
   const stage:WritingStage=expand
    ?{
     name:'revise',
     system:'Phát triển trọn đoạn đang ngắn bằng tiếng Việt. Trả đúng một đoạn lời hướng dẫn chung cho người đọc, không viết tiêu đề hay kể trải nghiệm. Chưa có tài liệu hoặc đề tài cụ thể. Không đưa nội dung nguồn, đoạn trích hay số liệu minh họa.',
     payload:`Đoạn đã có:\n${short.text}\n\nViết lại đoạn trên trong khoảng ${Math.round((paragraphRange.min+paragraphRange.max)/2)} từ (đếm theo khoảng trắng). ${paragraphBriefs[addToFirst?0:1]} ${guidance} Giữ các ý đã có và chỉ trả đoạn văn.`,
     schema:null,maxTokens:680,temperature:.6,
    }
    :{
     name:'revise',
     system:requiresEvidenceDecisions?'Hướng dẫn bạn học bằng tiếng Việt. Viết một lời khuyên cụ thể về thao tác mới. Chỉ trả câu văn hoàn chỉnh, không đưa ví dụ, lời trích, dấu ngoặc kép, câu hỏi minh họa hay số liệu. Không đánh giá lập luận của tác giả.':'Viết một hoặc hai câu hướng dẫn tiếng Việt về việc được giao. Bắt đầu bằng hành động cụ thể mà người đọc có thể làm. Nêu thao tác vừa đủ để áp dụng, bỏ lời nhắc thực hành chung và lời khẳng định lợi ích. Chưa có tài liệu để trích dẫn hay nêu ví dụ về nội dung. Chỉ trả câu mới.',
     payload:scopedAddition?guidance+' Viết khoảng '+targetWords+' từ, không nhắc lại ý đã ghi. '+(supplementContext?'Ý đã ghi: '+supplementContext:''):'Đoạn đã có:\n'+context+'\n\nCâu cần thêm: '+guidance+' Chỉ viết phần mới, khoảng '+targetWords+' từ (đếm theo khoảng trắng).',
     schema:null,maxTokens:requiresEvidenceDecisions?Math.min(120,Math.max(70,targetWords*2+10)):300,temperature:scopedAddition?.4:.6,
    };
   return {
    stage,
    retryStage:expand?null:{...stage,
     payload:`Đoạn đã có:\n${context}\n\nCâu cần thêm: ${twoActions?'Viết hai câu. Nêu cách ghi kèm giới hạn của ý tác giả khi có điều kiện và cách bổ sung nhận xét sau khi đọc lại. Không nhắc lại cách tóm tắt hay đặt câu hỏi.':newAngle} Chỉ viết phần mới, khoảng ${Math.min(wordRange.max,Math.max(16,wordRange.min+7))} từ (đếm theo khoảng trắng).`},
    missingWords:wordRange.min,
    accept(value:unknown){
     // A model can separate the two requested actions with a blank line.
     // Join only complete sentences and validate the combined paragraph.
     const lines=scopedAddition&&typeof value==='string'?value.trim().split(/\r?\n+/u).map(s=>s.trim()):[];
     const joined=lines.length===2&&lines.every(s=>s.endsWith('.'))?lines.join(' '):value;
     const addition=paragraph.safeParse(joined);
     if(!addition.success||!addition.data.endsWith('.'))return null;
     const sentences=proseSentences(addition.data);
     if(!expand&&sentences.length>2&&!scopedAddition)return null;
     if(scopedAddition&&!/ví dụ|minh họa/iu.test(input.request)&&/["“”‘’]|(?:ví dụ|chẳng hạn|như sau)\b/iu.test(addition.data))return null;
     const keepDeferred=expand&&deferred.test(short.text);
     if(keepDeferred&&!deferred.test(addition.data))return null;
     const selected=scopedAddition?sentences.slice(0,2):sentences;
     if(scopedAddition&&selected.length===2&&selected.map(s=>s.segment).join(' ').trim().split(/\s+/u).length>wordRange.max){
      const suitable=selected.find(s=>{const size=s.segment.trim().split(/\s+/u).length;return size>=wordRange.min&&size<=wordRange.max;});
      if(!suitable)return null;
      selected.splice(0,2,suitable);
     }
     const additionText=scopedAddition?selected.map(s=>s.segment.trim()).join(' '):addition.data;
     const updated=expand?additionText:short.text+' '+additionText;
     const pairText=(part:string)=>polish(addToFirst?part+'\n\n'+retained.text:retained.text+'\n\n'+part);
     const text=pairText(updated);
     const problems=check(text);
     if(!problems.length)return{text,removed:first.removed+second.removed+sentences.length-selected.length,mixed:first.from!==second.from};
     // A safe addition may still be too short. Keep it in this request's
     // candidate pool so the next edit only needs to cover the remaining gap.
     if(scopedAddition&&problems.every(issue=>issue.startsWith('WORD_RANGE:'))&&text.split(/\s+/u).length<range.min){
      const [readingNotes,essayPreparation]=text.split('\n\n') as [string,string];
      drafts.push({readingNotes,essayPreparation});
     }
     if(expand){
      const from=drafts.length;
      const [readingNotes,essayPreparation]=text.split('\n\n') as [string,string];
      drafts.push({readingNotes,essayPreparation});
      for(const part of paragraphChoices(addToFirst?0:1,paragraphRange)){
       if(part.from!==from||keepDeferred&&!deferred.test(part.text))continue;
       const checked=pairText(part.text);
       if(!check(checked).length)return{text:checked,removed:first.removed+second.removed+part.removed,mixed:first.from!==second.from};
      }
     }
     return null;
    },
   };
  },
  targeted(issues:string[]){
   const choices=([0,1] as const).map(index=>paragraphChoices(index));
   const preferredAnchor=issues.some(issue=>/^READING_(?:ESSAY_SCOPE|SELECTION|EVIDENCE|LIMIT_CLAIM|DEFER_CLAIM):/u.test(issue))?0:
    issues.some(issue=>/^(?:NOTE_EXCLUSIVE_ADVICE|REQUIRED_TOPICS|READING_NOTES_SCOPE):/u.test(issue))?1:null;
   const other=([0,1] as const).flatMap(index=>choices[index]!.map(p=>({...p,index})))
    .filter(p=>p.words<range.max-30)
    .sort((a,b)=>a.removed-b.removed||
     (preferredAnchor===null?0:Number(b.index===preferredAnchor)-Number(a.index===preferredAnchor))||
     Math.abs(a.words-(range.min+range.max)/4)-Math.abs(b.words-(range.min+range.max)/4))[0];
   if(!other)return null;
   const target=other.index===0?1:0;
   const wordRange={min:Math.max(30,range.min-other.words),max:range.max-other.words};
   return{
    stage:{name:'revise' as const,
     system:'Soạn đúng một đoạn văn xuôi tiếng Việt theo yêu cầu ở tin nhắn này. Độ dài áp dụng cho đoạn này. Mở đầu bằng lời hướng dẫn cụ thể, không dùng tiêu đề, nhãn mở đoạn, danh sách hoặc đề tài minh họa.',
     payload:`${target===0?'Đoạn hướng dẫn ghi chú khi đọc tài liệu.':'Đoạn hướng dẫn dùng ghi chú đã có để viết tiểu luận.'} Viết khoảng ${Math.round((wordRange.min+wordRange.max)/2)} từ tính theo khoảng trắng. ${paragraphBriefs[target]} ${commonWritingBrief}`,
     schema:null,maxTokens:requiresEvidenceDecisions?220:550,temperature:.6},
    accept(value:unknown){
     const repaired=paragraph.safeParse(value);
     if(!repaired.success)return null;
     drafts.push(target===0?{readingNotes:repaired.data,essayPreparation:other.text}:{readingNotes:other.text,essayPreparation:repaired.data});
      for(const candidate of paragraphChoices(target,{min:range.min-other.words,max:range.max-other.words})){
      const text=polish(target===0?candidate.text+'\n\n'+other.text:other.text+'\n\n'+candidate.text);
      if(!check(text).length)return{text,removed:candidate.removed+other.removed,mixed:true};
     }
     return null;
    }
   };
  }
 };
}
