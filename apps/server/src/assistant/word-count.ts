import {requestedWordCheck} from '@converge/shared';
import type {ProviderInput,ProviderResult} from './provider.js';

import {validateChatAnswer} from './chat-validation.js';

export const MAX_PROSE_WORDS=2000;
const count=(text:string)=>text.trim().split(/\s+/u).filter(Boolean).length;
const completeSentences=(text:string)=>text.trim().match(/^[\s\S]*[.!?…](?:[”"')])?(?=\s|$)/u)?.[0]??'';

/** A model can overshoot by an entire sentence. Keep only finished sentences
 * within the remaining budget. A short tail gets a new, bounded generation. */
function fittingPart(text:string,remaining:number,reserve=0){
 const complete=completeSentences(text);
 const wordsInPart=count(complete);
 if(wordsInPart===remaining||wordsInPart<=remaining-reserve)return complete;
 const words=complete.matchAll(/\S+/gu);
 let end=0;
 for(let i=0;i<remaining-reserve;i++){
  const token=words.next().value!;
  end=token.index+token[0].length;
 }
 const prefix=complete.slice(0,end);
 return completeSentences(prefix);
}

function contradictsLastPosture(previous:string,ending:string){
 const last=previous.trim().split(/(?<=[.!?…])\s+/u).at(-1)??'';
 const posture=/(?:^|\s)([\p{L}]+)(?: nhỏ| lớn)? (?:đang )?(nằm|đứng|ngồi)(?=\s|[,.])/iu.exec(last);
 const continuation=/^([\p{L}]+)(?: nhỏ| lớn)? vẫn (nằm|đứng|ngồi)(?=\s|[,.])/iu.exec(ending);
 return Boolean(posture&&continuation&&posture[1]!.toLowerCase()===continuation[1]!.toLowerCase()&&posture[2]!==continuation[2]);
}

function repeatsPassage(previous:string,line:string){
 const recent=' '+previous.toLowerCase().replace(/[^\p{L}\p{M}\d]+/gu,' ')+' ';
 const words=line.toLowerCase().match(/[\p{L}\p{M}\d]+/gu)??[];
 if(words.length>=4&&words.length<8)return recent.includes(' '+words.join(' ')+' ');
 return words.some((_,i)=>i+8<=words.length&&recent.includes(' '+words.slice(i,i+8).join(' ')+' '));
}

function overusedPhrases(previous:string){
 const words=previous.toLowerCase().match(/[\p{L}\p{M}]+/gu)??[];
 const counts=new Map<string,number>();
 for(let i=0;i+2<words.length;i++){
  const phrase=words.slice(i,i+3).join(' ');
  counts.set(phrase,(counts.get(phrase)??0)+1);
 }
 return [...counts].filter(([,times])=>times>=4).sort((a,b)=>b[1]-a[1]).slice(0,3).map(([phrase])=>phrase);
}

const brokenProse=/<\/?(?:tool_call|think|\|im_[^>]+)>|\p{Script=Latin}\p{Script=Han}|\p{Script=Han}\p{Script=Latin}|(?<!\p{Script=Han})\p{Script=Han}(?!\p{Script=Han})/iu;

function chooseEnding(text:string,remaining:number,previous:string){
 const options=text.split(/\n+/u).map(line=>completeSentences(line.trim().replace(/^(?:[-•]|\d+[.)])\s+/u,'')))
  .filter(line=>line&&completeSentences(line)===line&&!previous.includes(line)&&!repeatsPassage(previous.slice(-1400),line)&&!contradictsLastPosture(previous,line)&&!/\b(\p{L}+)(?:\s+\1){2,}/iu.test(line));
 const fitting=options.filter(line=>count(line)<=remaining).sort((a,b)=>count(b)-count(a));
 const closest=options.sort((a,b)=>Math.abs(count(a)-remaining)-Math.abs(count(b)-remaining))[0];
 return {best:fitting[0]??'',closest};
}

// A local edit is valid only at a unique word boundary in the model's draft.
// The edited phrase and its position both come from the model.
function editEndingPhrase(text:string,draft:string,remaining:number){
 const difference=remaining-count(draft);
 for(const line of text.split(/\n+/u)){
  const [anchor,phrase,extra]=line.split('|').map(s=>s.trim());
  if(!anchor||extra!==undefined)continue;
  const start=draft.indexOf(anchor);
  const end=start+anchor.length;
  if(start<0||start!==draft.lastIndexOf(anchor)||start>0&&!/\s/u.test(draft[start-1]!)||!/[\s,]/u.test(draft[end]??''))continue;
  if(difference<0){
   if(phrase||start===0||count(anchor)!==-difference||!/^[\p{L}\p{M} ]+$/u.test(anchor))continue;
   const candidate=draft.slice(0,start).trimEnd()+draft.slice(end);
   if(count(candidate)===remaining)return candidate;
   continue;
  }
  if(!phrase||count(phrase)!==difference||/[^\p{L}\p{M} ]/u.test(phrase))continue;
  if(draft.toLowerCase().includes(phrase.toLowerCase()))continue;
  const candidate=draft.slice(0,end)+' '+phrase+draft.slice(end);
  if(count(candidate)===remaining)return candidate;
 }
 return '';
}

function topicTerms(request:string){
 const folded=request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
 const topic=folded.match(/\b(?:ve|chu de|mo ta|ta|about|on|describing)\s+(.+?)(?:\s+(?:dai |khoang |dung )?\d[\d.,]* tu[.!?]?$|$)/u)?.[1];
 if(!topic)return [];
 return topic.split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>1&&!['con','cai','mot','nhung','cac','the','an','of','and','in','to','for','la','va','cua','trong'].includes(word)).slice(0,5);
}

function mentionsTopic(text:string,terms:string[]){
 if(!terms.length)return true;
 const tokens=new Set(text.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().split(/[^\p{L}\p{N}]+/u));
 return terms.some(term=>tokens.has(term));
}

function topicInOpening(outline:string,terms:string[]){
 const opening=outline.split(/\n+/u).findIndex(line=>/^\s*2[.)]/u.test(line));
 const introduction=opening<0?outline:outline.split(/\n+/u).slice(0,opening).join(' ');
 return mentionsTopic(introduction,terms);
}

/** Group generated variants by sentence position. A choice always consists of
 * complete model sentences from the same scene, in the original order. */
function closingParagraphs(raw:string,previous:string,remaining:number,terms:string[]){
 const groups=[[],[],[]] as string[][];
 let choices:string[]|undefined;
 for(const line of raw.split(/\n+/u)){
  const match=/^([ABC])(?:\d+)?[.:)\s-]+(.*)$/iu.exec(line.trim());
  if(match)choices=groups[match[1]!.toUpperCase().charCodeAt(0)-65]!;
  if(!choices)continue;
  const sentence=(match?.[2]??line).trim();
  if(choices.length<4&&completeSentences(sentence)===sentence&&sentence&&!choices.includes(sentence))choices.push(sentence);
 }
 if(groups.some(group=>!group.length))return '';
 const options:string[]=[];
 for(const a of groups[0]!)for(const b of groups[1]!)for(const c of groups[2]!){
  if(a===b||b===c||a===c||contradictsLastPosture(previous,a)||contradictsLastPosture(a,b)||contradictsLastPosture(b,c))continue;
  const candidate=[a,b,c].join(' ');
  if(repeatsPassage(previous.slice(-1400),candidate)||repeatsPassage(a,b)||repeatsPassage(a+' '+b,c))continue;
  if(count(candidate)===remaining&&mentionsTopic(candidate,terms))return candidate;
  options.push(candidate);
 }
 const anchored=options.filter(candidate=>mentionsTopic(candidate,terms));
 return (anchored.length?anchored:options).sort((a,b)=>Math.abs(count(a)-remaining)-Math.abs(count(b)-remaining)).slice(0,5).join('\n');
}

// Only expand a shortened collocation when the same outline also contains
// one unambiguous full form. Keep user text and other words untouched.
function restoreShortenedWords(outline:string,reference=outline){
 const pairs=[...reference.matchAll(/([\p{L}\p{M}]+)(?= +([\p{L}\p{M}]+))/gu)];
 return outline.replace(/([\p{L}\p{M}]+) ([\p{L}\p{M}]{2,3})(?=[,.;]|$)/gmu,(phrase,head:string,tail:string)=>{
  const variants=new Set(pairs.filter(match=>match[1]===head&&match[2]!.startsWith(tail)&&match[2]!.length>=tail.length+2).map(match=>match[2]));
  return variants.size===1?head+' '+[...variants][0]:phrase;
 });
}

function sectionBrief(outline:string,section:number,sections:number,answer:string){
 const lines=outline.split(/\n+/u).map(line=>line.trim()).filter(Boolean);
 const numbered=lines.filter(line=>/^\d+[.)]/u.test(line));
 if(!numbered.length)return outline.slice(0,300);
 const premise=lines.slice(0,lines.indexOf(numbered[0]!)).join(' ').slice(0,300);
 if(section>=numbered.length){
  const stage=section>=sections-1?'Khép lại tình huống bằng kết quả cụ thể.':'Phát triển một tình tiết mới từ hành động cuối phần trước.';
  return [premise,stage].filter(Boolean).join('\n');
 }
 const current=numbered[Math.min(section,sections-1)]!;
 const focus=current.replace(/^\d+[.)]\s*/u,'');
 const words=focus.toLowerCase().match(/[\p{L}\p{M}]+/gu)??[];
 const recent=answer.slice(-900).toLowerCase().replace(/[^\p{L}\p{M}]+/gu,' ');
 const happened=words.some((_,i)=>i+3<=words.length&&recent.includes(words.slice(i,i+3).join(' ')));
 const step=happened?'Đã xảy ra: '+focus+'. Viết tiếp hệ quả trực tiếp, không kể lại hành động.':focus;
 return [premise,step].filter(Boolean).join('\n');
}

function continuityNotes(answer:string){
 const times=answer.match(/(?<!\p{L})(?:ban mai|sáng sớm|mỗi sáng|buổi sáng|buổi trưa|buổi chiều|chiều tà|hoàng hôn|buổi tối|nửa đêm)(?!\p{L})/giu)??[];
 const time=times.at(-1);
 const names=[...new Set([...answer.matchAll(/(?:^|[\s,])([A-ZĐ][\p{Ll}\p{M}]{1,15})(?=\s|[.,!?])/gu)]
  .filter(match=>match.index>0&&!/[.!?…]\s*$/u.test(answer.slice(0,match.index)))
  .map(match=>match[1]!))].filter(name=>answer.split(name).length>2).slice(0,3);
 return [time?'Mốc đã kể: '+time+'. Giữ thời điểm này hoặc nêu rõ khoảng thời gian đã trôi qua trước khi chuyển cảnh.':'',names.length?'Giữ nguyên tên đã dùng: '+names.join(', ')+'.':''].filter(Boolean).join(' ');
}

function recentContext(answer:string){
 const sentences=answer.split(/(?<=[.!?…])\s+/u);
 return sentences.slice(-2).join(' ').slice(-500);
}

function plannedBody(text:string,previous:string,remaining:number,reserve:number){
 const prose=text.replace(/(\*{1,2})([^*\n]+)\1/gu,'$2');
 const part=fittingPart(prose,remaining,reserve);
 const sentences=part.split(/(?<=[.!?…])(?=\s)|(?<=[.!?…][”"')])(?=\s)/u);
 let accepted='';
 for(const sentence of sentences){
  const line=sentence.trim();
  if(!line||repeatsPassage(previous+accepted,line)||contradictsLastPosture(previous+accepted,line))continue;
  if(brokenProse.test(line))continue;
  const clean=restoreShortenedWords(line,previous+accepted);
  accepted+=(accepted?sentence.slice(0,sentence.indexOf(line)):'')+clean;
 }
 return accepted;
}

// Review only unpublished sentences. Each replacement must refer to an
// existing sentence in this section and fit the remaining word budget.
function reviewScene(draft:string,previous:string,limit:number){
 const sentences=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(draft)];
 const numbered=sentences.map(({segment},i)=>String(i+1)+' | '+segment.trim()).join('\n');
 const apply=(response:string)=>{
  const edits=new Map<number,string>();
  let words=count(draft);
  for(const line of response.split(/\n+/u)){
   const match=/^(\d+)\s*\|\s*(.+)$/u.exec(line.trim());
   if(!match||edits.size>=4)continue;
   const index=Number(match[1])-1;
   const original=sentences[index]?.segment.trim();
   const change=match[2]!.trim();
   if(!original||edits.has(index)||change===original||brokenProse.test(change)||completeSentences(change)!==change||/[*#|_]/u.test(change))continue;
   if(count(change)>count(original)+8||count(change)<Math.max(3,count(original)/2))continue;
   const numericTokens=(value:string)=>value.match(/[-+]?\d[\p{L}\d]*/gu)?.join(' ')??'';
   if(numericTokens(original)!==numericTokens(change))continue;
   const revisedCount=words-count(original)+count(change);
   const others=sentences.map(({segment},i)=>i===index?'':edits.get(i)??segment.trim());
   if(revisedCount>limit||others.includes(change)||repeatsPassage(previous+' '+others.join(' '),change))continue;
   const names=original.match(/(?:^|\s)([A-ZĐ][\p{Ll}\p{M}]+)(?=\s|[.!?,])/gu)??[];
   if(names.some(name=>previous.includes(name.trim())&&!change.includes(name.trim())))continue;
   edits.set(index,change);
   words=revisedCount;
  }
  return sentences.map(({segment},index)=>edits.has(index)?segment.replace(segment.trim(),()=>edits.get(index)!):segment).join('');
 };
 return {numbered,apply};
}

export function proseWordTarget(request:string){
 const text=request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
 const match=/^(?:hay |ban co the |vui long )?(?:viet|soan|tao)(?: (?:cho|giup|ho) (?:toi|minh|em))? (?:mot )?(?:doan van|bai van|bai viet|bai luan|cau chuyen|bai bao|tieu luan|doan|bai) (?:dai |dung |khoang |tam |voi )?(\d{1,4}|\d[.,]\d{3}) tu (?:ve|noi ve|ta|mo ta|chu de|co chu de) [^;\r\n]+$/u.exec(text)
  ??/^(?:please )?(?:write|compose|draft) (?:me )?(?:(?:a|an) )?(\d{1,4}|\d,\d{3})[- ]words? (?:essay|story|article|paragraph|piece|report) (?:on|about|describing) [^;\r\n]+$/u.exec(text)
  ??/^(?:hay )?(?:viet|soan)(?: cho (?:toi|minh))? (?:mot )?(?:bai van|bai viet|doan van|bai luan) (?:ve|noi ve|ta|mo ta) [^;\r\n]+? (?:dai |khoang |dung )?(\d{1,4}|\d[.,]\d{3}) tu[.!]?$/u.exec(text);
 return match?Number(match[1]!.replace(/[.,]/u,'')):null;
}

export function proseTimeout(request:string,base:number,local:boolean){
 const target=proseWordTarget(request);
 if(!local||!target||target>MAX_PROSE_WORDS)return base;
 return Math.min(480000,Math.max(base,Math.ceil(target*210)+30000));
}

export function checkPreviousWordCount(request:string,turns:readonly {request:string;answer:string}[]){
 const goal=requestedWordCheck(request);
 if(goal===null)return null;
 const previous=turns.slice().reverse().find(turn=>requestedWordCheck(turn.request)===null);
 const english=/^(?:is|was|does|did)\b/iu.test(request.trim());
 if(!previous)return english?'Please provide the text to count.':'Bạn hãy gửi đoạn văn cần đếm từ.';
 const actual=count(previous.answer);
 if(english)return 'The previous answer contains '+actual+' words. '+(actual===goal?'It meets the target.':actual<goal?'It is '+(goal-actual)+' words short.':'It exceeds the target by '+(actual-goal)+' words.');
 const result=actual<goal?'Chưa đủ.':actual===goal?'Đủ.':'Đã vượt yêu cầu.';
 const difference=actual<goal?'thiếu '+(goal-actual):actual>goal?'dư '+(actual-goal):'đúng '+goal;
 return result+' Đoạn trước có '+actual+' từ, '+difference+' từ'+(actual===goal?'':' so với yêu cầu '+goal+' từ')+'.';
}

export async function writeCountedProse(input:ProviderInput,signal:AbortSignal,timeoutMs:number,
 generate:(part:ProviderInput,signal:AbortSignal,preview?:(text:string)=>void)=>Promise<ProviderResult>,onDelta?:(text:string)=>void,planLongArticle=false,reviewLongArticle=false):Promise<ProviderResult|null>{
 if(input.tasks.length!==1||input.tasks[0]!=='GENERAL_QUESTION'||input.regions.length||input.selectedText||input.userDeclaredConstraints||input.researchExample||input.mergeGroup)return null;
 const goal=proseWordTarget(input.request);
 if(!goal)return null;
 if(goal>MAX_PROSE_WORDS)throw Error('PROSE_LIMIT');
 const deadline=AbortSignal.timeout(Math.max(1,timeoutMs-1500));
 const bounded=AbortSignal.any([signal,deadline]);
 let answer='',inputTokens=0,outputTokens=0,calls=0,finishReason='stop';
 const warnings=new Set<string>();
 const terms=topicTerms(input.request);
 let retries=0,shortEnding='',closestEnding='';
 const planned=planLongArticle&&goal>=800;
 const review=planned&&reviewLongArticle;
 let reviews=0;
 const sections=planned?Math.ceil(goal/300):0;
 let outline='',section=0;
 if(planned){
  const plan=await generate({...input,history:[],prosePlan:true,proseWords:160,proseAttempt:0,
   verificationFeedback:'Ghi '+sections+' ý liên tiếp, đánh số 1 đến '+sections+'. Mỗi dòng tối đa 12 từ. Chỉ ghi ý chính. Nếu kể chuyện, dòng đầu ghi tên, bối cảnh và thời điểm chung. Từng ý là một hành động khác nhau. Ý sau nêu kết quả của ý trước, ý cuối giải quyết sự việc.'},bounded);
  signal.throwIfAborted();
  outline=plan.output.answer.trim().slice(0,1200);
  const entries=outline.split(/\n+/u).filter(line=>/^\s*\d+[.)]/u.test(line));
  const wrongTopic=!topicInOpening(outline,terms);
  if(wrongTopic||entries.length<sections&&entries.length>0){
   const retry=await generate({...input,history:[],prosePlan:true,proseWords:160,proseAttempt:1,proseOutline:wrongTopic?undefined:outline,
    verificationFeedback:wrongTopic?'Đọc lại đề bài. Lập dàn ý mới gồm đúng '+sections+' dòng đánh số. Dòng đầu phải ghi nguyên văn đối tượng chính trong đề. Mỗi phần tập trung vào đối tượng này. Mỗi dòng chỉ một hành động hoặc một ý mới.': 'Tóm tắt lại dàn ý trên thành '+sections+' dòng đánh số. Mỗi dòng chỉ 6 đến 10 từ. Giữ nhân vật, bối cảnh và ngôi kể. Bổ sung các ý còn thiếu. Mỗi dòng có một hành động hoặc ý mới. Chỉ trả danh sách.'},bounded);
   signal.throwIfAborted();
   const revised=retry.output.answer.trim().slice(0,1200);
   if(topicInOpening(revised,terms)&&(wrongTopic||revised.split(/\n+/u).filter(line=>/^\s*\d+[.)]/u.test(line)).length>=sections))outline=revised;
   else if(wrongTopic)outline='';
   inputTokens+=retry.inputTokens??0;
   outputTokens+=retry.outputTokens??0;
   calls++;
  }
  outline=restoreShortenedWords(outline);
  inputTokens+=plan.inputTokens??0;
  outputTokens+=plan.outputTokens??0;
  calls++;
 }
 const maxCalls=Math.max(4,Math.ceil(goal/200)+2);
 // An article that reaches the conclusion on its last ordinary call still
 // needs a chance to finish. Never extend the budget for stalled body text.
 for(let index=0;calls<12&&count(answer)<goal;index++){
  const remaining=goal-count(answer);
  const closing=remaining<=(planned?85:45)&&Boolean(answer);
  const size=planned&&!closing?Math.min(320,Math.max(40,Math.ceil((remaining-55)/Math.max(1,sections-section)))):Math.min(320,remaining);
  if(index>=maxCalls&&!(goal>=400&&closing))break;
  // Keep space for a complete conclusion when a long article overshoots.
  // The same boundary is used for the visible stream and the stored answer.
  const reserve=planned&&!closing&&remaining<=370?40:goal>=400&&!closing&&remaining<=340?12:0;
  const instruction=closing
   ?'Viết một câu kết mới, nhắc rõ chủ đề gốc, khoảng '+remaining+' từ. Chỉ viết câu kết.'+(closestEnding?' Câu gần nhất có '+count(closestEnding)+' từ. Hãy '+(count(closestEnding)>remaining?'rút gọn':'mở rộng')+' câu đó để có đúng '+remaining+' từ.':'')
   :'Viết '+size+' từ '+(answer?'tiếp nối phần trước, phát triển một ý mới bằng chi tiết cụ thể, tránh lặp lại hình ảnh hoặc ý đã dùng':'mở đầu bài viết')+'. '+(remaining<=320?'Kết thúc bài.':'Chưa kết luận.')+' Chỉ trả văn xuôi bằng ngôn ngữ được yêu cầu, không tiêu đề, không nhắc lại đề bài. Tổng bài cần '+goal+' từ. Đã viết '+count(answer)+' từ. Còn '+remaining+' từ.';
  let part:ProviderResult;
  const missingWords=remaining-count(closestEnding);
  const localEdit=closing&&goal>=400&&retries>=2&&Boolean(closestEnding)&&Math.abs(missingWords)<=12;
  let previewed='';
  const preview=(text:string)=>{
   // A token ending in "." may still be a decimal or abbreviation. Publish
   // only boundaries confirmed by a following whitespace character.
   const stable=text.match(/^[\s\S]*[.!?…](?:[”"')])?(?=\s)/u)?.[0]??'';
   const completed=planned?plannedBody(stable,answer,remaining,reserve):fittingPart(stable,remaining,reserve);
   if(!completed||count(completed)>remaining||answer.includes(completed)||!completed.startsWith(previewed))return;
   const delta=completed.slice(previewed.length);
   if(delta)onDelta?.((answer&&!previewed?' ':'')+delta);
   previewed=completed;
  };
  try{
   calls++;
   const anchored=answer&&count(answer)>850&&!mentionsTopic(answer.slice(-900),terms);
   const alternatives=closing&&goal>=400&&Boolean(closestEnding);
   const gap=remaining-count(closestEnding);
   const adjustment=gap>0?'chèn một cụm gồm đúng '+gap+' từ vào vị trí tự nhiên':'bỏ đúng '+Math.abs(gap)+' từ thừa';
   const paragraphEnding=planned&&closing&&remaining>=30&&!closestEnding;
   const feedback=paragraphEnding
    ?'Viết đoạn kết '+remaining+' từ, gồm ba câu nối tiếp nhau. Đưa ra ba cách diễn đạt cho mỗi câu, mỗi cách khoảng '+Math.round(remaining/3)+' từ. Dùng ba dòng bắt đầu bằng A: cho câu đầu, ba dòng B: cho câu giữa, ba dòng C: cho câu cuối. Mỗi dòng chỉ có một câu trọn ý. Các cách diễn đạt cùng vị trí phải thay thế được cho nhau. Câu A nhắc rõ đối tượng chính bằng danh từ trong đề. Câu B và C tiếp tục hành động vừa diễn ra, không đổi cảnh.'
    :localEdit
    ?'Câu kết: '+closestEnding+(missingWords>0?' Hãy chọn một vị trí để thêm cụm '+missingWords+' từ giúp câu tự nhiên hơn. Mỗi dòng chỉ ghi một cụm nguyên văn đứng ngay trước vị trí cần chèn, dấu |, rồi cụm mới.':' Chọn một cụm đúng '+Math.abs(missingWords)+' từ có thể bỏ mà câu vẫn trọn ý. Mỗi dòng chỉ ghi cụm cần bỏ, chép nguyên văn từ câu trên.')+' Không chép cả câu, không đánh số. Đưa ra ba phương án.'
    :alternatives
    ?'Câu kết hiện có '+count(closestEnding)+' từ: '+closestEnding+' Hãy '+adjustment+' và giữ các từ còn lại. Viết ba cách sửa khác nhau, mỗi dòng một câu hoàn chỉnh '+remaining+' từ. Đếm theo khoảng trắng, không đánh số.'
    :anchored?instruction+' Quay lại đối tượng chính trong đề bài, tránh lạc đề.':instruction;
   const continuity=goal>=400?closing?' Nối trực tiếp với cảnh cuối, giữ đúng hành động và trạng thái vừa mô tả. Tránh lặp ý hoặc chuyển sang kết luận chung chung.':' Giữ một mạch kể, dùng đại từ phù hợp với đối tượng. Mỗi đoạn phát triển một chi tiết mới. Tránh lặp hình ảnh, từ ngữ và kết luận.':'';
   const direction=planned&&!closing?'Viết khoảng '+size+' từ. '+(answer?'Kể tiếp từ kết quả của câu cuối. Nếu nhân vật thay đổi vị trí hoặc trạng thái, kể rõ bước chuyển. ':'Mở bài bằng hành động của nhân vật chính. ')+'Chỉ phát triển một ý này. Viết văn xuôi thuần, không dùng Markdown. Dùng động từ cụ thể, câu văn đời thường. Nếu có nhân vật, cho họ phản ứng qua hành động hoặc lời thoại ngắn. Tránh ví von, suy diễn và lời tổng kết.'+(anchored?' Nhắc lại đối tượng chính bằng danh từ trong đề.':''):'';
   const brief=planned?sectionBrief(outline,section,sections,answer):outline;
   const repeated=planned?overusedPhrases(answer):[];
   const variation=repeated.length?' Tránh dùng lại các cụm đã xuất hiện nhiều lần: '+repeated.join(', ')+'.':'';
   const context=planned&&!closing?recentContext(answer):answer.slice(closing?-600:-900);
   const notes=planned&&answer?continuityNotes(answer):'';
   part=await generate({...input,history:answer?[{request:input.request,answer:context}]:[],proseOutline:brief,proseWords:paragraphEnding?300:closing?size*(alternatives?5:2):size,verificationFeedback:[direction||feedback+continuity,notes,variation].filter(Boolean).join(' '),proseAttempt:index,proseEnding:closing,prosePhraseEdit:localEdit},bounded,onDelta&&!closing&&!review?preview:undefined);
  }catch(error){
   if(signal.aborted||(!answer&&!previewed))throw error;
   if(closing&&!deadline.aborted&&error instanceof Error&&['PROVIDER_EMPTY_OUTPUT','PROVIDER_INCOMPLETE','PROVIDER_OUTPUT_INVALID'].includes(error.message)&&++retries<3)continue;
   if(previewed)answer+=(answer?' ':'')+previewed;
   finishReason=deadline.aborted?'timeout':'provider_error';
   break;
  }
  signal.throwIfAborted();
  const raw=part.output.answer.trim();
  const text=localEdit?editEndingPhrase(raw,closestEnding,remaining):planned&&closing&&remaining>=30&&!closestEnding?closingParagraphs(raw,answer,remaining,terms):raw;
  if(closing&&(!text||brokenProse.test(text))){
   if(++retries>=4)break;
   continue;
  }
  try{validateChatAnswer(input.request,text);}catch(error){
   if(!answer)throw error;
   finishReason='invalid_continuation';
   break;
  }
  inputTokens+=part.inputTokens??0;
  outputTokens+=part.outputTokens??0;
  let complete=planned&&!closing?plannedBody(text,answer,remaining,reserve):fittingPart(text,remaining,reserve);
  if(closing){
   const choice=chooseEnding(text,remaining,answer);
   if(choice.closest&&(!closestEnding||Math.abs(count(choice.closest)-remaining)<Math.abs(count(closestEnding)-remaining)))closestEnding=choice.closest;
   if(count(choice.best)>count(shortEnding))shortEnding=choice.best;
   complete=count(choice.best)===remaining?choice.best:'';
   // Give an already complete paragraph a separate final sentence instead
   // of repeatedly asking for the same paragraph with a different length.
   const room=remaining-count(shortEnding);
   const canContinue=goal<400?index+1<maxCalls:planned&&retries>=1&&room<=25&&calls<12;
   if(!complete&&shortEnding&&room>=4&&canContinue){
    complete=shortEnding;
    shortEnding='';
    closestEnding='';
   }
  }
  if(review&&!closing&&complete&&reviews<sections){
   const scene=reviewScene(complete,answer,remaining-reserve);
   reviews++;
   try{
    const edited=await generate({...input,history:answer?[{request:input.request,answer:recentContext(answer)}]:[],proseReview:true,proseWords:150,proseAttempt:index,
     verificationFeedback:continuityNotes(answer)+'\nBản nháp:\n'+scene.numbered+'\n\nChỉ sửa tối đa 4 câu có lỗi rõ ràng. Ưu tiên chỗ đổi vai, nhảy thời gian, kể lại hành động hoặc dùng động từ sai. Viết giản dị, đúng nghĩa, giữ độ dài gần bản gốc. Không chép lại câu đúng. Mỗi dòng ghi số câu, dấu | và câu đã sửa. Nếu ổn, trả OK.'},bounded);
    inputTokens+=edited.inputTokens??0;
    outputTokens+=edited.outputTokens??0;
    complete=scene.apply(edited.output.answer);
   }catch(error){
    if(signal.aborted)throw error;
    warnings.add('Một phần bài viết chưa được soát lại.');
   }
  }
  if(!complete||answer.includes(complete)){
   if(++retries>=(goal>=400&&closing?4:3))break;
   continue;
  }
  if(answer.length+complete.length+1>20000)break;
  retries=0;
  if(!complete.startsWith(previewed))throw Error('PROVIDER_STREAM_ERROR');
  const addition=(answer?' ':'')+complete;
  answer+=addition;
  if(!closing)section++;
  onDelta?.(previewed?complete.slice(previewed.length):addition);
  part.output.warnings.forEach(note=>warnings.add(note));
 }
 if(!answer)throw Error('PROVIDER_INCOMPLETE');
 if(count(answer)<goal&&shortEnding&&count(answer)+count(shortEnding)<=goal){answer+=' '+shortEnding;onDelta?.(' '+shortEnding);}
 const actual=count(answer);
 if(actual>400&&!mentionsTopic(answer.slice(-1400),terms))warnings.add('Phần cuối cần được kiểm tra lại về mức độ bám sát chủ đề.');
 if(actual!==goal)warnings.add('Bản viết có '+actual+'/'+goal+' từ, '+(actual<goal?'còn thiếu '+(goal-actual):'dư '+(actual-goal))+' từ.');
 return {output:{answer,proposedText:null,citations:[],warnings:[...warnings].slice(0,20),assumptions:[],needsVerification:true},inputTokens,outputTokens,timeToFirstTokenMs:null,repairAttempts:calls+reviews-1,complete:actual===goal,finishReason:actual!==goal&&finishReason==='stop'?'word_mismatch':finishReason};
}
