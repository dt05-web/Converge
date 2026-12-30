import type {ChatTurn} from './history-retrieval.js';
// Scoped evidence ledger, derived from existing authorized chat turns only.
// Deliberately requires explicit user declarations, never model-generated facts.
// No persistence, global preferences, or permission/merge decisions.
const key=(s:string)=>s.normalize('NFC').trim().toLocaleLowerCase('vi').replace(/\s+/gu,' ');
const normalize=(s:string)=>s.normalize('NFC').replace(/"([^"\r\n]+)"/gu,'“$1”').trim();
const subject='“([^”\r\n]{1,80})”';
const attribute='“([^”\r\n]{1,80})”';
const declaration=new RegExp('^(Ghi nhận|Đính chính) dữ kiện '+attribute+' của '+subject+' là ([^\r\n]{1,240})[.]?$','iu');
const cancel=new RegExp('^(?:Hủy|Bỏ) dữ kiện '+attribute+' của '+subject+'[.]?$','iu');
const query=new RegExp('^(?:Nhắc lại|Cho biết) dữ kiện '+attribute+' của '+subject+'[.?!]?$','iu');
type Evidence={value:string;turn:number;request:string};
export type FactState={status:'MISSING'|'RECORDED'|'CONFLICT'|'CANCELLED';evidence:Evidence[]};
export function collectFactEvidence(name:string,field:string,turns:readonly ChatTurn[]):FactState{
 let evidence:Evidence[]=[],cancelled=false;
 for(const [turn,t] of turns.slice(-60).entries()){
  const text=normalize(t.request),removed=cancel.exec(text),declared=declaration.exec(text);
  if(removed&&key(removed[1]!)===key(field)&&key(removed[2]!)===key(name)){evidence=[];cancelled=true;continue;}
  if(!declared||key(declared[2]!)!==key(field)||key(declared[3]!)!==key(name))continue;
  const value=declared[4]!.replace(/\.$/u,'').trim();
  if(!value||/[?!]/u.test(value))continue;
  if(key(declared[1]!)==='đính chính'){evidence=[];}
  cancelled=false;
  // Do not equate spelling variants, numeric units or semantic paraphrases.
  // Exact normalized Unicode equality only, retaining the original wording.
  if(!evidence.some(e=>e.value.normalize('NFC')===value.normalize('NFC')))evidence.push({value,turn,request:t.request});
 }
 return{status:evidence.length>1?'CONFLICT':evidence.length===1?'RECORDED':cancelled?'CANCELLED':'MISSING',evidence};
}
export function recallFactEvidence(request:string,turns:readonly ChatTurn[]):string|null{
 const q=query.exec(normalize(request));if(!q)return null;
 const field=q[1]!,name=q[2]!,state=collectFactEvidence(name,field,turns);
 const label='“'+field+'” của “'+name+'”';
 if(state.status==='MISSING')return 'Chưa tìm thấy dữ kiện '+label+' được bạn khai báo rõ trong lịch sử hiện có.';
 if(state.status==='CANCELLED')return 'Bạn đã hủy dữ kiện '+label+'. Hiện không có giá trị đang được ghi nhận.';
 if(state.status==='CONFLICT')return 'Dữ kiện '+label+' chưa thống nhất. Các giá trị bạn đã ghi nhận:\n'+state.evidence.map(e=>'- '+e.value).join('\n')+'\nBạn muốn xác nhận giá trị nào? Tôi chưa tự chọn một giá trị.';
 return 'Dữ kiện '+label+' bạn đã ghi nhận: '+state.evidence[0]!.value+'.';
}
