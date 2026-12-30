import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {editorSchema,type DocumentContent,type RichMergeInput} from '@converge/shared';
import {buildContext,type ContextRegion} from '../../assistant/context.js';
import {contextDependencies} from '../../assistant/context-graph.js';
import {binding,extractDocument} from '../hybrid/facts.js';
const pathKey=(region:ContextRegion)=>region.path.join('/');
const skeleton=(node:DocumentContent):unknown=>({type:node.type,attrs:node.attrs,...['paragraph','heading'].includes(node.type??'')?{}:{content:node.content?.map(skeleton)}});
export function buildSemanticMergeGroups(input:RichMergeInput){
 const sides=['base','source','target'] as const,indexes=sides.map(side=>buildContext(input[side],input.family,side,side==='source'?input.revisions.source:input.revisions.target)),maps=indexes.map(index=>new Map(index.regions.map(region=>[pathKey(region),region]))),aligned=sides.every(side=>isDeepStrictEqual(skeleton(editorSchema.nodeFromJSON(input.base).toJSON()),skeleton(editorSchema.nodeFromJSON(input[side]).toJSON())));
 const common={inputRevisions:input.revisions,baseRevision:null,baseContentHash:createHash('sha256').update(JSON.stringify(input.base)).digest('hex'),identityBasis:'same-path-snapshot-hypothesis',confirmedHistory:false,autoApply:false};
 if(!aligned||indexes.some(index=>index.limited))return{...common,status:'UNSUPPORTED' as const,reason:'Cấu trúc hoặc index chưa ánh xạ duy nhất; di chuyển, xóa/sửa và tách/nối cần duyệt thao tác riêng.',groups:[]};
 const regions=indexes[0]!.regions,changed=regions.filter(region=>sides.slice(1).some((_,i)=>maps[i+1]!.get(pathKey(region))?.text!==region.text)).map(pathKey),changedSet=new Set(changed),edges=indexes.flatMap((index,side)=>contextDependencies(index.regions).map(edge=>({from:pathKey(index.regions.find(r=>r.regionId===edge.from)!),to:pathKey(index.regions.find(r=>r.regionId===edge.to)!),kind:edge.kind,certainty:edge.certainty,side:sides[side]!}))),adjacency=new Map<string,Set<string>>();
 const link=(a:string,b:string)=>{if(a===b)return;adjacency.set(a,new Set([...(adjacency.get(a)??[]),b]));adjacency.set(b,new Set([...(adjacency.get(b)??[]),a]));};for(const edge of edges)link(edge.from,edge.to);
 // Close over graph links, including unchanged definitions/table labels. Adjacent
 // changed paragraphs within the same heading are also one bounded work group.
 for(let i=1;i<regions.length;i++){const a=regions[i-1]!,b=regions[i]!;if(changedSet.has(pathKey(a))&&changedSet.has(pathKey(b))&&JSON.stringify(a.headingIds)===JSON.stringify(b.headingIds))link(pathKey(a),pathKey(b));}
 const visited=new Set<string>(),groups=[];let groupIndex=0;
 for(const seed of changed){if(visited.has(seed))continue;const paths=new Set<string>(),queue=[seed];while(queue.length){const key=queue.shift()!;if(paths.has(key))continue;paths.add(key);for(const other of adjacency.get(key)??[])if(!paths.has(other))queue.push(other);if(paths.size>64)break;}for(const key of paths)if(changedSet.has(key))visited.add(key);
  const affected=[...paths].filter(key=>changedSet.has(key)),selected=[...paths].sort((a,b)=>regions.findIndex(r=>pathKey(r)===a)-regions.findIndex(r=>pathKey(r)===b)),records=selected.map((key,i)=>({regionId:`M${i+1}`,path:maps[0]!.get(key)!.path,headingPath:maps[0]!.get(key)!.headingPath,changed:changedSet.has(key),versions:Object.fromEntries(sides.map((side,j)=>[side,maps[j]!.get(key)!.text])),evidence:sides.flatMap((side,j)=>{const region=maps[j]!.get(key)!;return[{side,quote:region.text,path:region.path}];}),facts:sides.flatMap((side,j)=>extractDocument(maps[j]!.get(key)!.text,side).facts.map(fact=>({side,binding:binding(fact),raw:fact.evidence.quote,value:fact.value,unit:fact.unit}))) })),dependencyEdges=edges.filter(edge=>paths.has(edge.from)||paths.has(edge.to)),missingEdges=dependencyEdges.filter(edge=>!paths.has(edge.from)||!paths.has(edge.to));
  const packet={...common,id:`semantic-group-${++groupIndex}`,regions:records,operations:affected.flatMap(key=>sides.slice(1).flatMap((side,j)=>{const before=maps[0]!.get(key)!.text,after=maps[j+1]!.get(key)!.text;return before===after?[]:[{side,path:key,kind:'REPLACE_TEXT',before,after,confirmedHistory:false}];})),dependencyEdges,contextComplete:input.contextComplete&&missingEdges.length===0&&paths.size<=64&&edges.length<9000,omittedDependencyEdges:missingEdges.length};
  const characters=JSON.stringify(packet).length;groups.push({...packet,characters,eligible:packet.contextComplete&&records.length<=12&&characters<=4800,reviewReason:!packet.contextComplete?'Chưa đóng được nhóm phụ thuộc.':characters>4800||records.length>12?'Nhóm vượt ngân sách; không tự cắt các cạnh phụ thuộc.':null});
 }
 return{...common,status:'READY' as const,groups,changedRegions:changed.length,reason:changed.length?'Đề xuất theo snapshot; chưa chứng minh identity hoặc ý định tác giả.':'Không có thay đổi văn bản.'};
}
