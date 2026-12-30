import {HttpError} from '../security.js';
import {providerOutputSchema,type AssistantProvider,type ProviderInput} from './provider.js';
import {parseDirectList,inspectDirectList,normalizePlainList,normalizeEscapedList,isListTopicEcho} from './direct-writing-check.js';
import {parseReceivedRatio,formatReceivedRatio} from './quantity-reasoning.js';
import {parseExplicitRewrite,inspectExplicitRewrite} from './rewrite-check.js';
import {parseParagraphContract,inspectParagraphContract} from './direct-paragraph-check.js';
import {clarifyAmbiguousIntent} from './ambiguous-intent.js';
import {provePermissionRule,formatPermissionProof} from './permission-logic.js';
import {interpretLanguageRequest,isUnaccentedVietnameseDraft,expectsVietnameseProse} from './language-understanding.js';
import {inspectLanguageListQuality,inspectLanguageDomainQuality,languageQualityFeedback} from './language-output-quality.js';
import {inferUnverifiedScope,inferImplicitPermission,inspectLearningRewrite} from './learning-semantic-guards.js';

type Entry={field:string;value:string|null};
type Finding={id:'BULLET_COUNT'|'SENTENCE_COUNT';expected:number;actual:number|null;state:'PASS'|'FAIL'|'UNKNOWN'};
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
const numberWords:Record<string,number>={mot:1,hai:2,ba:3,bon:4,nam:5,sau:6,bay:7,tam:8,chin:9,muoi:10};
function exactCount(value:string,unit:string){
 const m=new RegExp('^(?:chi |dung )?(\\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi) '+unit+'$','u').exec(fold(value));
 if(!m)return null;const n=numberWords[m[1]!]??Number(m[1]);return n>=1&&n<=30?n:null;
}
/** Deliberately narrow structural checks. Never assert language, semantic
 * correctness, factual grounding or tone from these counters. A newer explicit
 * task instruction may supersede a remembered requirement; abstain when the
 * task mentions that dimension rather than enforcing a stale stored constraint. */
export function verifyDeclaredStructure(task:string,answer:string,entries:readonly Entry[]):Finding[]{
 const findings:Finding[]=[];const request=fold(task);
 for(const e of entries){
  if(e.value===null)continue;
  if(e.field==='định dạng'&&!/\b(?:gach dau dong|bullet|danh sach|dinh dang|bang)\b/u.test(request)){
   const n=exactCount(e.value,'gach dau dong');if(n===null)continue;
   if(/(?:^|\n)\s*(?:\x60{3}|~{3})/u.test(answer)){findings.push({id:'BULLET_COUNT',expected:n,actual:null,state:'UNKNOWN'});continue;}
   const actual=answer.split(/\r?\n/u).filter(line=>/^(?: {0,3})(?:[-*+•])\s+\S/u.test(line)).length;
   // Literal backslash-n is not an actual line break. Count rendered lines.
   findings.push({id:'BULLET_COUNT',expected:n,actual,state:actual===n?'PASS':'FAIL'});
  }else if(e.field==='độ dài'&&!/\b(?:cau|sentence|do dai|so tu|tu)\b/u.test(request)){
   const n=exactCount(e.value,'cau');if(n===null)continue;
   // Quoted speech, abbreviations/decimals and code need a semantic check.
   if(/["“”\x60]|(?:^|\n)\s*(?:[-*+•]|\d+[.)]|\|)\s|[0-9][.,][0-9]|(?<![\p{L}\p{M}\d])[A-Za-z]\./u.test(answer)||!/[.!?。！？]\s*$/u.test(answer)){
    findings.push({id:'SENTENCE_COUNT',expected:n,actual:null,state:'UNKNOWN'});continue;
   }
   const actual=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(answer)].filter(x=>x.segment.trim()).length;
   findings.push({id:'SENTENCE_COUNT',expected:n,actual,state:actual===n?'PASS':'FAIL'});
  }
 }
 return findings;
}
function feedback(findings:Finding[]){
 return findings.filter(f=>f.state==='FAIL').map(f=>f.id==='BULLET_COUNT'?'Yêu cầu đúng '+f.expected+' gạch đầu dòng nhưng có '+f.actual+' dòng hợp lệ. Hãy viết nội dung hoàn chỉnh, mỗi mục trên một dòng thật bắt đầu bằng "- ", không dùng ký tự xuống dòng đã thoát.':'Yêu cầu đúng '+f.expected+' câu nhưng bộ đếm tìm thấy '+f.actual+' câu. Hãy viết lại đúng số câu hoàn chỉnh.').join(' ');
}
function validOutput(raw:unknown){
 const output=providerOutputSchema.parse(raw);
 if(output.proposedText!==null||output.citations.length||output.sourceWarnings?.length||output.regionEdits?.length)throw new HttpError(502,'Phản hồi model không đúng phạm vi hỏi đáp.');
 return output;
}
/** One bounded repair, same abort signal; never choose a candidate that
 * regresses an earlier passing structural check. No document mutation. */
export async function generateCheckedWorkspaceAnswer(provider:AssistantProvider,input:ProviderInput,signal:AbortSignal,enabled:boolean,requireCompletedStructure=false,onProviderNotes?:(notes:string[],provenance?:'controlled-draft')=>void,onDelta?:(text:string)=>void,onResult?:(result:import('./provider.js').ProviderResult)=>void){
 if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
 const learningGuard=process.env.ASSISTANT_LEARNING_SEMANTIC_GUARD==='1'&&!provider.remote&&provider.config.name==='local'&&!input.userDeclaredConstraints&&!input.mergeGroup&&input.selectedText===undefined&&!input.regions.length&&!input.history.length&&!input.researchExample&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION';
 if(learningGuard){
  const proven=inferUnverifiedScope(input.request)??inferImplicitPermission(input.request);
  if(proven!==null)return proven;
 }
 if(process.env.ASSISTANT_PERMISSION_LOGIC==='1'&&!provider.remote&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&!input.history.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'){
  const proof=provePermissionRule(input.request);if(proof)return formatPermissionProof(proof);
 }
 if(process.env.ASSISTANT_QUANTITY_REASONING==='1'&&!provider.remote&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'){
  const ratio=parseReceivedRatio(input.request);if(ratio)return formatReceivedRatio(ratio);
 }
 if((requireCompletedStructure||process.env.ASSISTANT_AMBIGUOUS_INTENT_CHECK==='1')&&!provider.remote&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&!input.history?.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'){
  const clarification=clarifyAmbiguousIntent(input.request);if(clarification){if(requireCompletedStructure)throw new HttpError(400,clarification);return clarification;}
 }
 const generated=await provider.generate(input,signal,onDelta),first=validOutput(generated.output);
 onResult?.(generated);
 if(first.warnings.length||generated.generationMethod)onProviderNotes?.(first.warnings,generated.generationMethod?'controlled-draft':undefined);
 if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
 if(provider.remote)return first.answer;
 const languageHint=process.env.ASSISTANT_LANGUAGE_PREFIX==='1'&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&!input.history.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'?interpretLanguageRequest(input.request):null;
 // Only use the canonical writing prefix for a bounded structure parser.
 // The provider, conversation history and any repair keep the original request.
 const structureRequest=languageHint?.command==='WRITE'&&!languageHint.wholeSentence?'Viết '+languageHint.remainingText:input.request;
 if(!input.userDeclaredConstraints&&(requireCompletedStructure||process.env.ASSISTANT_DIRECT_WRITING_CHECK==='1')&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'&&!input.regions.length){
  const contract=parseDirectList(input.request)??parseDirectList(structureRequest);
  if(contract){
   const echoCheck=process.env.ASSISTANT_LIST_TOPIC_ECHO_CHECK==='1'&&!input.history.length&&!input.selectedText&&!input.mergeGroup;
   const echo=(answer:string)=>echoCheck&&isListTopicEcho(answer,structureRequest,contract);
   const accentCheck=process.env.ASSISTANT_VIETNAMESE_OUTPUT_CHECK==='1'&&expectsVietnameseProse(input.request,languageHint);
   const missingAccents=(answer:string)=>accentCheck&&isUnaccentedVietnameseDraft(answer,input.request,languageHint);
   const qualityCheck=process.env.ASSISTANT_LANGUAGE_OUTPUT_QUALITY==='1'&&languageHint?.command==='WRITE';
   const quality=(answer:string)=>qualityCheck?inspectLanguageListQuality(answer,structureRequest,contract):[];
   let qualityObserved=quality(first.answer);
   let accentObserved=missingAccents(first.answer);
   let echoObserved=echo(first.answer);
   const initial=inspectDirectList(first.answer,contract);
   if(!initial.issues.length&&!echo(first.answer)&&!missingAccents(first.answer)&&!qualityObserved.length)return first.answer;
   const normalized=normalizeEscapedList(first.answer,contract)??normalizePlainList(first.answer,contract);
   if(normalized!==null){echoObserved=echoObserved||echo(normalized);accentObserved=accentObserved||missingAccents(normalized);qualityObserved=[...new Set([...qualityObserved,...quality(normalized)])];if(!signal.aborted&&!echo(normalized)&&!missingAccents(normalized)&&!quality(normalized).length)return normalized;}
   if(!signal.aborted)try{
    const repair=validOutput((await provider.generate({...input,verificationFeedback:(input.verificationFeedback?input.verificationFeedback+' ':'')+'Viết lại đúng '+contract.count+' gạch đầu dòng thật, mỗi dòng bắt đầu bằng "- ". '+(contract.maxTokens===null?'':'Mỗi dòng tối đa '+contract.maxTokens+' đơn vị phân tách bằng khoảng trắng. ')+(contract.noIntro?'Không thêm lời dẫn hoặc kết luận. ':'')+'Giữ đúng chủ đề; không thêm dữ kiện không có căn cứ.'+(echoCheck?' Mỗi mục cần nêu một ý có nội dung riêng, không chỉ đặt tiêu đề hoặc lặp tên chủ đề.':'')+(accentCheck?' Hãy viết văn xuôi tiếng Việt đầy đủ dấu, tự nhiên, đúng chủ đề; không dịch sang ngôn ngữ khác.':'')+(qualityCheck?' Các mục phải khác nhau về nội dung. Không cam kết kỹ thuật tuyệt đối khi còn phụ thuộc điều kiện. '+languageQualityFeedback(qualityObserved):'')},signal)).output);
    const fixed=normalizeEscapedList(repair.answer,contract)??normalizePlainList(repair.answer,contract)??repair.answer;
    echoObserved=echoObserved||echo(fixed);accentObserved=accentObserved||missingAccents(fixed);qualityObserved=[...new Set([...qualityObserved,...quality(fixed)])];
    if(!signal.aborted&&!inspectDirectList(fixed,contract).issues.length&&!echo(fixed)&&!missingAccents(fixed)&&!quality(fixed).length)return fixed;
   }catch(e){if(signal.aborted)throw e;}
   if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   if(requireCompletedStructure)throw new HttpError(502,'Một nhiệm vụ chưa đáp ứng định dạng yêu cầu.');
   return first.answer+'\n\n---\nLưu ý: '+(qualityObserved.length?'AI chưa vượt qua kiểm tra nội dung hẹp: '+languageQualityFeedback(qualityObserved):accentObserved?'AI chưa đáp ứng đồng thời định dạng và yêu cầu tiếng Việt có dấu.':echoObserved?'AI chưa tạo được các ý có nội dung riêng theo yêu cầu.':'AI chưa đáp ứng được định dạng yêu cầu.');
  }
 }
 if((requireCompletedStructure||process.env.ASSISTANT_PARAGRAPH_CHECK==='1')&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'){
  const parsed=parseParagraphContract(input.request)??parseParagraphContract(structureRequest);
  // History may contain user-supplied measurements. Do not apply the
  // source-free metric check to contextual or dependent writing.
  const contract=parsed&&input.history.length?{...parsed,noInventedMetrics:undefined}:parsed;
  if(contract){
   const before=inspectParagraphContract(first.answer,contract);
   if(!before.issues.length)return first.answer;
   if(!signal.aborted)try{
    const repair=validOutput((await provider.generate({...input,verificationFeedback:(input.verificationFeedback?input.verificationFeedback+' ':'')+'Viết lại nội dung đầy đủ, đúng '+contract.count+' đoạn văn, ngăn cách bằng một dòng trống, mỗi đoạn kết thúc câu hoàn chỉnh. '+(contract.noNumbers?'Không đưa số liệu hoặc chữ số. ':'')+(contract.noInventedMetrics?'Yêu cầu không bịa số liệu và không cung cấp số đo. Chỉ mô tả phương pháp và tiêu chí định tính; không tự thêm ngưỡng số, thời gian, quy mô mẫu, phần trăm hoặc kết quả đo. ':'')+'Không thêm lời dẫn, danh sách, tiêu đề hoặc kết luận ngoài yêu cầu. Lỗi cấu trúc: '+before.issues.join(', ')+'. Giữ đúng chủ đề, không tự đặt ngưỡng hoặc bịa kết quả.'},signal)).output);
    if(!signal.aborted&&!inspectParagraphContract(repair.answer,contract).issues.length)return repair.answer;
   }catch(e){if(signal.aborted)throw e;}
   if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   if(requireCompletedStructure)throw new HttpError(502,'Một nhiệm vụ chưa đáp ứng cấu trúc đoạn văn.');
   return 'AI chưa tạo được bản soạn thảo đáp ứng đầy đủ cấu trúc yêu cầu. Bạn có thể yêu cầu viết từng đoạn riêng.';
  }
 }
 if((requireCompletedStructure||learningGuard||process.env.ASSISTANT_EXPLICIT_REWRITE_CHECK==='1')&&!input.userDeclaredConstraints&&!input.mergeGroup&&!input.selectedText&&!input.regions.length&&input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'){
  const source=parseExplicitRewrite(input.request);
  if(source!==null){
   const inspect=learningGuard?inspectLearningRewrite:inspectExplicitRewrite;
   const before=inspect(source,first.answer);
   if(!before.issues.length)return first.answer;
   if(!signal.aborted)try{
    const repair=validOutput((await provider.generate({...input,verificationFeedback:(input.verificationFeedback?input.verificationFeedback+' ':'')+'Bản viết lại chưa vượt qua kiểm tra hẹp: '+before.issues.join(', ')+'. Giữ nguyên chủ thể đã nêu, số liệu, đơn vị, điều kiện và phủ định của văn bản gốc. Tránh cụm từ chỉ đã; dùng cách diễn đạt tiếng Việt tự nhiên. Chỉ trả văn bản viết lại.'+(learningGuard?' Thực sự thay đổi cách diễn đạt bằng từ hoặc cấu trúc câu, không chỉ sao chép nguyên văn hoặc đổi dấu câu. Không thêm chủ thể mới.':'' )},signal)).output);
    if(!signal.aborted&&!inspect(source,repair.answer).issues.length)return repair.answer;
   }catch(e){if(signal.aborted)throw e;}
   if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   if(requireCompletedStructure)throw new HttpError(502,'Một nhiệm vụ viết lại chưa vượt qua kiểm tra dữ kiện.');
   return source+'\n\n---\nLưu ý: AI chưa tạo được bản viết lại vượt qua bộ kiểm tra dữ kiện và văn phong hẹp; giữ nguyên văn bản gốc để bạn xem lại.';
  }
 }
 if(process.env.ASSISTANT_LANGUAGE_OUTPUT_QUALITY==='1'&&languageHint){
  const issues=inspectLanguageDomainQuality(first.answer,input.request,languageHint);
  if(issues.length){
   if(!signal.aborted)try{
    const repair=validOutput((await provider.generate({...input,verificationFeedback:(input.verificationFeedback?input.verificationFeedback+' ':'')+languageQualityFeedback(issues)+' Giữ đúng các đối tượng, dữ kiện và câu hỏi gốc. Trả lời trực tiếp, không thêm nội dung ngoài yêu cầu.'},signal)).output);
    if(!signal.aborted&&!inspectLanguageDomainQuality(repair.answer,input.request,languageHint).length&&repair.answer.trim().length>20)return repair.answer;
   }catch(e){if(signal.aborted)throw e;}
   if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
   if(requireCompletedStructure)throw new HttpError(502,'Một nhiệm vụ chưa vượt qua kiểm tra phạm vi nội dung.');
   return first.answer+'\n\n---\nLưu ý: AI chưa xác nhận được phạm vi nội dung. '+languageQualityFeedback(issues);
  }
 }
 if(!enabled||!input.userDeclaredConstraints)return first.answer;
 const entries=input.userDeclaredConstraints.entries,before=verifyDeclaredStructure(input.request,first.answer,entries);
 const failures=before.filter(f=>f.state==='FAIL');
 if(!failures.length)return first.answer;
 let best=first.answer,remaining=failures;
 if(!signal.aborted)try{
  const second=validOutput((await provider.generate({...input,verificationFeedback:feedback(failures)+' Giữ nguyên chủ đề và các yêu cầu còn hiệu lực; không viết dàn ý thay nội dung.'},signal)).output);
  const after=verifyDeclaredStructure(input.request,second.answer,entries);
  // Unknown does not count as successful repair of a formerly failed check.
  const unresolved=after.filter(f=>f.state!=='PASS'&&before.some(b=>b.id===f.id&&b.state==='FAIL'));
  const preserved=before.filter(f=>f.state==='PASS').every(f=>after.some(a=>a.id===f.id&&a.state==='PASS'));
  const noNewFailure=after.filter(f=>f.state==='FAIL').every(f=>failures.some(b=>b.id===f.id));
  if(preserved&&noNewFailure&&unresolved.length<failures.length){best=second.answer;remaining=unresolved;}
 }catch(e){if(signal.aborted)throw e;/* keep the valid first response */}
 if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
 return remaining.length?best+'\n\n---\nLưu ý: AI chưa xác nhận được một số yêu cầu định dạng hoặc số câu; vui lòng kiểm tra lại nội dung.':best;
}
