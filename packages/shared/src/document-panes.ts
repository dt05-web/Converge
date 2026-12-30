import {Node,type JSONContent} from '@tiptap/core';
export type PaneAttrs={id:string;title:string;rank:number;parentId:string|null};
export function readPane(value:unknown):PaneAttrs|null{
 if(!value||typeof value!=='object')return null;
 const a=value as PaneAttrs;
 if(typeof a.id!=='string'||!/^tab_[a-f0-9]{32}$/.test(a.id)||typeof a.title!=='string'||!a.title.trim()||a.title.length>100||/[\u0000-\u001f\u007f]/.test(a.title)||typeof a.rank!=='number'||!Number.isFinite(a.rank)||Math.abs(a.rank)>1e9||!(a.parentId==null||typeof a.parentId==='string'&&/^tab_[a-f0-9]{32}$/.test(a.parentId))||a.parentId===a.id)return null;
 return {id:a.id,title:a.title,rank:a.rank,parentId:a.parentId??null};
}
export const newPaneId=()=> 'tab_'+crypto.randomUUID().replaceAll('-','');
export function validatePanes(root:JSONContent){
 const nodes=root.content??[];
 if(!nodes.some(n=>n.type==='documentPane'))return;
 if(nodes.length>100||nodes.some(n=>n.type!=='documentPane'))throw Error('Invalid document tab structure');
 const tabs=new Map<string,PaneAttrs>();
 for(const n of nodes){const a=readPane(n.attrs);if(!a||tabs.has(a.id)||n.content?.length!==1||n.content[0]?.type!=='doc'||!n.content[0]?.content?.length||n.content[0].content.some(b=>b.type==='documentPane'||b.type==='doc'))throw Error('Invalid document tab');tabs.set(a.id,a);}
 for(const a of tabs.values()){let parent=a.parentId,depth=1;const seen=new Set([a.id]);while(parent){if(seen.has(parent)||++depth>3||!tabs.has(parent))throw Error('Invalid tab hierarchy');seen.add(parent);parent=tabs.get(parent)!.parentId;}}
}
export function orderedPanes<T extends {attrs?:Record<string,unknown>}>(nodes:T[]):T[]{
 const sorted=nodes.filter(n=>readPane(n.attrs)).sort((a,b)=>Number(a.attrs!.rank)-Number(b.attrs!.rank)||String(a.attrs!.id).localeCompare(String(b.attrs!.id)));
 const out:T[]=[];const seen=new Set<string>();
 function visit(parent:string|null){for(const n of sorted){const a=readPane(n.attrs)!;if(a.parentId===parent&&!seen.has(a.id)){seen.add(a.id);out.push(n);visit(a.id);}}}
 visit(null);return out;
}
export const DocumentPane=Node.create({
 name:'documentPane',isolating:true,defining:true,content:'doc',
 addAttributes(){return {id:{default:null,rendered:false},title:{default:'Tab',rendered:false},rank:{default:0,rendered:false},parentId:{default:null,rendered:false}};},
 // Do not parse arbitrary clipboard HTML as a tab; the tab manager is the only insertion path.
 renderHTML({node}){return ['section',{'data-document-pane':node.attrs.id,'aria-label':node.attrs.title,class:'document-pane-export'},0];},
});
