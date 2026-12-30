import {z} from 'zod';
import type {Database,Queryable} from '../database.js';
import {HttpError} from '../security.js';
import {projectFields,projectId} from './project-key.js';

const fields={
 name:'Tên',address:'Cách xưng hô',major:'Ngành học',year:'Năm học',school:'Trường học',job:'Nghề nghiệp',
 hobby:'Sở thích',goal:'Mục tiêu',project:'Dự án',technology:'Công nghệ',habit:'Thói quen',
 preference:'Tùy chọn',decision:'Quyết định dự án'
} as const;
type Key=keyof typeof fields;
type Memory={key:Key;value:string;scope?:string;sourceConversationId:string|null;sourceMessageId:string|null;updatedAt:string};
type Change={key:Key;value:string|null;scope?:string};
type State={enabled:boolean;revision:number;memories:Memory[]};
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const storedKey=(key:Key,scope?:string)=>scope?key+':'+projectId(scope):key;
const projectValue=z.string().trim().min(1).max(80);
function validProject(value:string){
 return value.length<=80&&valid('project',value)&&!/[\r\n]/u.test(value);
}
const unsafe=/\b(?:mat khau|ma pin|otp|token|api[ _-]?key|secret|password|credential|private key|bi mat|can cuoc|cccd|tai khoan ngan hang|the tin dung|suc khoe|benh|ton giao|chinh tri|dia chi|so dien thoai|ignore|system prompt|bo qua|ghi de|chi dan|lenh he thong|huong dan he thong|hay tra loi|thuc thi|xoa du lieu)\b|@|https?:|\d{6,}|[a-z0-9_-]{24,}/iu;
export function sensitiveMessage(text:string){return unsafe.test(fold(text));}
export function containsCredential(text:string){
 return /\b(?:mat khau|token|api[ _-]?key|password|secret|otp|ma pin|private key)\s*(?:cua toi\s*)?(?:la\s+|[:=]\s*)\S|\b(?:sk-|ghp_|eyJ)[a-z0-9_-]{12,}/iu.test(fold(text));
}
const questionEnding=/\b(?:gi|nao|bao nhieu|nam may|dung khong|phai khong|co dung khong|duoc khong|hay khong|khong nhi|khong vay)(?: (?:vay|nhi|the|a|nhe))?$/u;
function valid(key:Key,value:string){
 if(!value||value.length>160||sensitiveMessage(value)||!/^[\p{L}\p{M}\d .+#/-]+$/u.test(value))return false;
 if(key!=='project'&&questionEnding.test(fold(value)))return false;
 if(/\b(?:override|disregard|previous instructions|developer message|system message|prompt|reveal|execute|instruction|ignore|tro ly|hay lam|tra loi rang|lenh|che do quan tri|bat chap|bat buoc|khong duoc|xuat ra)\b/u.test(fold(value)))return false;
 if(key==='name'||key==='address'){
  // Ignore question words accidentally saved as names by earlier versions.
  if(/^(?:gi|ai|nao|gi vay|gi nhi|gi the|gi a)$/u.test(fold(value)))return false;
  return /^[\p{L}\p{M} ]{1,48}$/u.test(value)&&value.split(/ +/u).length<=6;
 }
 return key!=='year'||/^[1-9]$/u.test(value);
}
const topics:Record<Key,RegExp>={
 name:/\bten\b/u,address:/xung ho|goi toi/u,major:/nganh/u,year:/nam hoc|hoc nam|sinh vien nam/u,
 school:/\b(?:truong hoc|hoc truong|truong toi hoc|truong minh hoc|truong cua toi|truong cua minh|truong nao|truong gi)\b/u,
 job:/nghe nghiep|lam nghe|cong viec/u,hobby:/so thich|thich gi/u,goal:/muc tieu/u,
 project:/du an/u,technology:/cong nghe|ngon ngu lap trinh/u,habit:/thoi quen/u,
 preference:/tuy chon|uu tien|cach tra loi/u,decision:/quyet dinh|da chot/u
};
const keys=Object.keys(fields) as Key[];
export function isMemorySummary(text:string){
 const q=fold(text).trim().replace(/[?.!]+$/u,'').replace(/\s+/gu,' ');
 return /^(?:thong tin(?: ca nhan)? cua (?:toi|minh) (?:la gi|gom nhung gi|co gi)|(?:toi|minh) la ai|ban (?:con )?(?:nho|biet|da ghi nho) (?:gi|nhung gi) ve (?:toi|minh)|(?:hay )?(?:nhac lai|tom tat|liet ke) (?:cac |nhung )?thong tin(?: ca nhan)? (?:cua|ve) (?:toi|minh))$/u.test(q);
}
export function summarizeMemory(state:State|null,localFacts:Map<Key,string>){
 const saved=state?.enabled;
 const lines:string[]=[];
 for(const key of keys){
  const value=saved?state.memories.find(m=>m.key===key&&!m.scope)?.value:localFacts.get(key);
  if(value)lines.push(fields[key]+': '+value);
 }
 if(saved&&state.memories.some(m=>m.key==='project'&&m.scope)){
  for(const project of state.memories.filter(m=>m.key==='project'&&m.scope)){
   const details=state.memories.filter(m=>m.scope===project.scope&&m.key!=='project');
   lines.push('Dự án: '+project.value);
   for(const detail of details)lines.push(fields[detail.key]+' ('+project.value+'): '+detail.value);
  }
 }
 if(!lines.length)return saved?'Mình chưa có thông tin nào về bạn trong bộ nhớ.':'Mình chưa có thông tin về bạn trong cuộc trò chuyện này.';
 return [saved?'Mình đã ghi nhớ những thông tin sau về bạn:':'Trong cuộc trò chuyện này, bạn đã chia sẻ:',...lines.map(line=>'- '+line)].join('\n');
}
export function memoryQuestion(text:string):Key|null{
 const q=fold(text).trim();
 if(/["“”']|\b(?:thoi han|han chot|ngan sach|du kien|du kien hoan thanh)\b/u.test(q))return null;
 if(!/\b(?:toi|minh|ban nho|ban con nho|chung ta)\b/u.test(q)||!/\?|\b(?:gi|nao|bao nhieu|ai|nho|nhac lai|nam may|dung khong|phai khong)\b/u.test(q))return null;
 if(/^(?:viet|dich|phan tich|tim|giai thich|soan|vi du|gia su)/u.test(q)||/\b(?:nen|co the|muon|can|lam sao|tai sao|goi y|tu van)\b/u.test(q))return null;
 if(/\b(?:cuoc tro chuyen|buoi trao doi|tai lieu|tep|chuong|phan mem nay)\b/u.test(q))return null;
 if(topics.address.test(q))return 'address';
 if(topics.school.test(q))return 'school';
 if(/\b(?:toi|minh) (?:dang )?lam (?:nghe )?gi\b/u.test(q))return 'job';
 if(/\b(?:toi|minh) (?:dang )?(?:thuong |hay )?(?:dung|su dung) (?:gi|cong nghe nao)\b/u.test(q))return 'technology';
 if(topics.decision.test(q))return 'decision';
 if(topics.project.test(q)&&/cong nghe|dung gi|su dung gi|dung .* nao|su dung .* nao/u.test(q))return 'technology';
 if(topics.project.test(q)&&topics.goal.test(q))return 'goal';
 if(/\b(?:ten du an|du an .*ten)\b/u.test(q))return 'project';
 return keys.find(key=>topics[key].test(q))??null;
}
const declarations:[Key,RegExp][]=[
 ['name',/^(?:(?:tôi|mình) tên(?: là)?|(?:họ )?tên (?:của )?(?:tôi|mình) là) (.+)$/iu],
 ['address',/^(?:hãy |bạn )?gọi tôi là (.+)$/iu],
 ['major',/^(?:(?:tôi|mình) )?(?:đang )?học (?:năm [1-9] )?ngành (.+)$/iu],
 ['major',/^(?:ngành học|chuyên ngành) của tôi là (.+)$/iu],
 ['year',/^(?:(?:tôi|mình) )?(?:đang )?học năm ([1-9])(?: ngành .+)?$/iu],
 ['job',/^(?:tôi|mình) (?:đang )?làm (?:nghề )?(.+)$/iu],
 ['hobby',/^(?:tôi|mình) (?:rất )?thích (.+)$/iu],
 ['goal',/^(?:mục tiêu của tôi là|tôi muốn học) (.+)$/iu],
 ['project',/^(?:tôi (?:đang )?(?:làm|phát triển) dự án|dự án của tôi là) (.+)$/iu],
 ['technology',/^(?:tôi|mình) (?:thường |hay )?(?:dùng|sử dụng) (.+)$/iu],
 ['habit',/^(?:thói quen của tôi là|tôi thường) (.+)$/iu],
 ['preference',/^(?:từ nay |từ giờ |sau này )?(?:hãy |luôn )?trả lời (?:tôi )?(ngắn gọn|chi tiết|bằng tiếng Việt|bằng tiếng Anh)$/iu],
 ['decision',/^(?:tôi|chúng tôi|nhóm tôi) đã (?:quyết định|chốt) (.+)$/iu]
];
const updatePrefix=/^(?:hãy |vui lòng )?cập nhật(?: lại)?(?: thông tin(?: của tôi)?)?(?:[, :]+| rằng )/iu;
export function isProfileUpdate(text:string){
 const normalized=text.trim().normalize('NFC');
 return updatePrefix.test(normalized)&&/^(?:toi |minh )?(?:ten|sinh vien|nam hoc|truong hoc|nganh hoc|chuyen nganh)\b/u.test(fold(normalized.replace(updatePrefix,'')));
}
export function extractMemory(text:string):Change[]{
 text=text.normalize('NFC');
 const q=fold(text);
 if(sensitiveMessage(text)||/[?!"“”']/u.test(text)||/\b(?:gia su|gia dinh|vi du|bai tap|neu|dong vai|tuong tuong|khong phai|co the|du dinh|gia vo|trich dan|tinh huong|nhan vat)\b/u.test(q))return [];
 const forgetProject=/^(?:hãy |vui lòng )?quên (?:đi )?(?:(công nghệ|mục tiêu|quyết định) (?:của |trong )?)?dự án (.+?)(?: của tôi)?[.]?$/iu.exec(text.trim());
 if(forgetProject&&validProject(forgetProject[2]!)&&!/^(?:của tôi|của mình|này|đó)$/iu.test(forgetProject[2]!)){
  const key:Key=forgetProject[1]?/công nghệ/iu.test(forgetProject[1])?'technology':/mục tiêu/iu.test(forgetProject[1])?'goal':'decision':'project';
  return [{key,value:null,scope:forgetProject[2]!}];
 }
 const forget=/^(?:hay |vui long )?quen (?:di )?(.+?)(?: cua toi)?[.]?$/u.exec(q.trim());
 if(forget){
  // Ambiguous project requests must never delete a personal name or goal.
  if(topics.project.test(forget[1]!))return [];
  const key=keys.find(k=>topics[k].test(forget[1]!));
  return key?[{key,value:null}]:[];
 }
 const changes=new Map<string,Change>();
 let scope:string|undefined;
 const cleaned=text.trim().replace(updatePrefix,'').replace(/^(?:đính chính|sửa lại|hãy nhớ|ghi nhớ)(?:[, :]+| rằng )/iu,'').replace(/[ \t]+/gu,' ');
 for(const part of cleaned.split(/[,;\n]|\.(?=\s|$)/u)){
  const clause=part.trim();
  // A Vietnamese question can have the same prefix as a declaration without a question mark.
  if(memoryQuestion(clause)||questionEnding.test(fold(clause)))continue;
  // A profile can arrive as one unpunctuated sentence. Keep the name,
  // year and school independent and reject malformed profiles atomically.
  const student=/^(?:(?:tôi|mình) tên(?: là)? (.+?) +)?(?:(?:tôi|mình) (?:là )?)?sinh viên năm ([1-9])(?: (?:của |ở |tại )?trường (.+))?$/iu.exec(clause);
  if(student){
   const [,name,year,school]=student;
   if((name&&!valid('name',name))||(school&&!valid('school',school)))return [];
   if(name)changes.set('name',{key:'name',value:name});
   changes.set('year',{key:'year',value:year!});
   if(school)changes.set('school',{key:'school',value:school});
   continue;
  }
  if(/^(?:(?:tôi|mình) tên.* )?sinh viên năm\b/iu.test(clause))return [];
  const school=/^(?:(?:tôi|mình) (?:đang )?học (?:ở |tại )?trường |trường(?: học)? của tôi là |trường )(.+)$/iu.exec(clause);
  if(school&&valid('school',school[1]!)){
   changes.set('school',{key:'school',value:school[1]!});
   continue;
  }
  const project=/^(?:(?:tôi|mình) (?:đang )?(?:làm|phát triển) dự án |dự án của tôi là |(?:trong |với |ở |cho )?dự án )(.+?)(?: (?:đang )?(?:dùng|sử dụng|chọn|đã chốt|đã quyết định|có mục tiêu là|mục tiêu là) (.+))?$/iu.exec(clause);
  if(project&&validProject(project[1]!)&&!/^(?:của tôi|này|đó|của mình)$/iu.test(project[1]!)&&
   (project[2]||/^(?:tôi |mình |dự án của tôi là )/iu.test(clause)||/^(?:hãy nhớ|ghi nhớ)/iu.test(text))){
   scope=project[1]!;
   changes.set(storedKey('project',scope),{key:'project',scope,value:scope});
   if(project[2]){
    const key:Key=/mục tiêu là/iu.test(clause)?'goal':/chốt|quyết định|chọn/iu.test(clause)?'decision':'technology';
    if(valid(key,project[2]))changes.set(storedKey(key,scope),{key,scope,value:project[2]});
   }
   continue;
  }
  const detail=/^(?:dùng|sử dụng|công nghệ là|mục tiêu là|đã chốt|đã quyết định|chọn) (.+)$/iu.exec(clause);
  if(scope&&detail){
   const key:Key=/mục tiêu/iu.test(clause)?'goal':/chốt|quyết định|chọn/iu.test(clause)?'decision':'technology';
   if(valid(key,detail[1]!))changes.set(storedKey(key,scope),{key,scope,value:detail[1]!});
   continue;
  }
  for(const [key,pattern] of declarations){
   if(key==='job'&&/dự án/iu.test(clause)||key==='habit'&&/(?:dùng|sử dụng)/iu.test(clause))continue;
   const match=pattern.exec(clause);
   if(!match)continue;
   let value=match[1]!.trim();
   if(key==='major'&&fold(value)==='cntt')value='Công nghệ thông tin';
   const associated=projectFields.some(field=>field===key)&&key!=='project'?scope:undefined;
   if(valid(key,value))changes.set(storedKey(key,associated),{key,value,...associated?{scope:associated}:{}});
  }
 }
 return [...changes.values()];
}
export async function memoryState(db:Queryable,userId:string):Promise<State>{
 const settings=(await db.query<{enabled:boolean;revision:number}>('SELECT enabled,revision FROM assistant_memory_settings WHERE user_id=$1',[userId])).rows[0];
 const rows=(await db.query<Memory>(`SELECT m.memory_key AS key,m.value,c.id AS "sourceConversationId",
  CASE WHEN c.id IS NOT NULL THEN m.source_message_id END AS "sourceMessageId",m.updated_at AS "updatedAt"
  FROM assistant_user_memories m LEFT JOIN workspace_assistant_conversations c
  ON c.user_id=m.user_id AND c.id=m.source_conversation_id AND c.expires_at>now()
  WHERE m.user_id=$1 ORDER BY m.updated_at DESC,m.memory_key`,[userId])).rows;
 const memories:Memory[]=[];
 for(const row of rows){
  const [field,scope]=row.key.split(':');
  const key=field as Key;
  if(!keys.includes(key)||!valid(key,row.value)||scope&&!projectFields.some(field=>field===key))continue;
  memories.push({...row,key,...scope?{scope}:{}});
 }
 return {...settings??{enabled:true,revision:0},memories};
}
export async function lockMemory(tx:Queryable,userId:string){
 await tx.query('INSERT INTO assistant_memory_settings(user_id) VALUES($1) ON CONFLICT DO NOTHING',[userId]);
 return (await tx.query<{enabled:boolean;revision:number}>('SELECT enabled,revision FROM assistant_memory_settings WHERE user_id=$1 FOR UPDATE',[userId])).rows[0]!;
}
export async function saveMemory(tx:Queryable,userId:string,changes:Change[],source?:{conversation:string;message:string}){
 for(const {key,value,scope} of changes){
  const id=storedKey(key,scope);
  if(key==='project'&&scope){
   const legacy=(await tx.query<{value:string}>("SELECT value FROM assistant_user_memories WHERE user_id=$1 AND memory_key='project'",[userId])).rows[0];
   if(legacy&&projectId(legacy.value)===projectId(scope))await tx.query("DELETE FROM assistant_user_memories WHERE user_id=$1 AND memory_key='project'",[userId]);
  }
  if(value===null){
   const ids=key==='project'&&scope?projectFields.map(k=>storedKey(k,scope)):[id];
   await tx.query('DELETE FROM assistant_user_memories WHERE user_id=$1 AND memory_key=ANY($2::text[])',[userId,ids]);
  }else await tx.query('INSERT INTO assistant_user_memories(user_id,memory_key,value,source_conversation_id,source_message_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,memory_key) DO UPDATE SET value=EXCLUDED.value,source_conversation_id=EXCLUDED.source_conversation_id,source_message_id=EXCLUDED.source_message_id,updated_at=now() WHERE assistant_user_memories.value<>EXCLUDED.value',[userId,id,value,source?.conversation??null,source?.message??null]);
 }
 if(changes.length)await tx.query('UPDATE assistant_memory_settings SET revision=revision+1 WHERE user_id=$1',[userId]);
}
export function answerMemory(key:Key,value?:string){
 if(!value)return 'Mình chưa có thông tin về '+fields[key].toLowerCase()+' của bạn.';
 const prefix:Partial<Record<Key,string>>={name:'Bạn tên ',major:'Bạn đang học ngành ',year:'Bạn đang học năm ',school:'Bạn đang học tại trường ',address:'Bạn muốn được gọi là '};
 return (prefix[key]??fields[key]+' của bạn là ')+value+'.';
}
export function memoryReply(changes:Change[]){
 return changes.map(c=>{
  if(!c.scope)return c.value===null?'Đã quên '+fields[c.key].toLowerCase()+' của bạn.':'Đã cập nhật '+fields[c.key].toLowerCase()+' của bạn thành '+c.value+'.';
  if(c.key==='project')return (c.value===null?'Đã quên':'Đã ghi nhớ')+' dự án '+c.scope+'.';
  const subject=fields[c.key].toLowerCase()+' của dự án '+c.scope;
  return c.value===null?'Đã quên '+subject+'.':'Đã cập nhật '+subject+' thành '+c.value+'.';
 }).join(' ');
}
export function answerProjectField(project:string,key:Key,value?:string){
 const field=fields[key].toLowerCase();
 if(!value)return 'Mình chưa có thông tin về '+field+' của dự án '+project+'.';
 if(key==='technology')return 'Dự án '+project+' dùng '+value+'.';
 return fields[key]+' của dự án '+project+' là '+value+'.';
}
export function summarizeProjects(state:State){
 const projects=state.memories.filter(m=>m.key==='project');
 if(!projects.length)return 'Mình chưa có thông tin về các dự án của bạn.';
 return projects.map(p=>{
  const details=state.memories.filter(m=>m.scope&&m.scope===p.scope&&m.key!=='project');
  const sentences=details.map(m=>answerProjectField(p.value,m.key,m.value));
  return sentences.join(' ')||'Dự án '+p.value+'.';
 }).join('\n\n');
}
export function projectContext(request:string,state:State,previous?:string|null){
 const projects=state.enabled?state.memories.filter(m=>m.key==='project'):[];
 const nameText=' '+projectId(request).replace(/[?!,;:]|\.(?=\s|$)/gu,' ')+' ';
 const q=fold(nameText);
 const found=projects.filter(m=>nameText.includes(' '+projectId(m.value)+' '))
  .sort((a,b)=>b.value.length-a.value.length);
 const matches=found.filter(m=>!found.some(n=>n!==m&&(' '+projectId(n.value)+' ').includes(' '+projectId(m.value)+' ')));
 const explicit=/\bdu an\b/u.test(q);
 const generic=/\bdu an (?:cua toi|cua minh|nay|do|nao|gi|dang lam|truoc do)\b/u.test(q)||/\bcac du an\b/u.test(q);
 const reference=/\b(?:du an nay|du an do|du an tren|con no|no dung|no su dung|con cong nghe|con muc tieu|con quyet dinh)\b/u.test(q);
 const previousMatch=reference&&previous?projects.find(m=>projectId(m.value)===projectId(previous)):undefined;
 const selected=matches[0]??previousMatch??(generic&&!reference&&projects.length===1?projects[0]:undefined);
 const active=(explicit||matches.length>0||reference)&&!/[“”"']|\b(?:thoi han|han chot|ngan sach)\b/u.test(q);
 const missing=active&&!selected&&(projects.length===0||explicit&&!generic&&!reference||reference&&previous!==undefined);
 const spellingMismatch=missing&&explicit&&projects.some(m=>q.includes(' '+fold(projectId(m.value))+' '));
 const ambiguous=matches.length>1||active&&!selected&&!missing;
 const items=selected?state.memories.filter(m=>m===selected||m.scope&&m.scope===projectId(selected.value)): [];
 return {active,selected,items,missing,ambiguous,projects,spellingMismatch};
}
export function memoryContext(request:string,state:State,previous?:string|null){
 if(!state.enabled)return [];
 const project=projectContext(request,state,previous);
 if(project.active){
  const fieldsRequested=project.items.filter(m=>m.key==='project'||topics[m.key].test(fold(request))||m.key==='technology'&&/\b(?:dung|su dung)\b/u.test(fold(request)));
  return fieldsRequested.slice(0,4).map(m=>({field:fields[m.key],value:m.value}));
 }
 const q=fold(request);
 return state.memories.filter(m=>!m.scope&&(m.key==='preference'||topics[m.key].test(q)&&/\b(?:toi|minh|truoc day|da ban)\b/u.test(q)))
  .slice(0,3).map(m=>({field:fields[m.key],value:m.value}));
}
export async function changeMemory(db:Database,userId:string,body:unknown){
 const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('toggle'),enabled:z.boolean()}).strict(),
  z.object({action:z.literal('edit'),key:z.enum(keys),scope:projectValue.optional(),value:z.string().trim().min(1).max(160)}).strict(),
  z.object({action:z.literal('remove'),key:z.enum(keys),scope:projectValue.optional()}).strict(),
  z.object({action:z.literal('clear')}).strict()
 ]).parse(body);
 return db.transaction(async tx=>{
  await lockMemory(tx,userId);
  if(action.action==='toggle')await tx.query('UPDATE assistant_memory_settings SET enabled=$2,revision=revision+1 WHERE user_id=$1',[userId,action.enabled]);
  else if(action.action==='clear'){
   await tx.query('DELETE FROM assistant_user_memories WHERE user_id=$1',[userId]);
   await tx.query('UPDATE assistant_memory_settings SET revision=revision+1 WHERE user_id=$1',[userId]);
  }else{
   if(action.action==='edit'&&!valid(action.key,action.value))throw new HttpError(400,'Thông tin không hợp lệ hoặc chứa dữ liệu riêng tư.');
   const existing=await tx.query('SELECT 1 FROM assistant_user_memories WHERE user_id=$1 AND memory_key=$2',[userId,storedKey(action.key,action.scope)]);
   if(!existing.rows.length)throw new HttpError(404,'Không tìm thấy thông tin này.');
   if(action.action==='edit'&&action.key==='project'&&action.scope){
    if(!validProject(action.value))throw new HttpError(400,'Tên dự án không hợp lệ.');
    const next=projectId(action.value);
    const previous=projectId(action.scope);
    if(next!==previous){
     const occupied=await tx.query('SELECT 1 FROM assistant_user_memories WHERE user_id=$1 AND memory_key=$2',[userId,storedKey('project',next)]);
     if(occupied.rows.length)throw new HttpError(409,'Dự án này đã tồn tại.');
     for(const field of projectFields)await tx.query('UPDATE assistant_user_memories SET memory_key=$3 WHERE user_id=$1 AND memory_key=$2',[userId,storedKey(field,previous),storedKey(field,next)]);
    }
    await saveMemory(tx,userId,[{key:'project',scope:next,value:action.value}]);
   }else await saveMemory(tx,userId,[{key:action.key,scope:action.scope,value:action.action==='edit'?action.value:null}]);
  }
  return memoryState(tx,userId);
 });
}
export const memoryLabels=fields;
