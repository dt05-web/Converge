import {verifyAssistantProposal} from './verification.js';
import {compareRewriteEvidence,isExactParsedClausePermutation} from './rewrite-evidence.js';
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().trim();
export function parseExplicitRewrite(request:string):string|null{
 if(/[\r\n]/u.test(request))return null;
 const i=request.indexOf(':');if(i<0)return null;
 const instruction=fold(request.slice(0,i)),source=request.slice(i+1).trim();
 if(!/^(?:hay )?(?:viet lai|dien dat lai|trau chuot|bien tap)\b/u.test(instruction)||!/\b(?:giu nguyen|khong thay doi|khong doi|bao toan|dung y)\b/u.test(instruction))return null;
 if(/\b(?:roi|sau do|dong thoi|dich|tai lieu|vung chon|boi den|them so lieu|thay so lieu|rut gon|loai bo)\b/u.test(instruction))return null;
 if(source.length<15||source.length>1800||/[\x60]|https?:\/\//u.test(source))return null;
 return source;
}
export function inspectExplicitRewrite(source:string,answer:string){
 const issues:string[]=[];
 // Existing independent verifier is a narrow hard gate, not a semantic proof.
 try{
  const guard=verifyAssistantProposal(source,answer,'');
  // The older guard selects the first same-subject fact. An exact permutation
  // can trigger a spurious scope warning. Ignore ONLY that warning here when
  // every original parsed clause survives verbatim, including multiplicity.
  const scopeWarning='Quan hệ điều kiện, phạm vi, thời điểm hoặc biến thiên tương đối/mức cuối đã thay đổi trong phát biểu phân tích được.';
  const permutation=guard.verification==='FAIL'&&guard.warnings.length>0&&guard.warnings.every(w=>w===scopeWarning)&&isExactParsedClausePermutation(source,answer)&&compareRewriteEvidence(source,answer).status==='MATCH_PARSED_FACTS';
  if(guard.verification==='FAIL'&&!permutation)issues.push('FACT_OR_SCOPE');
 }catch{issues.push('UNSUPPORTED_CHECK');}
 if(compareRewriteEvidence(source,answer).status==='DIFFERENT_PARSED_FACTS')issues.push('PARSED_FACT_BINDING');
 // Narrowly detect the awkward construction observed in the prior live run.
 if(!/\bchi da\b/u.test(fold(source))&&/\bchi da (?:hoan thanh|kiem thu|khao sat|thuc hien|thu thap|phan tich|trien khai)\b/u.test(fold(answer)))issues.push('AWKWARD_ASPECT');
 // Do not silently drop an explicit planned-action subject. Literal match is
 // conservative; it does not resolve aliases or prove coreference.
 const subject=source.match(/^((?:Nhóm|Nhóm nghiên cứu|Nhóm khảo sát|Nhóm kiểm thử|Hệ thống|Dự án [\p{L}\p{M} ]{1,45})) dự kiến\b/iu)?.[1];
 if(subject&&!(' '+fold(answer).replace(/[^\p{L}\p{N} ]/gu,' ')+' ').includes(' '+fold(subject)+' '))issues.push('MISSING_SUBJECT');
 return{issues,semanticStatus:'UNKNOWN' as const};
}
