import {isStandaloneAssistantFollowup,requestedWordCheck} from '@converge/shared';
import {historyRetrievalEnabled,selectConversationHistory} from './history-retrieval.js';
import {proseWordTarget} from './word-count.js';
import type {ProviderInput,ProviderResult} from './provider.js';
import {foldChat,validateChatAnswer} from './chat-validation.js';

type Turn=ProviderInput['history'][number];

export function chatIntent(request:string){
 const text=foldChat(request);
 if(requestedWordCheck(request)!==null)return 'word-count';
 if(/^(?:hay |please )?(?:viet tiep|tiep tuc|tiep di|continue|keep writing|go on|carry on)(?:\b|$)/u.test(text))return 'continue';
 if(/^(?:hay |please )?(?:dich|translate)\b/u.test(text))return 'translate';
 if(/^(?:hay |please )?(?:tom tat|rut gon|summari[sz]e|shorten|make (?:it|this) shorter|viet (?:lai )?ngan hon)\b/u.test(text))return 'summarize';
 if(/^(?:hay |please )?(?:viet lai|rewrite|rephrase|chinh sua|revise|edit)\b/u.test(text))return 'rewrite';
 if(/\b(?:code|python|javascript|typescript|sql|chuong trinh|ma nguon|lap trinh|function|script|viet ham)\b/u.test(text))return 'code';
 if(proseWordTarget(request)||/^(?:hay |please )?(?:viet|soan|write|compose|draft|ke chuyen)\b/u.test(text))return 'write';
 if(/(?:phan tich|analy[sz]e|compare|so sanh|thong ke|statistics)/u.test(text))return 'analysis';
 if(/(?:giai thich|explain|describe|mo ta|why|tai sao|vi sao)\b/u.test(text))return 'explain';
 if(/^(?:hi|hello|chao|xin chao|cam on|thank you|thanks)\b/u.test(text))return 'chat';
 if(isStandaloneAssistantFollowup(request)||/\b(?:previous|earlier|truoc do|vua roi|cau tra loi truoc|y thu|that answer)\b/u.test(text))return 'followup';
 return /[?]|\b(?:what|who|when|where|how|la gi|bao nhieu|nhu the nao)\b/u.test(text)?'knowledge':'general';
}

export function chatHistory(request:string,turns:Turn[],remote:boolean|undefined){
 const eligible=turns.filter(t=>requestedWordCheck(t.request)===null);
 const intent=chatIntent(request);
 const budget=Math.max(0,4900-JSON.stringify({request,history:[]}).length);
 const latest=eligible.at(-1);
 if(!latest||intent==='chat'||proseWordTarget(request))return [];
 const decisions=!remote&&eligible.length>4&&['continue','followup'].includes(intent)
  ?eligible.slice(0,-4).filter(t=>/^(?:mục tiêu|yêu cầu|đã chốt|quyết định|ràng buộc|thời hạn|hạn chót|lưu ý)(?=\s|:)/iu.test(t.request)&&t.request.length<=220)
  :[];
 const dependent=['continue','translate','rewrite','summarize'].includes(intent)&&!/(?:[:：]\s*\S|["“][^"”]+["”]|\n\S)/u.test(request);
 if(dependent){
  const source={request:latest.request,answer:latest.answer};
  if(chatIntent(latest.request)==='continue'){
   let i=eligible.length-1;
   while(i>0&&chatIntent(eligible[i]!.request)==='continue')i--;
   const chain=eligible.slice(i);
   source.request=chain[0]!.request;
   source.answer=chain.map(t=>t.answer).join('\n\n');
  }
  if(intent==='continue'&&decisions.length){
   const summary=decisions.slice(-3).map(t=>t.request).join('\n');
   const combined={...source,request:summary+'\n'+source.request};
   if(JSON.stringify([combined]).length<=budget)return [combined];
  }
  if(intent==='continue'&&JSON.stringify([source]).length>budget){
   const tail=source.answer.slice(-Math.min(2200,Math.floor(budget/2)));
   return [{request:source.request.slice(0,350),answer:tail}];
  }
  if(source.answer.length>20000||JSON.stringify([source]).length>budget&&remote)throw Error('PREVIOUS_ANSWER_TOO_LONG');
  return [source];
 }
 const chosen=historyRetrievalEnabled(remote)?selectConversationHistory(request,eligible,{limit:4,budget:Math.min(3500,budget)}):eligible.slice(-4);
 // Keep a compact extract of older user decisions without summarizing model
 // replies into facts or carrying all historical text into a new prompt.
 if(decisions.length){
  const older=decisions.filter(t=>!chosen.includes(t));
  if(older.length){
   const summary=older.slice(-3).map(t=>t.request).join('\n');
   chosen.splice(0,Math.max(0,chosen.length-3));
   chosen.unshift({request:summary,answer:''});
  }
 }
 const history=chosen.map(t=>({request:t.request.slice(0,500),answer:t.answer.slice(0,1000)}));
 while(history.length&&JSON.stringify(history).length>budget)history.shift();
 return history;
}

export function tokenBudget(input:ProviderInput,local:boolean){
 if(input.regions.length||input.selectedText||input.tasks[0]!=='GENERAL_QUESTION'||input.mergeGroup)return 1200;
 const intent=chatIntent(input.request);
 if(intent==='chat')return 320;
 if(intent==='code')return local?2200:4096;
 if(['write','translate','rewrite','analysis','continue'].includes(intent))return local?1600:3000;
 return intent==='explain'?1400:1000;
}

/** Process the whole previous answer in bounded pieces. A failed translation
 * must never be persisted as a complete translation. */
export async function transformLongAnswer(input:ProviderInput,signal:AbortSignal,
 generate:(part:ProviderInput,signal:AbortSignal)=>Promise<ProviderResult>,onDelta?:(text:string)=>void){
 const source=input.history.at(-1);
 const intent=chatIntent(input.request);
 if(!source||input.history.length!==1||!['translate','rewrite','summarize'].includes(intent)||input.tasks[0]!=='GENERAL_QUESTION'||input.regions.length||input.selectedText||input.mergeGroup||input.userDeclaredConstraints||input.researchExample)return null;
 if(JSON.stringify(input.history).length+input.request.length<4500)return null;
 const parts:string[]=[];
 let rest=source.answer;
 while(rest){
  const prefix=rest.slice(0,2200);
  const end=rest.length<=2200?rest.length:Math.max(prefix.lastIndexOf('. ')+1,prefix.lastIndexOf('\n'));
  const boundary=rest.length<=2200||end>1000?end:prefix.lastIndexOf(' ');
  const size=boundary>0?boundary:prefix.length;
  parts.push(rest.slice(0,size));
  rest=rest.slice(size);
 }
 if(parts.length>12)throw Error('PREVIOUS_ANSWER_TOO_LONG');
 const output:string[]=[];
 let inputTokens=0,outputTokens=0;
 const warnings=new Set<string>();
 for(const [index,answer] of parts.entries()){
  signal.throwIfAborted();
  const part=await generate({...input,history:[{request:source.request.slice(0,350),answer}],
   verificationFeedback:'Xử lý riêng phần '+(index+1)+'/'+parts.length+' của văn bản trước theo yêu cầu. Chỉ trả nội dung của phần này, không thêm lời dẫn.'},signal);
  validateChatAnswer(input.request,part.output.answer);
  output.push(part.output.answer);
  if(output.join('\n\n').length>20000)throw Error('PROVIDER_OUTPUT_LIMIT');
  onDelta?.((index?'\n\n':'')+part.output.answer);
  inputTokens+=part.inputTokens??0;
  outputTokens+=part.outputTokens??0;
  part.output.warnings.forEach(w=>warnings.add(w));
 }
 return {output:{answer:output.join('\n\n'),proposedText:null,citations:[],warnings:[...warnings].slice(0,20),assumptions:[],needsVerification:true},inputTokens,outputTokens,timeToFirstTokenMs:null};
}

