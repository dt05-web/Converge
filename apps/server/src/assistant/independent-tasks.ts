import {HttpError} from '../security.js';
import type {AssistantProvider} from './provider.js';
import {generateCheckedWorkspaceAnswer} from './constraint-verification.js';

const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
const commonVerb=/^(?:hay )?(?:giai thich|neu|cho vi du|phan biet|so sanh|viet|soan|ke|tinh|lap dan y)\b/u;
const dependencyOrDocument=/\b(?:tai lieu|ban thao|bao cao dang mo|vung chon|boi den|doan tren|doan vua|cau tren|cau vua|nhanh|hop nhat|tep|file|lich su|cau tra loi truoc|ket qua truoc|y tren|buoc truoc|muc truoc|cau (?:1|2|3|thu nhat|thu hai|thu ba)|nhiem vu (?:1|2|3|thu nhat|thu hai|thu ba)|noi dung (?:tren|ay|do|vua)|cai (?:nay|kia|ay|do)|cua no|nhu (?:truoc|tren|da noi)|ca hai|ca ba|tat ca (?:cau|nhiem vu|yeu cau)|dung chung|cung dinh dang|theo yeu cau hien tai|dua (?:tren|vao) ket qua)\b/u;
function validTask(task:string,verb:RegExp){
 const s=fold(task);
 return task.length>=5&&task.length<=700&&verb.test(s)&&!/["“”\x60]/u.test(task)&&!dependencyOrDocument.test(s);
}
// Explicitly independent tasks only. Do not separate dependent steps or
// document operations. A separate opt-in planner handles a bounded chain.
export function planIndependentTasks(request:string):string[]|null{
 const lines=request.trim().split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
 if(lines.length<3||lines.length>4||!/^(?:hay )?(?:thuc hien|tra loi) (?:hai|ba|2|3|cac) (?:nhiem vu|yeu cau|cau hoi) doc lap:$/u.test(fold(lines[0]!)))return null;
 const declared=/\b(hai|2|ba|3)\b/u.exec(fold(lines[0]!))?.[1];
 if(declared&&lines.length-1!==(['hai','2'].includes(declared)?2:3))return null;
 const result:string[]=[];
 for(const [i,line] of lines.slice(1).entries()){
  const m=/^([1-3])[.)]\s+(.{5,700})$/u.exec(line);
  if(!m||Number(m[1])!==i+1||!validTask(m[2]!,commonVerb))return null;
  result.push(m[2]!);
 }
 return new Set(result.map(fold)).size===result.length?result:null;
}
export type SequentialTaskPlan={first:string;second:string};
// Explicit two-step generation/transform chain only. No inferred dependency,
// cross-conversation lookup or document edits. The second step receives the
// entire first answer as untrusted history, never as system instructions.
export function planSequentialTasks(request:string):SequentialTaskPlan|null{
 const lines=request.trim().split(/\r?\n/u).map(s=>s.trim()).filter(Boolean);
 if(lines.length!==3||!/^(?:hay )?thuc hien (?:hai|2) nhiem vu theo thu tu:$/u.test(fold(lines[0]!)))return null;
 const first=/^1[.)]\s+(.{5,700})$/u.exec(lines[1]!)?.[1];
 const next=/^2[.)]\s+(.{5,780})$/u.exec(lines[2]!)?.[1];
 if(!first||!next||!validTask(first,commonVerb))return null;
 const comma=next.indexOf(',');
 if(comma<0||fold(next.slice(0,comma))!=='dua tren ket qua nhiem vu 1')return null;
 const second=next.slice(comma+1).trim();
 if(!validTask(second,/^(?:hay )?(?:viet|soan|tom tat|rut gon|dien dat lai|neu|lap dan y|giai thich)\b/u))return null;
 return{first,second};
}
function ensureActive(signal:AbortSignal){
 if(signal.aborted)throw new HttpError(504,'Yêu cầu AI đã hết thời gian hoặc bị hủy.');
}
function appendAnswer(answers:string[],answer:string){
 if(!answer.trim())throw new HttpError(502,'Một nhiệm vụ chưa có câu trả lời hợp lệ.');
 answers.push('**Nhiệm vụ '+(answers.length+1)+'**\n\n'+answer);
 // Keep the contract of a single answer. Do not truncate any task silently.
 if(answers.join('\n\n---\n\n').length>10000)throw new HttpError(502,'Tổng câu trả lời vượt giới hạn. Hãy yêu cầu từng nhiệm vụ ngắn hơn.');
}
export async function executeIndependentTasks(provider:AssistantProvider,tasks:string[],signal:AbortSignal){
 if(provider.remote||tasks.length<2||tasks.length>3)throw new HttpError(400,'Chưa hỗ trợ cách thực hiện độc lập này.');
 const answers:string[]=[];
 for(const task of tasks){
  ensureActive(signal);
  const answer=await generateCheckedWorkspaceAnswer(provider,{request:task,tasks:['GENERAL_QUESTION'],regions:[],history:[]},signal,false,true);
  ensureActive(signal);appendAnswer(answers,answer);
 }
 return answers.join('\n\n---\n\n');
}
export async function executeSequentialTasks(provider:AssistantProvider,plan:SequentialTaskPlan,signal:AbortSignal){
 if(provider.remote)throw new HttpError(400,'Chưa hỗ trợ chuỗi nhiệm vụ với nhà cung cấp từ xa.');
 ensureActive(signal);
 const first=await generateCheckedWorkspaceAnswer(provider,{request:plan.first,tasks:['GENERAL_QUESTION'],regions:[],history:[]},signal,false,true);
 ensureActive(signal);
 const answers:string[]=[];appendAnswer(answers,first);
 const history=[{request:plan.first,answer:first}];
 if(JSON.stringify({request:plan.second,history}).length>4200)throw new HttpError(502,'Kết quả nhiệm vụ đầu quá dài để dùng nguyên vẹn cho nhiệm vụ sau. Hãy yêu cầu kết quả ngắn hơn.');
 const second=await generateCheckedWorkspaceAnswer(provider,{request:plan.second,tasks:['GENERAL_QUESTION'],regions:[],history,verificationFeedback:'Đây là nhiệm vụ 2 của một chuỗi đã được người dùng yêu cầu rõ ràng. Sử dụng câu trả lời đầy đủ của nhiệm vụ 1 trong lịch sử làm dữ liệu đầu vào cho yêu cầu hiện tại; không tự bổ sung dữ kiện chưa được cung cấp, không lặp lại nguyên nhiệm vụ 1. Nếu đầu vào chỉ nêu kế hoạch và thực tế, chỉ trình bày những dữ kiện đó; không suy diễn nguyên nhân, thời hạn, chất lượng, độ tin cậy hoặc tính đại diện nếu chưa có bằng chứng. Không biến mục tiêu thành kết quả đã đạt.'},signal,false,true);
 ensureActive(signal);appendAnswer(answers,second);
 return answers.join('\n\n---\n\n');
}
