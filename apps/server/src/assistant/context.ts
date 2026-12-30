import {expandQueryTerms} from './query-language.js';
import { createHash } from 'node:crypto';
import { editorSchema,type DocumentContent } from '@converge/shared';
import type { AssistantCitation,AssistantScope,AssistantSelection } from '@converge/shared';
import { canonicalQuantity } from '../lab/hybrid/facts.js';
import { inspectAssistantRange } from '../../../../packages/shared/src/assistant-edit.js';
import {contextDependencies} from './context-graph.js';
export const digest=(text:string)=>createHash('sha256').update(text).digest('hex');
export type ContextStructure={kind:'table-cell'|'list-item';container:string;row?:number;column?:number;header?:boolean;labels:string[];merged?:boolean;depth?:number};
export type ContextRegion=AssistantCitation & {text:string;kind:string;headingIds?:string[];headingLevels?:number[];structure?:ContextStructure};
export type ContextIndex={regions:ContextRegion[];characters:number;limited:boolean;totalCharacters?:number;totalRegions?:number};
const normalize=(value:string)=>value.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d').replace(/Đ/gu,'D').toLowerCase();
const stop=new Set('toi tai lieu nay la gi va cua hay cho biet nhu the nao co mot nhung cac voi duoc ve trong xin bao lau'.split(' '));
export function terms(value:string){const lexical=(normalize(value).match(/[\p{L}\p{N}]+/gu)??[]).filter(word=>word.length>1&&!stop.has(word)),facts=[...value.toLowerCase().matchAll(/(\d+(?:[,.]\d+)?)\s*(giây|phút|giờ|ngày|kg|gam|km|mét|lít|ml|người|phiếu|đồng|mẫu|%)(?!\p{L})/gu)].map(m=>canonicalQuantity(m[1]!,m[2]!)).filter(Boolean).map(v=>`quantity:${v!.value}:${v!.unit}`);return[...lexical,...facts];}
export function buildContext(content:DocumentContent,documentId:string,branchId:string,revision:number):ContextIndex{
 const document=editorSchema.nodeFromJSON(content),regions:ContextRegion[]=[],headings:Array<{text:string;id:string;level:number}>=[],tableMetadata=new Map<number,{merged:boolean}>();let characters=0,limited=false,totalCharacters=0,totalRegions=0;
 document.descendants((node,pos)=>{
  if(!node.isTextblock)return true;
  if(node.type.name==='heading'){const level=Number(node.attrs.level)||1;headings.length=level;headings[level-1]={text:node.textContent,id:`h:${pos}`,level};}
  const text=node.textBetween(0,node.content.size,'\n','\uFFFC');if(!text.trim())return false;const resolved=document.resolve(pos),blockIndex=resolved.index(0),path:number[]=[];for(let depth=0;depth<=resolved.depth;depth++)path.push(resolved.index(depth));
  totalCharacters+=text.length;totalRegions+=Math.ceil(text.length/1600);
  let structure:ContextStructure|undefined;
  for(let depth=1;depth<=resolved.depth;depth++){
   const parent=resolved.node(depth);
   if(parent.type.name==='table'&&depth+2<=resolved.depth){const tablePosition=resolved.before(depth),row=resolved.index(depth),column=resolved.index(depth+1),line=parent.child(row),cell=line.child(column),first=parent.firstChild,header=cell.type.name==='tableHeader';let metadata=tableMetadata.get(tablePosition);if(!metadata){metadata={merged:Array.from({length:parent.childCount},(_,r)=>parent.child(r)).some(r=>Array.from({length:r.childCount},(_,c)=>r.child(c)).some(c=>Number(c.attrs.colspan??1)!==1||Number(c.attrs.rowspan??1)!==1))};tableMetadata.set(tablePosition,metadata);}const labels=[!header?line.firstChild?.textContent:null,first?.firstChild?.type.name==='tableHeader'?first.maybeChild(column)?.textContent:null].filter((v):v is string=>Boolean(v));structure={kind:'table-cell',container:`table:${tablePosition}`,row,column,header,labels,merged:metadata.merged};break;}
   if(['bulletList','orderedList','taskList'].includes(parent.type.name))structure={kind:'list-item',container:`list:${resolved.before(depth)}`,depth,labels:[]};
  }
  const active=headings.filter(Boolean);
  for(let offset=0;offset<text.length;offset+=1600){if(regions.length>=4096||characters>=1_000_000){limited=true;break;}const piece=text.slice(offset,offset+Math.min(1600,1_000_000-characters));regions.push({regionId:`r:${revision}:${pos}:${offset}:${digest(piece).slice(0,12)}`,documentId,branchId,revision,blockIndex,path,headingPath:active.map(h=>h.text),headingIds:active.map(h=>h.id),headingLevels:active.map(h=>h.level),...structure?{structure}:{},quote:piece,text:piece,kind:node.type.name,from:pos+1+offset,to:Math.min(pos+1+offset+piece.length,pos+1+node.content.size)});characters+=piece.length;}
  return false;
 });return{regions,characters,limited,totalCharacters,totalRegions};
}
export function validateSelection(content:DocumentContent,selection:AssistantSelection,forEdit=false){
 const doc=editorSchema.nodeFromJSON(content);if(selection.from>selection.to||selection.from<1||selection.to>doc.content.size)throw Error('Vùng chọn không còn hợp lệ.');const from=doc.resolve(selection.from),to=doc.resolve(selection.to);
 const editRange=forEdit?inspectAssistantRange(content,selection):undefined;
 const text=doc.textBetween(selection.from,selection.to,'\n','\uFFFC');if(text!==selection.text)throw Error('Nội dung vùng chọn khác bản đã lưu; tải lại trước khi dùng AI.');const blockIndex=from.index(0);if(selection.blockIndex!==undefined&&selection.blockIndex!==blockIndex)throw Error('Khối vùng chọn đã thay đổi.');
 return{...selection,blockIndex,block:(editRange?.block??doc.child(blockIndex).toJSON()) as DocumentContent,originalContentHash:digest(JSON.stringify(editRange?.block??doc.child(blockIndex).toJSON())),originalTextHash:digest(text)};
}
export function selectContext(index:ContextIndex,query:string,scope:AssistantScope,selection?:AssistantSelection,limit=8,budget=12000,overview=false){
 const start=performance.now(),words=terms(query),unique=[...new Set(words)],regions=index.regions,selected=selection?regions.find(r=>selection.from>=r.from&&selection.from<=r.to):undefined;
 const narrow=scope==='selection'||scope==='paragraph',withoutStructure=(r:ContextRegion)=>{const{structure:_structure,...rest}=r;return{...rest,headingPath:[],headingIds:[],headingLevels:[]};};
 let pool=regions;if(scope==='selection'){pool=selected&&selection?[{...withoutStructure(selected),quote:selection.text,text:selection.text,from:selection.from,to:selection.to}]:[];}else if(scope==='paragraph')pool=selected?regions.filter(r=>r.path.length===selected.path.length&&r.path.every((index,i)=>index===selected.path[i])).map(withoutStructure):[];else if(scope==='section'||scope==='chapter'){const path=selected?(scope==='chapter'?(selected.headingIds??selected.headingPath).slice(0,1):(selected.headingIds??selected.headingPath)):[];pool=selected?path.length?regions.filter(r=>path.every((heading,i)=>(r.headingIds??r.headingPath)[i]===heading)):[withoutStructure(selected)]:[];}
 const chapterNumbers=[...new Set([...query.matchAll(/(?:chương|chuong)\s+(\d+)/giu)].map(m=>m[1]!))],inChapter=(r:ContextRegion,n:string)=>r.headingPath.some(h=>new RegExp(`(?:chương|chuong)\\s+${n}(?:\\D|$)`,'iu').test(h));
 const docs=pool.map(r=>terms(r.text+' '+r.headingPath.join(' ')+' '+(r.structure?.labels.join(' ')??'')));unique.splice(0,unique.length,...expandQueryTerms(query,unique,new Set(docs.flat())));const average=docs.reduce((sum,t)=>sum+t.length,0)/Math.max(1,docs.length),df=new Map(unique.map(t=>[t,docs.filter(d=>d.includes(t)).length]));
 const ranked=pool.map((region,index)=>{const tokens=docs[index]!,counts=new Map<string,number>();for(const word of tokens)counts.set(word,(counts.get(word)??0)+1);let score=0;for(const term of unique){const tf=counts.get(term)??0,n=df.get(term)??0;if(tf)score+=Math.log(1+(pool.length-n+.5)/(n+.5))*tf*2.2/(tf+1.2*(.25+.75*tokens.length/Math.max(1,average)));}if(chapterNumbers.some(n=>inChapter(region,n)))score+=6;if(region.structure?.kind==='table-cell'&&!region.structure.header&&region.structure.labels[0]&&normalize(query).includes(normalize(region.structure.labels[0])))score+=8;return{region,score};}).sort((a,b)=>b.score-a.score||a.region.from-b.region.from);
 const edges=narrow?[]:contextDependencies(pool),byId=new Map(pool.map(r=>[r.regionId,r])),priorities:ContextRegion[]=[];
 for(const n of chapterNumbers){const row=ranked.find(row=>row.region.kind!=='heading'&&inChapter(row.region,n));if(row)priorities.push(row.region);}
 for(const part of query.split(/;|\s+và\s+/iu)){const tokens=terms(part);if(tokens.length<2)continue;const row=ranked.map(row=>({row,value:tokens.filter(t=>terms(row.region.text+' '+(row.region.structure?.labels.join(' ')??'')).includes(t)).length})).sort((a,b)=>b.value-a.value||b.row.score-a.row.score)[0];if(row?.value)priorities.push(row.row.region);}
 const broad=scope!=='related'||!words.length||overview;const eligible=pool.filter(r=>r.kind!=='heading');const buckets=new Map<string,ContextRegion[]>();if(overview){for(const r of eligible.length?eligible:pool){const key=r.headingIds?.slice(0,2).join('/')||r.headingPath.slice(0,2).join('/')||'unheaded';const items=buckets.get(key)??[];items.push(r);buckets.set(key,items);}}const groups=[...buckets.values()];const spread:ContextRegion[]=[];if(overview&&groups.length){const rounds=Math.min(limit,Math.max(...groups.map(g=>g.length)));for(let i=0;i<rounds;i++)for(const g of groups){if(g[i])spread.push(g[i]!);}}const candidates=[...priorities,...spread,...(broad?ranked:ranked.filter(r=>r.score>0)).map(row=>row.region)],chosen:ContextRegion[]=[],chosenIds=new Set<string>(),missing=new Set<string>();let used=0,budgetUsed=0;
 const cost=(region:ContextRegion)=>region.text.length+(narrow?0:JSON.stringify({headingPath:region.headingPath,structure:region.structure}).length)+65;
 const take=(region:ContextRegion)=>{if(chosenIds.has(region.regionId))return true;if(chosen.length>=limit||budgetUsed+cost(region)>budget)return false;chosen.push(region);chosenIds.add(region.regionId);used+=region.text.length;budgetUsed+=cost(region);return true;};
 for(const region of candidates){if(chosenIds.has(region.regionId))continue;if(!take(region))continue;for(const edge of edges.filter(e=>e.from===region.regionId).sort((a,b)=>Number(b.certainty==='structural')-Number(a.certainty==='structural'))){const other=byId.get(edge.to);if(other&&!take(other))missing.add(edge.to);}}
 for(const id of chosenIds)missing.delete(id);
 const uncoveredChapters=chapterNumbers.filter(n=>!chosen.some(r=>r.kind!=='heading'&&inChapter(r,n))),mergedTable=chosen.some(r=>r.structure?.merged),coverage={indexedRegions:regions.length,totalRegions:index.totalRegions??regions.length,eligibleRegions:pool.length,selectedRegions:chosen.length,omittedRegions:pool.length-chosen.length,budgetCharacters:budget,budgetUsed,missingDependencies:[...missing],uncoveredChapters,indexTruncated:index.limited,mergedTable,knownDependenciesComplete:missing.size===0&&!mergedTable&&edges.length<3000,selectedScopeComplete:!index.limited&&chosen.length===pool.length};
 return{regions:chosen,characters:used,retrievalMs:performance.now()-start,topScore:ranked[0]?.score??0,scores:Object.fromEntries(ranked.map(r=>[r.region.regionId,r.score])),queryTerms:unique,limited:index.limited||chosen.length<pool.length,coverage,dependencyEdges:edges.filter(e=>chosenIds.has(e.from)||chosenIds.has(e.to))};
}
export function citation(region:ContextRegion,quote=region.text):AssistantCitation{const{text:_text,kind:_kind,headingIds:_ids,headingLevels:_levels,structure:_structure,...rest}=region;return{...rest,quote};}
