import type {ContextRegion} from './context.js';
export type ContextDependency={from:string;to:string;kind:'table-row'|'table-header'|'definition'|'reference'|'shared-identifier';certainty:'structural'|'lexical-hypothesis'};
const normalized=(text:string)=>text.normalize('NFD').replace(/\p{M}/gu,'').replace(/đ/gu,'d').toLowerCase();
/** Retrieval links, not proof of entity identity, entailment or author intent. */
export function contextDependencies(regions:ContextRegion[]):ContextDependency[]{
 const edges:ContextDependency[]=[],seen=new Set<string>();
 const add=(a:ContextRegion,b:ContextRegion,kind:ContextDependency['kind'],certainty:ContextDependency['certainty'])=>{const key=a.regionId+'|'+b.regionId+'|'+kind;if(a===b||seen.has(key)||edges.length>=3000)return;seen.add(key);edges.push({from:a.regionId,to:b.regionId,kind,certainty});};
 const tables=new Map<string,ContextRegion[]>(),definitions:Array<{region:ContextRegion;term:string}>=[],identifiers=new Map<string,ContextRegion[]>();
 for(const region of regions){
  if(region.structure?.kind==='table-cell'){const key=region.structure.container;tables.set(key,[...(tables.get(key)??[]),region]);}
  const definition=region.text.match(/^\s*([^.!?;]{2,60}?)\s+(?:được định nghĩa là|viết tắt của|là tên gọi của)\s/iu);if(definition)definitions.push({region,term:normalized(definition[1]!).trim()});
  for(const token of new Set(region.text.match(/\b[A-Z][A-Z0-9_-]{2,}\b/gu)??[])){if(['THE','AND','HTTP','HTTPS'].includes(token))continue;identifiers.set(token,[...(identifiers.get(token)??[]),region]);}
 }
 for(const group of tables.values()){
  const rows=new Map<number,ContextRegion[]>(),headers=group.filter(r=>r.structure!.header);
  for(const region of group){const row=region.structure!.row!;rows.set(row,[...(rows.get(row)??[]),region]);}
  for(const a of group){for(const b of rows.get(a.structure!.row!)??[])add(a,b,'table-row','structural');if(!a.structure!.header)for(const b of headers)add(a,b,'table-header','structural');}
 }
 for(const {region,term}of definitions)for(const other of regions)if(normalized(other.text).includes(term)){add(other,region,'definition','lexical-hypothesis');}
 for(const group of identifiers.values())if(group.length>1&&group.length<=8)for(const a of group)for(const b of group)add(a,b,'shared-identifier','lexical-hypothesis');
 const headings=regions.filter(region=>region.kind==='heading');
 for(const region of regions)for(const ref of normalized(region.text).matchAll(/\b(chuong|muc|bang|hinh)\s+(\d+(?:\.\d+)*)/gu)){
  const phrase=ref[1]+' '+ref[2],matches=headings.filter(heading=>new RegExp('^'+phrase.replaceAll('.','\\.')+'(?:[^\\d.]|$)','u').test(normalized(heading.text)));
  if(matches.length===1)add(region,matches[0]!,'reference','lexical-hypothesis');
 }
 return edges;
}
