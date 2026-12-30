import type {ProviderInput,ProviderOutput} from './provider.js';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const numbers:Record<string,number>={mot:1,hai:2,ba:3,bon:4,nam:5,sau:6,bay:7,tam:8,chin:9,muoi:10};
const n=(s:string)=>numbers[s]??Number(s);
const paragraphCount=/(?:^|[.;]\s*|\bthanh\s+|\b(?:viet|soan) (?:mot )?(?:bai )?huong dan (?:gom|co)\s+)(?:(?:co|gom|viet|soan)\s+)?(?:dung\s+)?(\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+doan van\b/u;
export function standaloneProseRequest(input:ProviderInput){
 const request=fold(input.request);
 return input.tasks.length===1&&input.tasks[0]==='GENERAL_QUESTION'&&!input.selectedText&&!input.regions.length&&!input.history.length&&!input.userDeclaredConstraints&&!input.researchExample&&/^(?:hay )?(?:viet|soan|tao ban nhap)\b/u.test(request)&&!/[;:\r\n]|\b(?:roi|sau do|dong thoi|dich sang|va (?:viet|tao|lap|tom tat|dich))\b/u.test(request);
}
/** Do not introduce analytical premises into a request containing user facts. */
export function sourceFreeDraftRequest(input:ProviderInput){
 if(input.tasks.length!==1||input.tasks[0]!=='DRAFT'&&!standaloneProseRequest(input)||input.selectedText||input.regions.length||input.history.length||input.userDeclaredConstraints||input.researchExample||input.mergeGroup)return false;
 // The drafting action “đưa vào” collides with the source cue “dựa vào” after folding.
 const request=fold(input.request.normalize('NFC').replace(/(?<![\p{L}\p{M}])đưa\s+vào(?![\p{L}\p{M}])/giu,'đặt vào'));
 const outsideCounts=request.replace(/\b(?:tu|dai tu)\s+\d{1,4}\s*(?:den|toi|[-–])\s*\d{1,4}\s+tu\b/gu,'').replace(/\b\d{1,2}\s+(?:doan van|cau)\b/gu,'');
 return !/[\d:;\r\n“”"`]/u.test(outsideCounts)&&!/\b(?:dua tren|dua vao|giu nguyen|chi (?:su dung|dung)|noi dung goc|nguon da cho|cua toi|cua chung toi|converge|da do|da thu nghiem|da trien khai|da chung minh|(?:du lieu|du kien|thong tin|ket qua|van ban|nguon|cac y) (?:sau day|sau|duoi day|la|gom))\b/u.test(request);
}
export function requestedWritingPlan(input:ProviderInput){
 if(!input.tasks.some(t=>['DRAFT','REWRITE','EXPAND','SHORTEN','CONTINUE_WRITING'].includes(t))&&!standaloneProseRequest(input)||/[“”"\x60]/u.test(input.request))return null;
 const request=fold(input.request),range=/\b(?:tu|dai tu)\s+(\d{1,4})\s*(?:den|toi|[-–])\s*(\d{1,4})\s+tu\b/u.exec(request);
 const p=paragraphCount.exec(request);
 if(!p||n(p[1]!)<1||n(p[1]!)>6)return null;
 const paragraphs=n(p[1]!),min=range?Number(range[1]):null,max=range?Number(range[2]):null;
 if(range&&(!min||!max||max<min||max>650))return null;
 const each=/\bmoi doan\s+(\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+cau\b/u.exec(request);
 const target=min&&max?Math.round((min+max)/2):null;
 return{paragraphs,wordRange:min&&max?{min,max}:null,sentencesPerParagraph:each&&n(each[1]!)<=10?n(each[1]!):null,wordTargets:target?Array.from({length:paragraphs},(_,i)=>Math.floor(target/paragraphs)+Number(i<target%paragraphs)):null,counting:'whitespace-separated tokens, not Vietnamese linguistic segmentation'};
}
/** Explicit prose constraints only; no semantic, tone or factual verdict. */
export function inspectRequestedWriting(input:ProviderInput,output:ProviderOutput){
 const issues:string[]=[];
 if(!input.tasks.some(t=>['DRAFT','REWRITE','EXPAND','SHORTEN','CONTINUE_WRITING'].includes(t))&&!standaloneProseRequest(input)||/[“”"\x60]/u.test(input.request))return{issues};
 const request=fold(input.request),text=(output.proposedText??output.answer).trim(),words=text.split(/\s+/u).filter(Boolean).length;
 const range=/\b(?:tu|dai tu)\s+(\d{1,4})\s*(?:den|toi|[-–])\s*(\d{1,4})\s+tu\b/u.exec(request);
 if(range){const min=Number(range[1]),max=Number(range[2]);if(min>0&&max>=min&&max<=1500&&(words<min||words>max))issues.push(`WORD_RANGE: yêu cầu ${min}–${max} từ cách nhau bằng khoảng trắng, hiện có ${words}`);}
 const p=paragraphCount.exec(request);
 if(p){const count=n(p[1]!),paragraphs=text.split(/\n+/u).map(p=>p.trim()).filter(Boolean);if(count>0&&count<=10){
  if(paragraphs.length!==count)issues.push(`PARAGRAPH_COUNT: yêu cầu ${count} đoạn văn, hiện có ${paragraphs.length}`);
  const each=/\bmoi doan\s+(\d{1,2}|mot|hai|ba|bon|nam|sau|bay|tam|chin|muoi)\s+cau\b/u.exec(request);
  if(each&&n(each[1]!)>0&&n(each[1]!)<=10&&!/[“”"\x60]|\d[.,]\d|(?<![\p{L}\p{M}])[A-Za-z]\./u.test(text)){
   const required=n(each[1]!);for(const [i,p] of paragraphs.entries()){
    const actual=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(p)].filter(x=>x.segment.trim()).length;
    if(actual!==required||!/[.!?。！？]$/u.test(p))issues.push(`SENTENCE_COUNT: đoạn ${i+1} cần ${required} câu hoàn chỉnh, hiện có ${actual}`);
   }
  }
 }}
 return{issues};
}
