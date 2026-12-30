import type {ProviderInput} from './provider.js';
import {sourceFreeDraftRequest,requestedWritingPlan} from './writing-contract.js';
import {neuralWritingIssues,neuralWritingNote,repeatedWritingIdeas,type WritingTransport,type WritingTrace} from './neural-writing.js';
import {generateSourceRewrite} from './source-rewrite.js';
import {z} from 'zod';
import {separatesNoteSourceAndCommentary} from './note-editorial.js';

/** Repair the model's own recommendations, never turn them into factual
 * evidence and never replace author source/history with extracted AI text. */
export async function repairModelNote(input:ProviderInput,draft:string,transport:WritingTransport,signal:AbortSignal,onTrace?:(trace:WritingTrace)=>void,otherDrafts:string[]=[]){
 if(!sourceFreeDraftRequest(input)||!/ghi chú/iu.test(input.request)||/lợi ích|hiệu quả|tác động|ảnh hưởng/iu.test(input.request))return null;
 if(!otherDrafts.length&&neuralWritingIssues(input,draft).some(issue=>/^REPEATED_|^REPETITION/u.test(issue)))return null;
 const sentences=[draft,...otherDrafts].flatMap(text=>[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(text)].map(s=>s.segment.trim()).filter(Boolean));
 const needsSeparation=/tách|phân biệt/iu.test(input.request)&&/nhận xét|ý kiến|suy nghĩ/iu.test(input.request)&&/tài liệu|nguồn/iu.test(input.request);
 const needsEssay=/chuẩn bị.{0,25}tiểu luận/iu.test(input.request);
 const essay=(s:string)=>/tiểu luận|luận điểm|lập luận|bài viết/iu.test(s);
 const priority=(s:string)=>Number(needsSeparation&&separatesNoteSourceAndCommentary(s))*2+Number(needsEssay&&essay(s));
 const eligible=(s:string)=>/[.!][”’"]?$/u.test(s)&&!/^(?:Việc này|Điều này|Cách này|Những câu hỏi này|Ví dụ|hoặc)(?=\s|:|$)/iu.test(s)&&(/nên|có thể|cần/iu.test(s)||/^(?:Hãy\s+)?(?:Ghi rõ|Ghi lại|Ghi tên|Ghi nguồn|Đặt|Chia|Phân loại|Sắp xếp|Giữ|Tách|Đối chiếu|So sánh|Kiểm tra|Cập nhật|Điều chỉnh|Liên kết|Dùng|Sử dụng)\s/iu.test(s))&&!neuralWritingIssues(input,s,true).length&&!/đã chứng minh|nghiên cứu cho thấy|kết quả cho thấy|thực nghiệm/iu.test(s)&&!(needsSeparation&&/tránh.{0,20}đánh giá cá nhân/iu.test(s)&&!/tóm tắt|trích dẫn|phần nguồn/iu.test(s));
 const proposals=[...new Set(sentences)].filter(eligible);
 const safe:string[]=[];const plan=requestedWritingPlan(input);
 const add=(items:string[])=>{for(const proposal of [...items].sort((a,b)=>priority(b)-priority(a))){if(safe.includes(proposal)||!eligible(proposal))continue;const next=[...safe,proposal].join(' ');if(safe.length>=16||next.split(/\s+/u).length>(plan?.wordRange?.max??0)||repeatedWritingIdeas(input,next).length)continue;safe.push(proposal);}};add(proposals);
 const minimum=requestedWritingPlan(input)?.wordRange?.min;
 let planning:{inputTokens:number|null;outputTokens:number|null}|null=null;
 const existingWords=safe.join(' ').split(/\s+/u).filter(Boolean).length;
 const missingGoals=()=>[...(needsSeparation&&!safe.some(separatesNoteSourceAndCommentary)?['Tách ý trong tài liệu với nhận xét cá nhân bằng phần hoặc ký hiệu riêng']:[]),...(needsEssay&&!safe.some(essay)?['Chọn và dùng ghi chú để chuẩn bị lập luận cho tiểu luận']:[])];
 if(minimum&&otherDrafts.length&&existingWords>=20&&(existingWords<minimum||missingGoals().length)){
  const count=Math.min(8,Math.max(4,Math.ceil((minimum-existingWords)/18)+2));
  const stage={name:'plan' as const,system:'Đề xuất các thao tác khác nhau còn thiếu cho bài ghi chú, đúng số lượng trong yêu cầu JSON. Ưu tiên mục bắt buộc chưa được đáp ứng. Mỗi ý là một câu khuyến nghị hoàn chỉnh khoảng 18–24 từ tách bằng khoảng trắng. Chỉ nói người viết có thể/nên làm gì với nội dung nào; không khẳng định hiệu quả, tốc độ, độ chính xác, tính năng phần mềm hoặc kết quả thực nghiệm. Không lặp những ý đã có. Trả JSON.',payload:{request:input.request,missingGoals:missingGoals(),additionalIdeas:count,existingProposals:[...safe]},schema:{type:'object',additionalProperties:false,required:['ideas'],properties:{ideas:{type:'array',minItems:count,maxItems:count,items:{type:'string',minLength:1,maxLength:1200}}}},maxTokens:900};
  const reply=await transport(stage,signal);if(signal.aborted)throw Error('ABORTED');onTrace?.({stage,reply});planning=reply;
  let ideas:string[];try{ideas=z.object({ideas:z.array(z.string().min(1).max(1200)).length(count)}).strict().parse(reply.value).ideas;}catch(error){if(!(error instanceof z.ZodError))throw error;return{result:null,calls:1,inputTokens:reply.inputTokens,outputTokens:reply.outputTokens,originalDraft:draft,issues:['MODEL_NOTE_PLAN_INVALID: Model chưa đề xuất đủ các ý hợp lệ theo cấu trúc.']};}
  safe.length=0;add([...proposals,...ideas.filter(s=>!/[\r\n]/u.test(s)&&/[.!?]$/u.test(s.trim()))]);
 }
 if(!minimum||safe.length<2||safe.length>16||safe.join(' ').split(/\s+/u).length<minimum)return planning?{result:null,calls:1,inputTokens:planning.inputTokens,outputTokens:planning.outputTokens,originalDraft:draft,issues:['MODEL_NOTE_CONTENT_SHORT: Các đề xuất hợp lệ vẫn chưa đủ nội dung; không kéo dài bằng dữ kiện mới.']}:null;
 const groups:string[][]=Array.from({length:plan!.paragraphs},()=>[]),target=safe.join(' ').split(/\s+/u).length/plan!.paragraphs;let group=0,used=0;
 for(const [i,sentence] of safe.entries()){
  if(group<groups.length-1&&groups[group]!.length&&(used>=target||safe.length-i===groups.length-group-1)){group++;used=0;}
  groups[group]!.push(sentence);used+=sentence.split(/\s+/u).length;
 }
 const baseline=groups.map(g=>g.join(' ')).join('\n\n');
 if(!neuralWritingIssues(input,baseline).length){
  const calls=planning?1:0,inputTokens=planning?.inputTokens??(planning?null:0),outputTokens=planning?.outputTokens??(planning?null:0);
  onTrace?.({stage:{name:'revise',system:'validated-model-draft-reuse',payload:{selected:safe.length},schema:null,maxTokens:0},reply:{value:{text:baseline},inputTokens:null,outputTokens:null},issues:[]});
  return{result:{output:{answer:baseline,proposedText:null,citations:[],warnings:[neuralWritingNote,'Bài viết ghép các đề xuất hợp lệ do model vừa tạo; bố cục chia theo ranh giới câu. Không dùng bài mẫu cố định, không lược nguồn tác giả.'],assumptions:[],needsVerification:true},inputTokens,outputTokens,timeToFirstTokenMs:null,writingProcess:{method:'neural-draft-edit' as const,calls,templateUsed:false as const}},calls,inputTokens,outputTokens,originalDraft:draft,issues:[]};
 }
 onTrace?.({stage:{name:'plan',system:'checked-model-recommendations',payload:{drafts:otherDrafts.length+1,selected: safe.length},schema:null,maxTokens:0},reply:{value:{text:safe.join(' ')},inputTokens:null,outputTokens:null}});
 const attempt=await generateSourceRewrite({...input,tasks:['REWRITE'],selectedText:safe.join(' ')},transport,signal,onTrace,{maxRevisions:planning?0:1,allowUnchangedModelDraft:true,validateDraft:text=>neuralWritingIssues(input,text),validateStatement:text=>neuralWritingIssues(input,text,true)});if(!attempt)return null;
 if(planning){attempt.calls++;attempt.inputTokens=attempt.inputTokens===null||planning.inputTokens===null?null:attempt.inputTokens+planning.inputTokens;attempt.outputTokens=attempt.outputTokens===null||planning.outputTokens===null?null:attempt.outputTokens+planning.outputTokens;}
 if(attempt.result){
  const issues=neuralWritingIssues(input,attempt.result.output.answer);if(issues.length)return{...attempt,result:null,issues};
  attempt.result={...attempt.result,inputTokens:attempt.inputTokens,outputTokens:attempt.outputTokens,repairAttempts:attempt.calls-1,output:{...attempt.result.output,proposedText:null,warnings:[...attempt.result.output.warnings.map(w=>w.replaceAll('câu nguồn','câu từ bản nháp AI')),'Bài viết dùng các đề xuất hợp lệ do model tạo ở những lượt nháp; model chọn bố cục và có thể giữ nguyên câu đã phù hợp. Không dùng câu AI bị loại làm bằng chứng, không lược nguồn tác giả.']},writingProcess:{method:'neural-draft-edit',calls:attempt.calls,templateUsed:false}};
 }
 return attempt;
}
