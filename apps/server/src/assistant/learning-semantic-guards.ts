// Narrow research guard for observed self-learning failures. No open-world
// inference: accept only the grammar below; otherwise delegate or abstain.
import {provePermissionRule} from './permission-logic.js';
import {inspectExplicitRewrite} from './rewrite-check.js';
import {compareActionClaims} from './learning-claim-binding.js';
const normalize=(s:string)=>s.normalize('NFC').trim().replace(/[ \t]+/gu,' ');
const sentenceTail=/(?<=\?)\s+Trả lời (?:đúng )?một câu\.?$/iu;
const count=(s:string)=>{const n=Number(s);return Number.isSafeInteger(n)&&n>0&&n<=1_000_000?n:null;};
const environment='(?:qua Internet|trong mạng nội bộ|trong mạng LAN|trên mạng nội bộ|qua mạng Internet)';
const scopePattern=new RegExp('^(?:Một nhóm|Nhóm nghiên cứu|Nhóm kiểm thử|Nhóm) đặt mục tiêu (\\d+) người dùng ('+environment+'), (?:mới |đã )kiểm thử (?:thành công )?(\\d+) (?:người dùng|người) ('+environment+')\\. (?:Trả lời (?:đúng )?một câu: )?(?:đã kiểm chứng mục tiêu chưa|có thể kết luận đã kiểm chứng mục tiêu không)\\?$','iu');
const scopeName=(s:string)=>/internet/iu.test(s)?'INTERNET':'LAN';
export function inferUnverifiedScope(request:string):string|null{
 if(request.length>600||/[\r\n]/u.test(request))return null;
 const m=scopePattern.exec(normalize(request));if(!m)return null;
 const target=count(m[1]!),actual=count(m[3]!);
 if(target===null||actual===null)return null;
 const different=scopeName(m[2]!)!==scopeName(m[4]!);
 if(!different&&actual>=target)return null; // Do not certify success.
 // Do not subtract counts across environments or assume success from a test.
 return 'Chưa đủ căn cứ để xác nhận mục tiêu '+target+' người dùng '+m[2]!+', vì mới có thông tin kiểm thử '+actual+' người '+m[4]!+(different?' và hai môi trường kiểm thử khác nhau': ' ở quy mô nhỏ hơn mục tiêu')+'.';
}
export function inferImplicitPermission(request:string):string|null{
 if(request.length>600||/[\r\n;:\x60"“”]/u.test(request))return null;
 const s=normalize(request).replace(sentenceTail,'');
 const parts=s.split(/\.\s+/u);if(parts.length!==3)return null;
 const rule=/^(Nếu|Chỉ khi) (có [\p{L}\p{M}\d -]{1,60}) thì (mới )?được ([\p{L}\p{M}\d -]{2,65})$/iu.exec(parts[0]!);
 const observed=/^([\p{L}\p{M}]{1,20}) (không )?(có [\p{L}\p{M}\d -]{1,60})$/iu.exec(parts[1]!);
 const q=/^Có chắc chắn ([\p{L}\p{M}]{1,20}) (không )?được ([\p{L}\p{M}\d -]{2,65}) không\?$/iu.exec(parts[2]!);
 if(!rule||!observed||!q||observed[1]!==q[1]||rule[2]!==observed[3]||rule[4]!==q[3])return null;
 const necessary=/^chỉ khi$/iu.test(rule[1]!);
 if(Boolean(rule[3])!==necessary)return null;
 const subject=observed[1]!,action=rule[4]!;
 const canonical=(necessary?'Chỉ khi ':'Nếu ')+subject+' '+rule[2]+' thì '+subject+(necessary?' mới được ':' được ')+action+'. '+parts[1]+'. '+subject+' có được '+action+' không?';
 const proof=provePermissionRule(canonical);if(!proof)return null;
 const desired=q[2]?'DENIED':'ALLOWED';
 const reason=necessary?'quy tắc chỉ xác lập điều kiện cần, chưa xác lập điều kiện đủ':'quy tắc chỉ xác lập điều kiện đủ, chưa xác lập điều kiện cần';
 if(proof.conclusion==='UNKNOWN')return 'Chưa đủ căn cứ để khẳng định '+subject+' '+(q[2]?'không ':'')+'được '+action+', vì '+reason+'.';
 if(proof.conclusion===desired)return 'Có, theo quy tắc và dữ kiện đã nêu, '+subject+' '+(desired==='DENIED'?'không ':'')+'được '+action+'.';
 return 'Không, theo quy tắc và dữ kiện đã nêu, '+subject+' '+(proof.conclusion==='DENIED'?'không ':'')+'được '+action+'.';
}
const lexical=(s:string)=>(s.normalize('NFC').toLocaleLowerCase('vi').match(/[\p{L}\p{M}\p{N}]+/gu)??[]).join(' ');
export function inspectLearningRewrite(source:string,answer:string){
 const original=inspectExplicitRewrite(source,answer);
 const issues=[...original.issues];
 if(compareActionClaims(source,answer).status==='DIFFERENT_PARSED_ACTIONS')issues.push('ACTION_CLAIM_BINDING');
 if(!answer.trim()||lexical(source)===lexical(answer))issues.push('NO_LEXICAL_REWRITE');
 return {issues,semanticStatus:'UNKNOWN' as const};
}
