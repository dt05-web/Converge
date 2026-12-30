"use client";
import {useEffect,useState,useCallback} from 'react';
import * as Y from 'yjs';
import {readPane,orderedPanes,readContent,validateContent,type PaneAttrs,type DocumentContent} from '@converge/shared';
import {api} from './api';
type Pane={attrs:PaneAttrs;fragment:Y.XmlElement};
export function usePaneWorkspace(doc:Y.Doc){
 const root=doc.getXmlFragment('content');
 const collect=()=>orderedPanes(root.toArray().flatMap(n=>{if(!(n instanceof Y.XmlElement)||n.nodeName!=='documentPane')return [];const attrs=readPane(n.getAttributes());const body=n.get(0);return attrs&&body instanceof Y.XmlElement&&body.nodeName==='doc'?[{attrs,fragment:body}]:[];}));
 const [panes,setPanes]=useState<Pane[]>(collect);
 const [selected,setSelected]=useState<string|null>(null);
 useEffect(()=>{
  let prior='';
  const scan=()=>{const children=root.toArray();const values=children.flatMap(n=>{if(!(n instanceof Y.XmlElement)||n.nodeName!=='documentPane')return [];const attrs=readPane(n.getAttributes());const body=n.get(0);return attrs&&body instanceof Y.XmlElement&&body.nodeName==='doc'?[{attrs,fragment:body}]:[];});
   const next=orderedPanes(values),signature=JSON.stringify(next.map(n=>n.attrs));
   if(signature!==prior){prior=signature;setPanes(next);}
   else setPanes(old=>old.length!==next.length||old.some((n,i)=>n.fragment!==next[i]?.fragment)?next:old);
  };scan();root.observeDeep(scan);return()=>root.unobserveDeep(scan);
 },[root]);
 useEffect(()=>{const id=new URLSearchParams(window.location.search).get('tab');if(id)setSelected(id);},[doc]);
 const active=panes.find(p=>p.attrs.id===selected)??panes[0];
 const select=useCallback((id:string)=>{setSelected(id);const url=new URL(window.location.href);url.searchParams.set('tab',id);window.history.replaceState(window.history.state,'',url);},[]);
 return {panes,active,fragment:active?.fragment??root,select,setSelected};
}
export async function updateDocumentTabs(doc:Y.Doc,documentId:string,branchId:string,body:Record<string,unknown>){
 const state=await api<{revision:number;state:string}>('/documents/'+documentId+'/branches/'+branchId+'/state');
 const remote=new Y.Doc();
 try{
  const bytes=Uint8Array.from(atob(state.state),c=>c.charCodeAt(0));Y.applyUpdate(remote,bytes);
  if(JSON.stringify(validateContent(readContent(remote)))!==JSON.stringify(validateContent(readContent(doc))))throw Error('Bản cục bộ chưa trùng bản máy chủ. Hãy chờ đồng bộ.');
 }finally{remote.destroy();}
 return api<{revision:number;selectedId:string}>('/documents/'+documentId+'/branches/'+branchId+'/tabs',{method:'POST',body:JSON.stringify({...body,expectedRevision:state.revision})});
}
export function allPaneContent(doc:Y.Doc):DocumentContent{
 const content=validateContent(readContent(doc));
 if(!content.content?.some(n=>n.type==='documentPane'))return content;
 const blocks:DocumentContent[]=[];
 for(const n of orderedPanes(content.content)){
  blocks.push({type:'heading',attrs:{level:1},content:[{type:'text',text:String(n.attrs?.title??'Tab')}]},...(n.content?.[0]?.content??[]));
 }
 return validateContent({type:'doc',content:blocks});
}
