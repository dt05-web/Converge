import {isDeepStrictEqual as equal} from 'node:util';
import * as Y from 'yjs';
import {readContent,validateContent,patchMergeBlocks,encodeBase64,contentToText,textEditUnits,type DocumentContent} from '@converge/shared';
import {binary} from './database.js';

export type SuggestionRegion={anchor:string;baseIndex:number;currentIndex:number|null;before:DocumentContent;after:DocumentContent;stale:boolean;rebased?:boolean;current?:DocumentContent;resolvable?:boolean;conflict?:'missing-anchor'|'text'|'format'|'image'|'table'|'structure';kind:'insert'|'delete'|'replace'|'format'|'structure'};

/** A single contiguous replacement. Reject ambiguous minimal positions
 * (e.g. deleting one of repeated identical characters). */
export function singleTextEdit(before:string,after:string){
  if(before===after)return null;
  let prefix=0,suffix=0;
  while(prefix<before.length&&prefix<after.length&&before[prefix]===after[prefix])prefix++;
  while(suffix<before.length&&suffix<after.length&&before[before.length-1-suffix]===after[after.length-1-suffix])suffix++;
  if(prefix+suffix>Math.min(before.length,after.length))return null;
  return {from:prefix,to:before.length-suffix,insert:after.slice(prefix,after.length-suffix)};
}
function plain(node:DocumentContent){
  if(!['paragraph','heading'].includes(node.type??'')||node.content?.length!==1)return null;
  const t=node.content[0]!;
  return t.type==='text'&&!t.marks?.length&&typeof t.text==='string'?t.text:null;
}
/** Rebase disjoint, uniquely aligned plain-text spans only. Require the
 * original Y.XmlText identity and every relative boundary to agree with the
 * computed offsets. Formatting, atoms, ambiguous and touching edits are refused. */
function rebasePlain(a:DocumentContent,b:DocumentContent,live:DocumentContent,original:Y.XmlElement,current:Y.Doc){
  const before=plain(a),after=plain(b),now=plain(live);
  if(before===null||after===null||now===null||a.type!==live.type||!equal(a.attrs,b.attrs)||!equal(a.attrs,live.attrs))return null;
  // The outer span must not be ambiguous (e.g. repeated deletions).
  if(!singleTextEdit(before,after)||!singleTextEdit(before,now))return null;
  const local=textEditUnits(before,after),remote=textEditUnits(before,now);
  if(!local.length||!remote.length||local.some(a=>remote.some(b=>!(a.to<b.from||b.to<a.from))))return null;
  const text=original.get(0);
  if(!(text instanceof Y.XmlText)||original.length!==1)return null;
  const resolve=(offset:number,assoc:number)=>Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromTypeIndex(text,offset,assoc),current);
  const mapped:{from:number;to:number;insert:string}[]=[];
  for(const edit of local){
    const delta=remote.filter(r=>r.to<edit.from).reduce((n,r)=>n+r.insert.length-(r.to-r.from),0);
    const from=edit.from+delta,to=edit.to+delta;
    const start=resolve(edit.from,0),end=resolve(edit.to,-1);
    if(!start||!end||!(start.type instanceof Y.XmlText)||start.type!==end.type||start.index!==from||end.index!==to||start.type.toString()!==now||now.slice(from,to)!==before.slice(edit.from,edit.to))return null;
    mapped.push({from,to,insert:edit.insert});
  }
  let merged=now;
  for(const edit of mapped.reverse())merged=merged.slice(0,edit.from)+edit.insert+merged.slice(edit.to);
  if(!merged)return null;
  return {...live,content:[{type:'text',text:merged}]} as DocumentContent;
}

/** Merge only independently changed keys on an unchanged object identity.
 * Do not combine geometry/crop groups or infer table cell identity by index.
 * Images: descriptive metadata vs size is independent; all other edits require
 * review. Rich text: unchanged text and disjoint mark types on identical runs.
 */
function rebaseRich(a:DocumentContent,b:DocumentContent,c:DocumentContent,original:Y.XmlElement,current:Y.Doc):DocumentContent|null{
  if(a.type!==b.type||a.type!==c.type)return null;
  if(a.type==='embeddedImage'){
    const base=a.attrs??{},left=b.attrs??{},right=c.attrs??{};
    const keys=new Set([...Object.keys(base),...Object.keys(left),...Object.keys(right)]);
    const l=[...keys].filter(k=>!equal(base[k],left[k])),r=[...keys].filter(k=>!equal(base[k],right[k]));
    if(!l.length||!r.length||l.some(k=>r.includes(k))||!l.every(k=>['alt','width'].includes(k))||!r.every(k=>['alt','width'].includes(k)))return null;
    if(!equal(a.content,b.content)||!equal(a.content,c.content)||!equal(a.marks,b.marks)||!equal(a.marks,c.marks))return null;
    const attrs={...right};for(const k of l)attrs[k]=left[k];
    return {...c,attrs};
  }
  if(!['paragraph','heading'].includes(a.type??'')||!equal(a.attrs,b.attrs)||!equal(a.attrs,c.attrs))return null;
  const old=a.content??[],source=b.content??[],live=c.content??[];
  // Deliberately refuse segmentation changes, inline atoms, different text,
  // and interacting mark types (e.g. links, sub/superscript, textStyle).
  if(!old.length||old.length!==source.length||old.length!==live.length)return null;
  const ytext=original.get(0);
  if(original.length!==1||!(ytext instanceof Y.XmlText))return null;
  const rel=Y.createRelativePositionFromTypeIndex(ytext,0,-1),abs=Y.createAbsolutePositionFromRelativePosition(rel,current);
  if(!(abs?.type instanceof Y.XmlText)||abs.type.length!==ytext.length||ytext.length>4096)return null;
  // Formatted XmlText.toString includes markup, so compare the actual
  // surviving character IDs, not its rendered representation.
  for(let i=0;i<ytext.length;i++){
    const a=Y.createRelativePositionFromTypeIndex(ytext,i,0),b=Y.createRelativePositionFromTypeIndex(abs.type,i,0);
    if(!Y.compareRelativePositions(a,b))return null;
  }
  const children:DocumentContent[]=[];
  for(let i=0;i<old.length;i++){
    const x=old[i]!,y=source[i]!,z=live[i]!;
    if(x.type!=='text'||y.type!=='text'||z.type!=='text'||x.text!==y.text||x.text!==z.text)return null;
    const map=(node:DocumentContent)=>new Map((node.marks??[]).map(m=>[m.type,m]));
    const xm=map(x),ym=map(y),zm=map(z);
    const keys=new Set([...xm.keys(),...ym.keys(),...zm.keys()]);
    const l=[...keys].filter(k=>!equal(xm.get(k),ym.get(k))),r=[...keys].filter(k=>!equal(xm.get(k),zm.get(k)));
    if(l.some(k=>r.includes(k))||![...l,...r].every(k=>['bold','italic','underline','strike'].includes(k)))return null;
    for(const k of l){const mark=ym.get(k);if(mark)zm.set(k,mark);else zm.delete(k);}
    const marks=[...zm.values()];
    children.push({...z,marks});
  }
  return {...c,content:children};
}

type StructureEntry={targetIndex?:number;node:DocumentContent};
type SuggestionPatch={regions:SuggestionRegion[];applicable:boolean;content:DocumentContent;edits:[number,DocumentContent][];structure?:StructureEntry[];structuralReview?:{before:DocumentContent[];current:DocumentContent[];after:DocumentContent[];safe:boolean;reason:'changed-span'|'missing-boundary'}};

/** A contiguous structural proposal may replace only its original span.
 * Both adjacent boundaries and all removed blocks must still resolve to
 * their original Yjs identity. Unrelated current blocks are retained. */
function structuralPatch(base:Y.Doc,current:Y.Doc,original:DocumentContent,candidate:DocumentContent,live:DocumentContent):SuggestionPatch{
  const before=original.content??[],after=candidate.content??[],now=live.content??[];
  const blocked:SuggestionPatch={regions:[],applicable:false,content:live,edits:[],structuralReview:{before, current:now,after,safe:false,reason:'missing-boundary'}};
  const baseNodes=base.getXmlFragment('content').toArray(),liveNodes=current.getXmlFragment('content').toArray();
  if(baseNodes.length!==before.length||liveNodes.length!==now.length)return blocked;
  let first=0,last=0;
  while(first<before.length&&first<after.length&&equal(before[first],after[first]))first++;
  while(last<before.length&&last<after.length&&equal(before[before.length-1-last],after[after.length-1-last]))last++;
  if(first+last>Math.min(before.length,after.length))return blocked;
  const end=before.length-last,additions=after.slice(first,after.length-last);
  const locate=(i:number)=>{
    const element=baseNodes[i];
    if(!(element instanceof Y.XmlElement))return -1;
    const relative=Y.createRelativePositionFromTypeIndex(element,0,-1);
    const resolved=Y.createAbsolutePositionFromRelativePosition(relative,current);
    return resolved?liveNodes.indexOf(resolved.type as Y.XmlElement):-1;
  };
  const left=first===0?-1:locate(first-1),right=end===before.length?now.length:locate(end);
  if(first>0&&left<0||right<0||right-left-1!==end-first)return blocked;
  let changed=false;
  for(let i=first;i<end;i++){
    const j=left+1+i-first;
    if(locate(i)!==j)return blocked;
    if(!equal(before[i],now[j]))changed=true;
  }
  const entries:StructureEntry[]=now.slice(0,left+1).map((node,targetIndex)=>({node,targetIndex}));
  // Reuse an original block for a same-type first replacement (e.g. split
  // a paragraph), while other inserted blocks receive new identities.
  const retain=first<end&&additions.length>0&&before[first]!.type===additions[0]!.type;
  additions.forEach((node,i)=>entries.push(i===0&&retain?{node,targetIndex:left+1}:{node}));
  now.slice(right).forEach((node,i)=>entries.push({node,targetIndex:right+i}));
  const content=validateContent({type:'doc',content:entries.map(e=>e.node)});
  return {regions:[],applicable:!changed,content,edits:[],structure:entries,...changed?{structuralReview:{before:before.slice(first,end),current:now.slice(left+1,right),after:additions,safe:true,reason:'changed-span' as const}}:{}};
}

/** Same-count, same-type top-level blocks are independently reviewable.
 * Only an original, surviving Yjs element with unchanged canonical content
 * can receive a proposed replacement. No fallback search by quotation. */
export function suggestionPatch(baseState:unknown,proposed:DocumentContent,currentState:unknown):SuggestionPatch|null{
  const base=new Y.Doc(),current=new Y.Doc();
  try{
    Y.applyUpdate(base,binary(baseState));Y.applyUpdate(current,binary(currentState));
    const original=validateContent(readContent(base)),candidate=validateContent(proposed),live=validateContent(readContent(current));
    const before=original.content??[],after=candidate.content??[],now=live.content??[];
    if(before.length!==after.length||before.some((node,i)=>node.type!==after[i]?.type))return structuralPatch(base,current,original,candidate,live);
    const baseNodes=base.getXmlFragment('content').toArray(),liveNodes=current.getXmlFragment('content').toArray();
    if(baseNodes.length!==before.length||liveNodes.length!==now.length)return null;
    const regions:SuggestionRegion[]=[];
    for(let i=0;i<before.length;i++){
      const a=before[i]!,b=after[i]!;
      if(equal(a,b))continue;
      const element=baseNodes[i];
      if(!(element instanceof Y.XmlElement))return null;
      const relative=Y.createRelativePositionFromTypeIndex(element,0,-1);
      const resolved=Y.createAbsolutePositionFromRelativePosition(relative,current);
      const index=resolved?liveNodes.indexOf(resolved.type as Y.XmlElement):-1;
      const oldText=contentToText(a),newText=contentToText(b);
      const kind=a.type==='paragraph'||a.type==='heading'?(oldText===newText?'format':newText.includes(oldText)?'insert':oldText.includes(newText)?'delete':'replace'):'structure';
      const unchanged=index>=0&&equal(a,now[index]);
      const rebased=!unchanged&&index>=0?(rebasePlain(a,b,now[index]!,element,current)??rebaseRich(a,b,now[index]!,element,current)):null;
      const liveNode=index>=0?now[index]:undefined;
      const resolvable=Boolean(!unchanged&&!rebased&&liveNode&&plain(a)!==null&&plain(b)!==null&&plain(liveNode)!==null&&a.type===liveNode.type&&equal(a.attrs,b.attrs)&&equal(a.attrs,liveNode.attrs));
      const conflict:SuggestionRegion['conflict']=unchanged||rebased?undefined:!liveNode?'missing-anchor':a.type==='embeddedImage'?'image':a.type==='table'?'table':a.type==='paragraph'||a.type==='heading'?(resolvable?'text':'format'):'structure';
      regions.push({anchor:encodeBase64(Y.encodeRelativePosition(relative)),baseIndex:i,currentIndex:index<0?null:index,before:rebased?now[index]!:a,after:rebased??b,stale:!unchanged&&!rebased,rebased:Boolean(rebased),current:liveNode,resolvable,conflict,kind});
    }
    const applicable=regions.length>0&&regions.every(r=>!r.stale)&&new Set(regions.map(r=>r.currentIndex)).size===regions.length;
    if(!applicable)return {regions,applicable,content:live,edits:[] as [number,DocumentContent][]};
    const edits=regions.map(r=>[r.currentIndex!,r.after] as [number,DocumentContent]);
    const next=[...now];for(const [i,node] of edits)next[i]=node;
    return {regions,applicable,content:validateContent({type:'doc',content:next}),edits};
  }finally{base.destroy();current.destroy();}
}
