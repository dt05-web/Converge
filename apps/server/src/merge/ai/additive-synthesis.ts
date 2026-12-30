import {compareRegions} from '../semantic.js';
// Conservative synthesis contract: both branches preserve the entire base
// and append complete sentences. Only these neutral discourse prefixes may
// be changed. No paraphrase, deletion, fact rewriting or auto-apply.
const segmenter=new Intl.Segmenter('vi',{granularity:'sentence'});
const connector=/^(?:Ngoài ra|Bên cạnh đó|Thêm vào đó),\s+/iu;
function sentences(value:string):string[]|null{
 const text=value.trim();
 if(!text||/[\r\n\u0000]|[“”"\x60]/u.test(text)||!/[.!?。！？]$/u.test(text))return null;
 const parts=[...segmenter.segment(text)].map(p=>p.segment.trim()).filter(Boolean);
 if(parts.some(s=>!/[.!?。！？]$/u.test(s)))return null;
 return parts;
}
function core(value:string){
 const s=value.replace(connector,'');
 // Only the initial letter can differ after adding/removing a connector.
 return s.charAt(0).toLocaleLowerCase('vi')+s.slice(1);
}
type Evidence={id:string;text:string;key:string;side:'source'|'target'|'both'};
export type AdditiveContract={base:string;sourceOrder:string[];targetOrder:string[];evidence:Evidence[];conflicts:string[]};
export function additiveContract(base:string,source:string,target:string):AdditiveContract|null{
 if(!sentences(base)||!source.startsWith(base+' ')||!target.startsWith(base+' '))return null;
 const left=sentences(source.slice(base.length+1)),right=sentences(target.slice(base.length+1));
 if(!left||!right||left.length>5||right.length>5)return null;
 // Do not interpret repeated assertions within a branch as duplication.
 const lk=left.map(core),rk=right.map(core);
 if(new Set(lk).size!==lk.length||new Set(rk).size!==rk.length)return null;
 const baseKeys=new Set(sentences(base)!.map(core));
 if([...lk,...rk].some(k=>baseKeys.has(k)))return null;
 const evidence:Evidence[]=[];
 function add(parts:string[],side:'source'|'target'){
  return parts.map(text=>{
   const key=core(text),existing=evidence.find(e=>e.key===key);
   if(existing){existing.side='both';return existing.id;}
   const id='A'+(evidence.length+1);evidence.push({id,text,key,side});return id;
  });
 }
 const sourceOrder=add(left,'source'),targetOrder=add(right,'target'),conflicts:string[]=[];
 for(let i=0;i<left.length;i++)for(let j=0;j<right.length;j++){
  const a=left[i]!,b=right[j]!;
  if(core(a)===core(b))continue;
  const relation=compareRegions({id:'s'+i,path:[0],type:'paragraph',text:a},{id:'t'+j,path:[0],type:'paragraph',text:b});
  if(relation.relation==='CONTRADICTORY'||relation.relation==='AMBIGUOUS')conflicts.push(...relation.findings.map(f=>f.reason));
 }
 return {base,sourceOrder,targetOrder,evidence,conflicts:[...new Set(conflicts)]};
}
export function checkAdditiveCandidate(contract:AdditiveContract,text:string):{ok:boolean;reason:string}{
 if(contract.conflicts.length)return{ok:false,reason:'Có bất đồng giữa các câu bổ sung.'};
 if(!text.startsWith(contract.base+' '))return{ok:false,reason:'Phần chung đã bị thay đổi hoặc mất.'};
 const parts=sentences(text.slice(contract.base.length+1));
 if(!parts)return{ok:false,reason:'Phần bổ sung không phải các câu hoàn chỉnh.'};
 const ids=parts.map(s=>contract.evidence.find(e=>e.key===core(s))?.id);
 if(ids.some(id=>!id))return{ok:false,reason:'Có câu bổ sung bị viết lại hoặc thêm nội dung chưa có căn cứ.'};
 if(new Set(ids).size!==ids.length||ids.length!==contract.evidence.length)return{ok:false,reason:'Thiếu hoặc lặp câu bổ sung của tác giả.'};
 const ordered=(required:string[])=>required.every((id,i)=>i===0||ids.indexOf(required[i-1]!)<ids.indexOf(id));
 if(!ordered(contract.sourceOrder)||!ordered(contract.targetOrder))return{ok:false,reason:'Thay đổi thứ tự các câu của một tác giả.'};
 return {ok:true,reason:'Giữ đủ câu bổ sung và thứ tự từng nhánh; chỉ kiểm chứng phạm vi từ nối, chưa chứng minh ngữ nghĩa toàn văn.'};
}
