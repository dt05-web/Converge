import type {JSONContent} from '@tiptap/core';
/** Alternatives expose unresolved affinity, never resolve it from token order.
 * This narrow case has literal split evidence and a pure boundary insertion. */
export function boundaryChoices(base:JSONContent,source:JSONContent,target:JSONContent){
 const plain=(node:JSONContent)=>node.type==='paragraph'&&(node.content??[]).every(run=>run.type==='text'&&!run.marks?.length),text=(node:JSONContent)=>(node.content??[]).map(run=>run.text??'').join('');
 if(base.content?.length!==1||source.content?.length!==2||target.content?.length!==1||![...base.content,...source.content,...target.content].every(plain))return[];
 const original=text(base.content[0]!),left=text(source.content[0]!),right=text(source.content[1]!),edited=text(target.content[0]!);if(left+' '+right!==original||!left||!right)return[];
 let prefix=0,suffix=0;while(prefix<original.length&&prefix<edited.length&&original[prefix]===edited[prefix])prefix++;while(suffix<original.length-prefix&&suffix<edited.length-prefix&&original.at(-1-suffix)===edited.at(-1-suffix))suffix++;
 const end=original.length-suffix,added=edited.slice(prefix,edited.length-suffix);if(prefix!==end||![left.length,left.length+1].includes(prefix)||!added.trim()||/[\r\n\u0000]/u.test(added))return[];
 const leaf=(node:JSONContent,value:string)=>({...structuredClone(node),content:[{type:'text',text:value}]});
 if((left+' '+added.trim()+' '+right).replace(/\s+/gu,' ').trim()!==edited.replace(/\s+/gu,' ').trim())return[];
 return(['left','right'] as const).map(affinity=>({affinity,confirmedHistory:false as const,requiresUserChoice:true as const,content:{...structuredClone(source),content:[leaf(source.content![0]!,affinity==='left'?left+' '+added.trim():left),leaf(source.content![1]!,affinity==='right'?added.trim()+' '+right:right)]}}));
}
