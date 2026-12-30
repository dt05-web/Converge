import type {Relation} from './semantic-structured-research.js';
// Only exact deadline-bounded assertions, explicit actor and recipient.
// "not yet" is evaluated at the same cutoff, not a global negative.
const name='[\\p{Lu}][\\p{L}\\p{M}-]*(?: [\\p{Lu}][\\p{L}\\p{M}-]*){0,3}';
const obj='(?:báo cáo|bản vẽ|hồ sơ|bản thảo|phiếu bàn giao|biên bản|tài liệu)(?: [A-Z][A-Z0-9-]{0,10})?';
const time=/^Tính đến (\d{1,2}) giờ(?: (\d{1,2}) phút)? ngày (\d{2})\/(\d{2})\/(\d{4}), (.+)\.$/u;
const active=new RegExp('^('+name+') (đã|chưa) (gửi|chuyển|bàn giao) ('+obj+') cho ('+name+')$','u');
const passive=new RegExp('^('+obj+') (đã|chưa) được ('+name+') (gửi|chuyển|bàn giao) cho ('+name+')$','iu');
const proper=new RegExp('^'+name+'$','u');
const norm=(s:string)=>s.normalize('NFC').replace(/^./u,c=>c.toLocaleLowerCase('vi'));
function parse(s:string){
 const t=time.exec(s.trim());if(!t)return null;
 const h=Number(t[1]),m=Number(t[2]??0),d=Number(t[3]),mo=Number(t[4]),y=Number(t[5]);
 const dt=new Date(Date.UTC(y,mo-1,d,h,m));
 if(h>23||m>59||y<1900||dt.getUTCDate()!==d||dt.getUTCMonth()!==mo-1||dt.getUTCFullYear()!==y)return null;
 const a=active.exec(t[6]!),b=passive.exec(t[6]!);if(!a&&!b)return null;
 const actor=a?a[1]!:b![3]!,recipient=a?a[5]!:b![5]!;
 if(!proper.test(actor)||!proper.test(recipient)||actor===recipient)return null;
 const binding=JSON.stringify([dt.toISOString(),actor,a?a[3]:b![4],norm(a?a[4]!:b![1]!),recipient]);
 return{binding,status:a?a[2]:b![2]};
}
export function compareTimedStatus(a:string,b:string):Relation|null{
 const x=parse(a),y=parse(b);if(!x||!y||x.binding!==y.binding)return null;
 return x.status===y.status?'EQUIVALENT':'CONTRADICTION';
}
