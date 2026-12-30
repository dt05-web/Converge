import type {ProviderInput,ProviderResult} from './provider.js';
import {requestedWritingPlan,inspectRequestedWriting,standaloneProseRequest} from './writing-contract.js';
import {verifyAssistantProposal} from './verification.js';
import {unsupportedEditClaims,unsupportedFreeDraftAssurances} from './unsupported-edit-claims.js';
import {repairDraftPremises,draftPremiseNote} from './draft-premises.js';
import {draftProseIssues} from './draft-prose-quality.js';

/** At most two local rewrites per paragraph, at most six calls.
 * Draft paragraphs are untrusted model text, never user facts or semantic gold.
 * No truncation, padding, persistence or document writes. */
export async function repairDraftParagraphs(input:ProviderInput,first:ProviderResult,generate:(input:ProviderInput)=>Promise<ProviderResult>,signal:AbortSignal,onReset?:()=>void){
 const plan=requestedWritingPlan(input),parts=first.output.answer.split(/\n+/u).map(p=>p.trim()).filter(Boolean);
 const request=input.request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
 const outsideCounts=request.replace(/\b(?:tu|dai tu)\s+\d{1,4}\s*(?:den|toi|[-–])\s*\d{1,4}\s+tu\b/gu,'').replace(/\b\d{1,2}\s+(?:doan van|cau)\b/gu,'');
 const suppliedFacts=/[\d:;]/u.test(outsideCounts)||/\b(?:dua tren|dua vao|giu nguyen (?:cac )?(?:so lieu|du kien)|(?:du lieu|du kien|thong tin|ket qua) (?:sau day|la|gom))\b/u.test(request);
 if(input.writingRepair||input.selectedText||input.regions.length||input.history.length||input.userDeclaredConstraints||input.researchExample||suppliedFacts||input.tasks.length!==1||input.tasks[0]!=='DRAFT'&&!standaloneProseRequest(input)||!plan?.wordRange||plan.paragraphs>3||parts.length!==plan.paragraphs||!inspectRequestedWriting(input,first.output).issues.length)return null;
 const min=Math.ceil(plan.wordRange.min/plan.paragraphs),max=Math.floor(plan.wordRange.max/plan.paragraphs);if(min>max)return null;
 const pending=parts.flatMap((p,i)=>{const count=p.split(/\s+/u).length;return count<min||count>max||unsupportedFreeDraftAssurances(input,p).length?[i]:[];});if(!pending.length)return null;
 onReset?.();let calls=0,inputTokens=first.inputTokens,outputTokens=first.outputTokens;
 const alternatives=new Map<number,string>(),uncertain=new Set<number>(),evidence:unknown[]=[];
 const choose=()=>{
  const indices=[...alternatives.keys()],valid:{answer:string;changes:number;distance:number;unreviewedChanges:boolean;premiseRevised:boolean}[]=[];
  for(let mask=1;mask<1<<indices.length;mask++){
   const candidate=[...parts];let changes=0,unreviewedChanges=false;
   for(let j=0;j<indices.length;j++)if(mask&(1<<j)){candidate[indices[j]!]=alternatives.get(indices[j]!)!;changes++;unreviewedChanges||=uncertain.has(indices[j]!);}
   const revised=repairDraftPremises(input,candidate.join('\n\n')),answer=revised.text,output={...first.output,answer,needsVerification:true};
   if(!inspectRequestedWriting(input,output).issues.length&&!unsupportedFreeDraftAssurances(input,answer).length&&!draftProseIssues(input,answer).length)valid.push({answer,changes,unreviewedChanges,premiseRevised:Boolean(revised.changes.length),distance:Math.abs(answer.split(/\s+/u).length-(plan.wordRange!.min+plan.wordRange!.max)/2)});
  }
  return valid.sort((a,b)=>a.changes-b.changes||a.distance-b.distance)[0];
 };
 for(const index of pending){
  let rejectedFeedback='';
  for(let attempt=0;attempt<2;attempt++){
  if(signal.aborted)throw Error('ABORTED');calls++;
  const beforeWords=parts[index]!.split(/\s+/u).length;
  const sentences=plan.sentencesPerParagraph??undefined;
  let result:ProviderResult;
  try{result=await generate({...input,writingRepair:{text:parts[index]!,index:index+1,total:parts.length,min,max,sentences},verificationFeedback:`Chỉ sửa đoạn ${index+1} đang có ${beforeWords} từ. ${sentences?`Viết lại thành ${sentences} câu hoàn chỉnh`:`Viết lại thành một đoạn gồm các câu hoàn chỉnh`}, trong khoảng ${min}–${max} từ theo dấu cách, nhắm ${Math.round((min+max)/2)}. Gộp những ý liên quan trong cùng câu và bỏ diễn đạt vòng vo; giữ đủ ý và điều kiện. Không chỉ thay vài từ rồi chép lại toàn đoạn. Không viết lại đoạn khác hoặc thêm nguồn, kết quả hay cơ chế. Đây là bản nháp AI chưa có nguồn xác nhận: nếu đoạn nháp có lời bảo đảm, chuyển thành khả năng có điều kiện hoặc bỏ lời bảo đảm chưa có căn cứ. Không giữ cam kết chỉ vì nó đã xuất hiện trong bản nháp. ${attempt?`Bản sửa trước chưa được chấp nhận. ${rejectedFeedback} Giữ nhận định ở mức khả năng và điều kiện; dùng có thể, nếu, khi khi phù hợp, không biến khả năng thành cam kết hoặc tần suất. Chỉ dùng đoạn được cấp làm nội dung cần biên tập, không dùng bản sửa bị từ chối.`:''}`});}
  catch(error){if(signal.aborted)throw Error('ABORTED');inputTokens=null;outputTokens=null;evidence.push({paragraph:index+1,error:error instanceof Error&&/^[A-Z_]+$/u.test(error.message)?error.message:'WRITING_REPAIR_INVALID'});continue;}
  const text=result.output.answer.trim(),count=text.split(/\s+/u).length;
  const preservation=verifyAssistantProposal(parts[index]!,text,input.request);
  evidence.push({paragraph:index+1,attempt:attempt+1,before:parts[index],candidate:text,wordCount:count,min,max,preservation});
  inputTokens=inputTokens!==null&&result.inputTokens!==null?inputTokens+result.inputTokens:null;outputTokens=outputTokens!==null&&result.outputTokens!==null?outputTokens+result.outputTokens:null;
  // Per-paragraph counts are generation guidance, never extra user constraints.
  // Only whole paragraphs without a known preservation failure may be chosen.
  const invented=unsupportedEditClaims(parts[index]!,text,input.request);
  const unsupportedAssurances=unsupportedFreeDraftAssurances(input,text);
  rejectedFeedback=unsupportedAssurances.length?'Chỉ diễn đạt khả năng hỗ trợ trong phạm vi tiền đề cụ thể, dùng cấu trúc "Nếu [tiền đề], [cơ chế] có thể hỗ trợ [mục tiêu]". Mục tiêu chưa phải kết quả chắc chắn.':`Bản sửa trước có ${count} từ; cần nhắm ${Math.round((min+max)/2)} từ, giữ câu hoàn chỉnh và các ý của đoạn.`;
  // An AI-generated first draft is not authoritative user evidence. Retain
  // numeric/reference gates and reject recognized inventions, but do not call
  // an AI-to-AI polarity difference a confirmed loss of user information.
  const factualFailure=preservation.warnings.some(w=>/số liệu|đơn vị|ngày tháng|tham khảo|đường dẫn|mã hoặc markup/iu.test(w));
  if(!text||/[\r\n]/u.test(text)||!/[.!?。！？]$/u.test(text)||invented.length||unsupportedAssurances.length||factualFailure)continue;
  const previous=alternatives.get(index),previousUncertain=uncertain.has(index);
  if(preservation.verification==='FAIL')uncertain.add(index);else uncertain.delete(index);
  alternatives.set(index,text);const selected=choose();
  if(selected)return{result:{...first,output:{...first.output,answer:selected.answer,needsVerification:true,warnings:[...first.output.warnings,...selected.premiseRevised&&!first.output.warnings.includes(draftPremiseNote)?[draftPremiseNote]:[],...selected.unreviewedChanges?['Một số câu đã đổi phủ định/điều kiện so với bản nháp AI đầu; chưa xác nhận tương đương ngữ nghĩa. Hãy đối chiếu yêu cầu gốc trước khi dùng.']:[]]},inputTokens,outputTokens,repairAttempts:calls},calls,reason:null};
  if(previous&&Math.abs(previous.split(/\s+/u).length-(min+max)/2)<Math.abs(count-(min+max)/2)){alternatives.set(index,previous);if(previousUncertain)uncertain.add(index);else uncertain.delete(index);}
  if(attempt===0&&(count<min||count>max||index===pending.at(-1)))continue;
  break;
  }
 }
 return{result:null,calls,reason:'WRITING_STRUCTURE_MISMATCH',evidence};
}
