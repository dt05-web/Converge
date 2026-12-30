import type {ChatTurn} from './history-retrieval.js';
// Narrow local recall of explicit user declarations. No persistent profiles,
// permission decisions, assistant-generated labels or implicit global rules.
const fields=['văn phong','ngôn ngữ','độ dài','định dạng','bố cục','đối tượng đọc','nguồn tham khảo','ví dụ'] as const;
type Field=typeof fields[number];
const key=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').trim().replace(/\s+/gu,' ');
const fieldPattern=fields.join('|');
const set=new RegExp('^(?:Yêu cầu về ('+fieldPattern+') của “([^”\\r\\n]{1,80})” là|(?:Đổi|Cập nhật|Sửa) yêu cầu về ('+fieldPattern+') của “([^”\\r\\n]{1,80})” thành) ([^\\r\\n]{1,320})[.]?$','iu');
const cancel=new RegExp('^(?:Hủy|Bỏ) yêu cầu về ('+fieldPattern+') của “([^”\\r\\n]{1,80})”[.]?$','iu');
const quote=(s:string)=>s.normalize('NFC').replace(/"([^"\r\n]+)"/gu,'“$1”').trim();
type Entry={field:Field;value:string|null;index:number};
export function collectExplicitConstraints(name:string,turns:readonly ChatTurn[]):Entry[]{
 const latest=new Map<Field,Entry>();
 for(const [index,t] of turns.slice(-60).entries()){
  const text=quote(t.request),c=cancel.exec(text),m=set.exec(text);
  if(c&&key(c[2]!)===key(name)){const field=key(c[1]!) as Field;latest.set(field,{field,value:null,index});}
  else if(m&&key(m[2]??m[4]!)===key(name)){
   const field=key(m[1]??m[3]!) as Field,value=m[5]!.replace(/\.$/u,'').trim();
   if(value)latest.set(field,{field,value,index});
  }
 }
 return [...latest.values()].sort((a,b)=>a.index-b.index);
}
export function recallExplicitConstraints(request:string,turns:readonly ChatTurn[]):string|null{
 const q=/^(?:Nhắc lại|Cho biết) (?:các )?yêu cầu hiện tại của “([^”\r\n]{1,80})”[.?!]?$/iu.exec(quote(request));
 if(!q)return null;
 const name=q[1]!,entries=collectExplicitConstraints(name,turns);
 if(!entries.length)return 'Tôi chưa tìm thấy yêu cầu được bạn khai báo rõ cho “'+name+'” trong lịch sử hiện có.';
 return 'Các yêu cầu được ghi nhận gần nhất cho “'+name+'”:\n'+entries.map(e=>'- '+e.field+': '+(e.value===null?'đã hủy':e.value)).join('\n');
}

// Apply only on explicit request, to a single quoted subject, in general chat.
// Never invent missing requirements or elevate stored user text to system instructions.
export function requestedConstraintApplication(request:string,turns:readonly ChatTurn[]){
 const match=/^([^\r\n]{1,1400}) theo (?:các )?yêu cầu hiện tại của “([^”\r\n]{1,80})”[.?!]?$/iu.exec(quote(request));
 if(!match||! /^(?:Hãy )?(?:Viết|Soạn|Tạo bản nháp|Lập dàn ý)\s/iu.test(match[1]!))return null;
 const subject=match[2]!,entries=collectExplicitConstraints(subject,turns);
 return {task:match[1]!,subject,entries:entries.map(({field,value})=>({field,value}))};
}
