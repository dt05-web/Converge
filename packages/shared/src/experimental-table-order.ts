/**
 * Research prototype only. Not wired to editor, persistence authorization,
 * export or production sync. Keep physical XML in place; project order
 * from stable row/cell identities. Concurrent incompatible orders fail closed.
 */
import * as Y from 'yjs';
import {TableMap} from '@tiptap/pm/tables';
import {Fragment,type Node as PMNode} from '@tiptap/pm/model';
import {editorSchema} from './editor-schema';
import {newBrokenReferences} from './merge/reference-integrity';
import {resolveChartSource,type ChartSource} from './chart-source';
import {parseVisual,validChart} from './visual-objects';
import {axisGroups,permuteTable,pinnedHeaderCount} from './table-order';
import {yDocToProsemirrorJSON,prosemirrorJSONToYDoc,updateYFragment} from '@tiptap/y-tiptap';

type Axis='row'|'column';
export type ExperimentalTablePath=number|readonly number[];
const pathArray=(path:ExperimentalTablePath)=>typeof path==='number'?[path]:[...path];
type Hidden={key:string;evidence:string};
type Joined=string[]|string[][];
const groupsOf=(joined:Joined=[]):string[][]=>joined.length?(typeof joined[0]==='string'?[joined as string[]]:joined as string[][]):[];
const normalizeGroups=(groups:string[][]):Joined=>{const sorted=groups.map(g=>[...g].sort()).sort((a,b)=>JSON.stringify(a)<JSON.stringify(b)?-1:JSON.stringify(a)>JSON.stringify(b)?1:0);return sorted.length===1?sorted[0]!:sorted;};
const sameJoined=(a:Joined,b:Joined)=>JSON.stringify(a)===JSON.stringify(b);
function validJoined(value:unknown):value is Joined{
 if(!Array.isArray(value)||!value.length)return false;
 const groups=typeof value[0]==='string'?[value]:value;
 if(groups.some(g=>!Array.isArray(g)||g.length<2||g.length>4096||g.some(x=>typeof x!=='string'||x.length>80)))return false;
 const ids=groups.flat();return ids.length<=4096&&new Set(ids).size===ids.length&&sameJoined(value,normalizeGroups(groups));
}
type Intent={tableId:string;topology:string;axis:Axis;order:string[];parents:string[];hidden?:Hidden[];joined?:Joined};
type Snapshot={tableId:string;topology:string;table:PMNode;keys:Record<Axis,string[]>};
type Decision={status:'ready'|'conflict'|'stale'|'invalid';table:PMNode;physical:PMNode;heads:Record<Axis,string[]>;keys:Record<Axis,string[]>;topology:string;tableId:string;hidden:Record<Axis,Hidden[]>;visibilityConflict:boolean;joined:Joined;mergeConflict:boolean};
export const EXPERIMENTAL_TABLE_ORDER_FIELD='experimental-table-order-v1';
const FIELD=EXPERIMENTAL_TABLE_ORDER_FIELD;
const same=(a:string[],b:string[])=>a.length===b.length&&a.every((v,i)=>v===b[i]);
function identity(node:Y.XmlElement){
 // At the end of an integrated type the relative position has no child
 // anchor. Its type ID survives text edits, not deletion/recreation.
 const pos=Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(node,node.length));
 if(!pos.type)throw Error('Missing integrated type identity');
 return JSON.stringify(pos.type);
}
function elements(node:Y.XmlElement|Y.XmlFragment){
 return node.toArray().map(n=>{if(!(n instanceof Y.XmlElement))throw Error('Unexpected XML child');return n;});
}
function locateTable(doc:Y.Doc,path:ExperimentalTablePath,root?:PMNode){
 const steps=pathArray(path);
 if(!steps.length||steps.length>8||steps.some(i=>!Number.isSafeInteger(i)||i<0))throw Error('Invalid table path');
 let xml:Y.XmlElement|Y.XmlFragment=doc.getXmlFragment('content');
 let node=root??editorSchema.nodeFromJSON(yDocToProsemirrorJSON(doc,'content'));
 let pos=-1;
 for(const i of steps){
  if(i>=node.childCount||i>=xml.length)throw Error('Stale table path');
  const child=xml.get(i);
  if(!(child instanceof Y.XmlElement))throw Error('Expected structural XML child');
  let off=0;for(let j=0;j<i;j++)off+=node.child(j).nodeSize;
  pos+=1+off;node=node.child(i);xml=child;
  if(node.type.name!==child.nodeName)throw Error('XML/PM shape mismatch');
 }
 if(!(xml instanceof Y.XmlElement)||xml.nodeName!=='table'||node.type.name!=='table')throw Error('Expected table');
 return {xml,table:node,pos};
}
function snapshot(doc:Y.Doc,index:ExperimentalTablePath,root?:PMNode):Snapshot{
 const {xml,table}=locateTable(doc,index,root);table.check();
 const map=TableMap.get(table);
 if(table.type.name!=='table'||map.problems?.length||map.width*map.height>4096)throw Error('Unsupported grid');
 const rows=elements(xml),rowKeys=rows.map(identity),cellKeys=new Map<number,string>();
 if(rows.length!==table.childCount)throw Error('Row mismatch');
 table.forEach((row,rowOffset,i)=>{
  const cells=elements(rows[i]!);
  if(cells.length!==row.childCount)throw Error('Cell mismatch');
  row.forEach((_cell,off,j)=>cellKeys.set(rowOffset+1+off,identity(cells[j]!)));
 });
 const grid=map.map.map((off,i)=>{
  const rect=map.findCell(off),id=cellKeys.get(off);
  if(!id)throw Error('Missing cell identity');
  return JSON.stringify([id,Math.floor(i/map.width)-rect.top,i%map.width-rect.left]);
 });
 const columns=Array.from({length:map.width},(_,i)=>grid[i]!);
 const tableId=identity(xml);
 return {tableId,table,keys:{row:rowKeys,column:columns},
  topology:JSON.stringify([rowKeys,grid,pinnedHeaderCount(table),map.width,map.height])};
}
function indices(keys:string[],order:string[]){
 if(order.length!==keys.length||new Set(order).size!==keys.length||order.some(k=>!keys.includes(k)))throw Error('Invalid order membership');
 const positions=new Map(keys.map((key,i)=>[key,i]));
 return order.map(k=>positions.get(k)!);
}
// Exact JSON, not a hash or text-only comparison: formatting changes matter.
function canonical(value:unknown):string{
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 if(value&&typeof value==='object')return '{'+Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';
 return JSON.stringify(value)??'null';
}
const sameHidden=(a:Hidden[],b:Hidden[])=>canonical(a)===canonical(b);
const axes=['row','column'] as const;
function visibilityEvidence(table:PMNode,axis:Axis,index:number){
 // Version 1 is deliberately restricted to plain rectangular grids without
 // nested tables; hidden subtrees must never orphan independent order logs.
 const map=TableMap.get(table);
 if(map.problems?.length||table.content.content.some(row=>row.content.content.some(cell=>{
  let nested=false;cell.descendants(n=>{if(n.type.name==='table')nested=true;});
  return nested||cell.attrs.rowspan!==1||cell.attrs.colspan!==1;
 })))throw Error('Xóa logic chỉ hỗ trợ bảng chữ nhật chưa gộp ô và không có bảng lồng.');
 const size=axis==='row'?map.height:map.width;
 if(!Number.isInteger(index)||index<0||index>=size||axis==='row'&&index<pinnedHeaderCount(table))throw Error('Không được ẩn hàng tiêu đề ghim hoặc vị trí không hợp lệ.');
 const data=axis==='row'?table.child(index).toJSON():table.content.content.map(row=>row.child(index).toJSON());
 const evidence=canonical(data);
 if(evidence.length>100_000)throw Error('Vùng xóa logic vượt giới hạn rà soát.');
 return evidence;
}
function hiddenValid(s:Snapshot,axis:Axis,hidden:Hidden[]){
 if(!hidden.length)return true;
 if(hidden.length>=s.keys[axis].length||new Set(hidden.map(h=>h.key)).size!==hidden.length)return false;
 try{return hidden.every(h=>{const i=s.keys[axis].indexOf(h.key);return i>=0&&visibilityEvidence(s.table,axis,i)===h.evidence;});}catch{return false;}
}
function projectVisibility(s:Snapshot,projected:PMNode,orders:Record<Axis,string[]>,hidden:Record<Axis,Hidden[]>){
 if(!hidden.row.length&&!hidden.column.length)return projected;
 if(!axes.every(axis=>hiddenValid(s,axis,hidden[axis])))throw Error('Hidden content changed');
 const keep=(axis:Axis)=>orders[axis].map((key,i)=>hidden[axis].some(h=>h.key===key)?-1:i).filter(i=>i>=0);
 const columns=keep('column');
 const rows=keep('row').map(i=>{
  const row=projected.child(i);
  return row.copy(Fragment.fromArray(columns.map(j=>row.child(j))));
 });
 const result=projected.copy(Fragment.fromArray(rows));result.check();
 if(TableMap.get(result).problems?.length)throw Error('Invalid visible grid');
 return result;
}
/** A single rectangular logical span, over physical cell identities. Its
 * content is rebuilt from live member blocks, never copied into the CRDT.
 * If member markup becomes incompatible or ordering separates them, expose
 * the physical table and require explicit review rather than discard data. */
function projectJoined(s:Snapshot,projected:PMNode,orders:Record<Axis,string[]>,joined:Joined){
 if(!joined.length)return projected;
 const map=TableMap.get(s.table);
 if(map.problems?.length||s.table.content.content.some(row=>row.content.content.some(cell=>{
  let nested=false;cell.descendants(n=>{if(n.type.name==='table')nested=true;});
  return nested||cell.attrs.colspan!==1||cell.attrs.rowspan!==1;
 })))throw Error('Gộp logic chỉ hỗ trợ bảng chữ nhật chưa gộp ô và không có bảng lồng.');
 const grid=(JSON.parse(s.topology)[1] as string[]).map(slot=>JSON.parse(slot)[0] as string);
 if(!validJoined(joined)||groupsOf(joined).flat().some(id=>!grid.includes(id)))throw Error('Định danh ô gộp không hợp lệ.');
 const rows=indices(s.keys.row,orders.row),columns=indices(s.keys.column,orders.column);
 const rectangles:{top:number;bottom:number;left:number;right:number;merged:PMNode}[]=[];
 for(const group of groupsOf(joined)){
 const positions=group.map(id=>{const i=grid.indexOf(id);return {row:rows.indexOf(Math.floor(i/map.width)),column:columns.indexOf(i%map.width)};}).sort((a,b)=>a.row-b.row||a.column-b.column);
 const top=positions[0]!.row,bottom=positions.at(-1)!.row+1,left=Math.min(...positions.map(p=>p.column)),right=Math.max(...positions.map(p=>p.column))+1;
 const height=bottom-top,width=right-left;
 if(height>100||width>100||positions.length!==height*width||positions.some((p,i)=>p.row!==top+Math.floor(i/width)||p.column!==left+i%width))throw Error('Các ô gộp phải tạo thành một vùng chữ nhật liền nhau.');
 const pins=pinnedHeaderCount(projected);
 if(top<pins&&bottom>pins)throw Error('Không gộp xuyên ranh giới tiêu đề ghim.');
 const members=positions.map(p=>projected.child(p.row).child(p.column));
 const anchor=members[0]!;
 // Per-cell attributes cannot be faithfully represented by one span unless
 // they match. Column widths are handled as one width per logical column.
 const attrs=(cell:PMNode)=>{const {rowspan,colspan,colwidth,...rest}=cell.attrs;return canonical(rest);};
 if(members.some(cell=>cell.type!==anchor.type||attrs(cell)!==attrs(anchor)||cell.marks.length!==anchor.marks.length||!cell.marks.every((m,i)=>m.eq(anchor.marks[i]!))))throw Error('Các ô có thuộc tính khác nhau; cần tách hoặc điều chỉnh trước khi gộp.');
 const widthOf=(cell:PMNode)=>Array.isArray(cell.attrs.colwidth)&&typeof cell.attrs.colwidth[0]==='number'?cell.attrs.colwidth[0]:0;
 const widths=Array.from({length:width},(_,i)=>widthOf(members[i]!));
 if(members.some((cell,i)=>widthOf(cell)!==widths[i%width]))throw Error('Chiều rộng cột trong vùng gộp không đồng nhất.');
 const merged=anchor.type.create({...anchor.attrs,rowspan:height,colspan:width,colwidth:widths.some(w=>w>0)?widths:null},Fragment.fromArray(members.flatMap(cell=>cell.content.content)),anchor.marks);
 merged.check();
 rectangles.push({top,bottom,left,right,merged});
 }
 const next=projected.copy(Fragment.fromArray(projected.content.content.map((r,i)=>{
  const cells:PMNode[]=[];
  for(let j=0;j<r.childCount;j++){
   const rect=rectangles.find(g=>i>=g.top&&i<g.bottom&&j>=g.left&&j<g.right);
   if(!rect)cells.push(r.child(j));
   else if(i===rect.top&&j===rect.left)cells.push(rect.merged);
  }
  return r.copy(Fragment.fromArray(cells));
 })));
 next.check();const gridCheck=TableMap.get(next);
 if(gridCheck.problems?.length||gridCheck.width!==map.width||gridCheck.height!==map.height)throw Error('Ô gộp logic tạo bảng không hợp lệ.');
 return next;
}
function validIntent(value:unknown):value is Intent{
 if(!value||typeof value!=='object')return false;
 const v=value as Partial<Intent>;
 return ['axis,order,parents,tableId,topology','axis,hidden,order,parents,tableId,topology','axis,joined,order,parents,tableId,topology'].includes(Object.keys(v).sort().join(','))&&
  (v.joined===undefined||v.axis==='row'&&validJoined(v.joined))&&
  (v.hidden===undefined||Array.isArray(v.hidden)&&v.hidden.length>0&&v.hidden.length<=4096&&v.hidden.every(h=>h&&Object.keys(h).sort().join(',')==='evidence,key'&&typeof h.key==='string'&&h.key.length<=160&&typeof h.evidence==='string'&&h.evidence.length>0&&h.evidence.length<=100_000))&&
  typeof v.tableId==='string'&&v.tableId.length<=80&&typeof v.topology==='string'&&v.topology.length<=500_000&&(v.axis==='row'||v.axis==='column')&&
  Array.isArray(v.order)&&v.order.length>0&&v.order.length<=4096&&v.order.every(x=>typeof x==='string'&&x.length<=160)&&
  Array.isArray(v.parents)&&v.parents.length<=512&&v.parents.every(x=>typeof x==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(x));
}
export function inspectExperimentalOrder(doc:Y.Doc,index:ExperimentalTablePath,root?:PMNode):Decision{
 const s=snapshot(doc,index,root);
 const {table,tableId,topology,keys}=s;
 const heads:Record<Axis,string[]>={row:[],column:[]};
 const hidden:Record<Axis,Hidden[]>={row:[],column:[]};
 const orders:Record<Axis,string[]>={row:[...keys.row],column:[...keys.column]};
 let visibilityConflict=false,mergeConflict=false,joined:Joined=[];
 const fail=(status:Decision['status']):Decision=>({status,table,physical:table,tableId,topology,keys,heads,hidden,visibilityConflict,joined,mergeConflict});
 const log=doc.getMap<unknown>(FIELD);
 if(log.size>512)return fail('invalid');
 const all=new Map<string,Intent>();
 for(const [id,value] of log){
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)||!validIntent(value))return fail('invalid');
  if(value.tableId===tableId)all.set(id,value);
 }
 // Historical generations remain append-only. Only unsuperseded heads
 // determine whether the current topology has been explicitly reviewed.
 try{
  let projected=table,conflict=false;
  for(const axis of ['row','column'] as const){
   const subset=new Map([...all].filter(([,v])=>v.axis===axis));
   if(!subset.size)continue;
   const superseded=new Set<string>();
   for(const [id,v] of subset){
    if(new Set(v.parents).size!==v.parents.length||v.parents.some(p=>p===id||!subset.has(p)))return fail('invalid');
    if(v.topology===topology)permuteTable(table,axis,indices(keys[axis],v.order));
    else validateEncodedTopology(v);
    v.parents.forEach(p=>superseded.add(p));
   }
   // Verify an acyclic history (including detached cycles).
   const visiting=new Set<string>(),visited=new Set<string>();
   const visit=(id:string):boolean=>{
    if(visiting.has(id))return false;if(visited.has(id))return true;
    visiting.add(id);
    for(const p of subset.get(id)!.parents)if(!visit(p))return false;
    visiting.delete(id);visited.add(id);return true;
   };
   if([...subset.keys()].some(id=>!visit(id)))return fail('invalid');
   heads[axis]=[...subset.keys()].filter(id=>!superseded.has(id)).sort();
   if(!heads[axis].length)return fail('invalid');
   const head=subset.get(heads[axis][0]!)!;
   hidden[axis]=head.hidden??[];
   if(axis==='row'){
    joined=head.joined??[];
    if(heads.row.some(id=>!sameJoined(subset.get(id)!.joined??[],joined))){mergeConflict=true;conflict=true;}
   }
   if(heads[axis].some(id=>!sameHidden(subset.get(id)!.hidden??[],hidden[axis]))){visibilityConflict=true;conflict=true;}
   if(heads[axis].some(id=>subset.get(id)!.topology!==topology))continue;
   const order=head.order;
   if(heads[axis].some(id=>!same(subset.get(id)!.order,order))){conflict=true;continue;}
   orders[axis]=order;
   if(!hiddenValid(s,axis,hidden[axis])){visibilityConflict=true;conflict=true;}
   projected=permuteTable(projected,axis,indices(keys[axis],order));
  }
  if((['row','column'] as const).some(axis=>heads[axis].some(id=>all.get(id)!.topology!==topology)))return fail('stale');
  if(joined.length&&(hidden.row.length||hidden.column.length)){mergeConflict=true;visibilityConflict=true;conflict=true;}
  if(conflict)return fail('conflict');
  try{projected=projectVisibility(s,projected,orders,hidden);}catch{visibilityConflict=true;return fail('conflict');}
  try{projected=projectJoined(s,projected,orders,joined);}catch{mergeConflict=true;return fail('conflict');}
  return {status:'ready',table:projected,physical:table,tableId,topology,keys,heads,hidden,visibilityConflict,joined,mergeConflict};
 }catch{return fail('invalid');}
}
/** Caller must supply an inspected snapshot, including current heads.
 * Concurrent remote orders not yet received form additional heads and
 * require review. Metadata changes only; never replace or clone cells. */
export function proposeExperimentalOrder(doc:Y.Doc,index:ExperimentalTablePath,expected:Decision,axis:Axis,order:string[],id:string,resolveConflict=false){
 const current=inspectExperimentalOrder(doc,index);
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)||current.tableId!==expected.tableId||current.topology!==expected.topology||
   !same(current.heads.row,expected.heads.row)||!same(current.heads.column,expected.heads.column)||
   !(current.status==='ready'||(current.status==='conflict'&&resolveConflict&&!current.visibilityConflict&&!current.mergeConflict&&!current.joined.length)))throw Error('Order requires current review');
 const raw=snapshot(doc,index);
 permuteTable(raw.table,axis,indices(raw.keys[axis],order));
 const log=doc.getMap<unknown>(FIELD);
 if(log.has(id)||log.size>=512)throw Error('Duplicate or bounded log');
 const hidden=current.hidden[axis];
 if(current.joined.length){
  const orders={row:experimentalEffectiveOrder(doc,index,'row'),column:experimentalEffectiveOrder(doc,index,'column'),[axis]:order};
  const projected=permuteTable(permuteTable(raw.table,'row',indices(raw.keys.row,orders.row)),'column',indices(raw.keys.column,orders.column));
  projectJoined(raw,projected,orders,current.joined);
 }
 log.set(id,{tableId:raw.tableId,topology:raw.topology,axis,order:[...order],parents:[...current.heads[axis]],...(hidden.length?{hidden}: {}),...(axis==='row'&&current.joined.length?{joined:current.joined}:{})});
}


/** Explicit logical deletion/restoration: retain the underlying row/cell
 * CRDT identities. If a delayed edit changes a hidden region, projection
 * exposes the physical content and blocks export until human review.
 * keys refer to physical rows/columns, not the projected coordinates. */
export function reviewExperimentalVisibility(doc:Y.Doc,path:ExperimentalTablePath,expected:Decision,axis:Axis,keysToHide:string[],id:string,requestedOrder?:string[]){
 const current=inspectExperimentalOrder(doc,path),raw=snapshot(doc,path);
 if(current.status==='invalid'||current.tableId!==expected.tableId||current.topology!==expected.topology||
    current.status!==expected.status||!current.physical.eq(expected.physical)||
    !axes.every(a=>same(current.heads[a],expected.heads[a])))throw Error('Bản duyệt xóa logic đã cũ.');
 if(current.status==='stale'&&keysToHide.length)throw Error('Cần xử lý cấu trúc vật lý trước khi xóa logic.');
 if(new Set(keysToHide).size!==keysToHide.length||keysToHide.length>=raw.keys[axis].length)throw Error('Phải giữ ít nhất một hàng/cột và không chọn trùng.');
 const hidden=raw.keys[axis].filter(k=>keysToHide.includes(k)).map(key=>({key,evidence:visibilityEvidence(raw.table,axis,raw.keys[axis].indexOf(key))}));
 if(hidden.length!==keysToHide.length)throw Error('Vị trí xóa logic không còn tồn tại.');
 const log=doc.getMap<Intent>(FIELD);
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)||log.has(id)||log.size>=512)throw Error('Lịch sử đã đầy hoặc ID không hợp lệ.');
 const activeJoin=current.heads.row.some(id=>log.get(id)?.joined?.length);
 if(activeJoin&&(axis==='row'||keysToHide.length))throw Error('Tách ô logic trước khi xóa hoặc hiện lại hàng/cột.');
 const head=log.get(current.heads[axis][0]??'');
 const order=requestedOrder??(head&&head.topology===raw.topology?head.order:raw.keys[axis]);
 permuteTable(raw.table,axis,indices(raw.keys[axis],order));
 const intent:Intent={tableId:raw.tableId,topology:raw.topology,axis,order:[...order],parents:[...current.heads[axis]],...(hidden.length?{hidden}: {})};
 const before=captureExperimentalOrderLog(doc),sandbox=new Y.Doc();
 try{
  Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));
  sandbox.getMap<Intent>(FIELD).set(id,intent);
  validateExperimentalOrderTransition(before,sandbox,true);
  const next=inspectExperimentalOrder(sandbox,path);
  if(next.status==='invalid')throw Error('Phương án xóa logic không hợp lệ.');
 }finally{sandbox.destroy();}
 log.set(id,intent);
 return inspectExperimentalOrder(doc,path);
}

/** Explicitly join one rectangular group, or split it without touching
 * physical cell content. Splitting also restores any competing row-hide
 * request in the same head set; the UI must say this explicitly. */
export function reviewExperimentalCellMerge(doc:Y.Doc,path:ExperimentalTablePath,expected:Decision,cellIds:Joined,id:string,requestedOrder?:string[]){
 const current=inspectExperimentalOrder(doc,path),raw=snapshot(doc,path),log=doc.getMap<Intent>(FIELD);
 if(current.status==='invalid'||current.tableId!==expected.tableId||current.topology!==expected.topology||current.status!==expected.status||!current.physical.eq(expected.physical)||!axes.every(a=>same(current.heads[a],expected.heads[a])))throw Error('Bản duyệt gộp/tách ô đã cũ.');
 if(cellIds.length&&(current.status!=='ready'||axes.some(a=>current.heads[a].some(h=>log.get(h)?.hidden?.length))))throw Error('Hiện lại các vùng ẩn và xử lý xung đột trước khi gộp ô.');
 const groups=groupsOf(cellIds);
 if(groups.some(g=>!Array.isArray(g)||g.length<2||g.some(x=>typeof x!=='string')))throw Error('Nhóm ô không hợp lệ.');
 const joined=normalizeGroups(groups);
 if(joined.length&&!validJoined(joined))throw Error('Chọn các vùng gồm ít nhất hai ô khác nhau, không chồng lấn.');
 if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)||log.has(id)||log.size>=512)throw Error('Lịch sử đã đầy hoặc ID không hợp lệ.');
 const head=log.get(current.heads.row[0]??'');
 const order=requestedOrder??(head&&head.topology===raw.topology?head.order:raw.keys.row);
 permuteTable(raw.table,'row',indices(raw.keys.row,order));
 const intent:Intent={tableId:raw.tableId,topology:raw.topology,axis:'row',order:[...order],parents:[...current.heads.row],...(joined.length?{joined}:{})};
 const before=captureExperimentalOrderLog(doc),sandbox=new Y.Doc();
 try{
  Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));sandbox.getMap<Intent>(FIELD).set(id,intent);
  validateExperimentalOrderTransition(before,sandbox,true);
  const next=inspectExperimentalOrder(sandbox,path);
  if(next.status==='invalid'||joined.length&&next.status!=='ready')throw Error('Phương án gộp ô không hợp lệ hoặc các ô không còn liền nhau.');
 }finally{sandbox.destroy();}
 log.set(id,intent);return inspectExperimentalOrder(doc,path);
}

/** Read-only projection of a complete snapshot, including document panes and
 * nested tables. Do not feed this document to ySyncPlugin: positions belong
 * to the projection, not to the underlying XML. */
export function projectExperimentalDocument(doc:Y.Doc){
 const raw=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(doc,'content'));
 const origins=new WeakMap<PMNode,{path:number[];pos:number}>();
 const projectedOrigins=new WeakMap<PMNode,PMNode>();
 const tables:{tableId:string|null;path:number[];status:Decision['status']|'unsupported'}[]=[];
 const isCell=(node:PMNode)=>node.type.name==='tableCell'||node.type.name==='tableHeader';
 function index(node:PMNode,path:number[],pos:number){
  origins.set(node,{path,pos});
  node.forEach((child,offset,i)=>index(child,[...path,i],pos+1+offset));
 }
 index(raw,[],-1);
 function transform(node:PMNode):PMNode{
  if(node.isLeaf)return node;
  const origin=origins.get(node);
  let source=node;
  if(node.type.name==='table'&&origin){
   try{
    const order=inspectExperimentalOrder(doc,origin.path,raw);
    tables.push({tableId:order.tableId,path:origin.path,status:order.status});
    source=order.table;
   }catch{
    tables.push({tableId:null,path:origin.path,status:'unsupported'});
   }
  }
  const children:PMNode[]=[];
  source.forEach(child=>children.push(transform(child)));
  const next=source.copy(Fragment.fromArray(children));
  if(isCell(node)&&origin)projectedOrigins.set(next,node);
  return next;
 }
 const projected=transform(raw);projected.check();
 // Only cells whose entire subtree is unchanged can map an arbitrary
 // interior offset directly. Nested tables that reorder invalidate an
 // outer cell mapping; their own unchanged cells still map individually.
 const cells:{physicalFrom:number;projectedFrom:number;nodeSize:number;path:number[]}[]=[];
 projected.descendants((node,pos)=>{
  if(!isCell(node))return;
  const old=projectedOrigins.get(node),origin=old&&origins.get(old);
  if(old&&origin&&node.eq(old))cells.push({physicalFrom:origin.pos,projectedFrom:pos,nodeSize:node.nodeSize,path:origin.path});
 });
 return {content:projected.toJSON(),tables,cells};
}
/** A projected cell coordinate maps to its physical CRDT snapshot. The
 * innermost unchanged cell wins; boundary/outside positions fail closed.
 * Callers must reproject after any edit, never cache these absolute offsets. */
export function physicalPositionForProjectedCell(projection:ReturnType<typeof projectExperimentalDocument>,pos:number):number|null{
 if(!Number.isSafeInteger(pos))return null;
 const candidates=projection.cells.filter(c=>pos>c.projectedFrom&&pos<c.projectedFrom+c.nodeSize).sort((a,b)=>a.nodeSize-b.nodeSize);
 const cell=candidates[0];
 return cell?cell.physicalFrom+pos-cell.projectedFrom:null;
}


/** Capture the visible reserved log before applying a candidate update.
 * Non-experimental documents don't allocate this root. This is NOT a proof
 * about all hidden Yjs items or a general malicious-CRDT verifier. */
export function captureExperimentalOrderLog(doc:Y.Doc):Map<string,string>{
 const out=new Map<string,string>();
 if(!doc.share.has(FIELD))return out;
 const log=doc.getMap<unknown>(FIELD);
 if(log.size>512)throw Error('Experimental table log limit');
 let bytes=0;
 for(const [id,value] of log){
  const serialized=JSON.stringify(value);
  if(serialized===undefined||!validIntent(value)||!/^[a-zA-Z0-9_-]{1,100}$/.test(id))throw Error('Invalid experimental table metadata');
  bytes+=serialized.length;
  if(bytes>1_000_000)throw Error('Experimental table log size');
  // Normalize field order for round trips; nested arrays are strings only.
  out.set(id,JSON.stringify([value.tableId,value.topology,value.axis,value.order,value.parents,...(value.hidden?[value.hidden.map(h=>[h.key,h.evidence])]:[]),...(value.joined?[{joined:value.joined}]:[])]));
 }
 return out;
}
/** Server write fence while logical deletion is active. Structural mutations
 * must be separate from showing the archived region again. This protects
 * stored CRDT identities; it is not an authorization or P2P firewall. */
export function captureExperimentalProtectedTopology(doc:Y.Doc):Map<string,string>{
 const result=new Map<string,string>();
 if(!doc.share.has(FIELD))return result;
 const log=doc.getMap<Intent>(FIELD),superseded=new Set<string>();
 for(const intent of log.values())for(const parent of intent.parents)superseded.add(parent);
 const protectedIds=new Set([...log.entries()].filter(([id,intent])=>!superseded.has(id)&&(intent.hidden?.length||intent.joined?.length)).map(([,intent])=>intent.tableId));
 if(!protectedIds.size)return result;
 const paths=projectExperimentalDocument(doc).tables;
 for(const id of protectedIds){
  const table=paths.find(t=>t.tableId===id);
  if(!table)throw Error('Mất bảng chứa dữ liệu xóa logic.');
  result.set(id,snapshot(doc,table.path).topology);
 }
 return result;
}
export function validateExperimentalProtectedTopology(before:Map<string,string>,doc:Y.Doc){
 if(!before.size)return;
 const paths=projectExperimentalDocument(doc).tables;
 for(const [id,topology] of before){
  const table=paths.find(t=>t.tableId===id);
  if(!table||snapshot(doc,table.path).topology!==topology)throw Error('Khôi phục hiển thị trước khi đổi cấu trúc vật lý của bảng.');
 }
}

/** Report removed integrated anchors of tables with experimental history.
 * Walk the XML rather than projected geometry: a malformed intermediate grid
 * must not hide an old identity. This is evidence for pre-change snapshots,
 * not proof that a deleted Yjs type can be revived. */
export function findRemovedExperimentalTableAnchors(before:Y.Doc,after:Y.Doc){
 if(!before.share.has(FIELD))return [];
 const ids=new Set([...before.getMap<Intent>(FIELD).values()].map(i=>i.tableId));
 if(!ids.size)return [];
 type Anchors={rows:Set<string>;cells:Set<string>};
 const collect=(doc:Y.Doc)=>{
  const tables=new Map<string,Anchors>();
  function visit(parent:Y.XmlFragment|Y.XmlElement){
   for(const child of parent.toArray()){
    if(!(child instanceof Y.XmlElement))continue;
    if(child.nodeName==='table'){
     const id=identity(child);
     if(ids.has(id)){
      const anchors:Anchors={rows:new Set(),cells:new Set()};
      for(const row of child.toArray())if(row instanceof Y.XmlElement&&row.nodeName==='tableRow'){
       anchors.rows.add(identity(row));
       for(const cell of row.toArray())if(cell instanceof Y.XmlElement&&['tableCell','tableHeader'].includes(cell.nodeName))anchors.cells.add(identity(cell));
      }
      tables.set(id,anchors);
     }
    }
    visit(child);
   }
  }
  visit(doc.getXmlFragment('content'));return tables;
 };
 const old=collect(before),next=collect(after);
 return [...old].flatMap(([tableId,anchors])=>{
  const current=next.get(tableId);
  const removedRows=[...anchors.rows].filter(k=>!current?.rows.has(k));
  const removedCells=[...anchors.cells].filter(k=>!current?.cells.has(k));
  return !current||removedRows.length||removedCells.length?[{tableId,tableRemoved:!current,removedRows,removedCells}]:[];
 });
}

function validateEncodedTopology(intent:Intent){
 const validId=(s:unknown):s is string=>{
  if(typeof s!=='string'||s.length>80)return false;
  try{const v=JSON.parse(s);return Number.isSafeInteger(v.client)&&v.client>=0&&Number.isSafeInteger(v.clock)&&v.clock>=0&&JSON.stringify({client:v.client,clock:v.clock})===s;}catch{return false;}
 };
 if(!validId(intent.tableId))throw Error('Invalid table identity');
 const tuple=JSON.parse(intent.topology);
 if(!Array.isArray(tuple)||tuple.length!==5)throw Error('Invalid topology');
 const [rows,grid,pins,width,height]=tuple;
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>4096||
    !Number.isSafeInteger(pins)||pins<0||pins>height||!Array.isArray(rows)||rows.length!==height||
    !rows.every(validId)||new Set(rows).size!==height||!Array.isArray(grid)||grid.length!==width*height)throw Error('Invalid topology geometry');
 const cells=new Map<string,{top:number;left:number;bottom:number;right:number;count:number}>();
 for(let i=0;i<grid.length;i++){
  if(typeof grid[i]!=='string'||grid[i].length>160)throw Error('Invalid cell slot');
  const slot=JSON.parse(grid[i]);if(!Array.isArray(slot)||slot.length!==3)throw Error('Invalid cell slot');
  const [id,dr,dc]=slot,r=Math.floor(i/width),c=i%width;
  if(!validId(id)||id===intent.tableId||rows.includes(id)||!Number.isSafeInteger(dr)||!Number.isSafeInteger(dc)||dr<0||dc<0||dr>r||dc>c)throw Error('Invalid cell coordinates');
  const top=r-dr,left=c-dc,prior=cells.get(id);
  if(prior){
   if(prior.top!==top||prior.left!==left)throw Error('Disjoint cell identity');
   prior.bottom=Math.max(prior.bottom,r+1);prior.right=Math.max(prior.right,c+1);prior.count++;
  }else cells.set(id,{top,left,bottom:r+1,right:c+1,count:1});
 }
 const joined=new Set<number>();
 for(const cell of cells.values()){
  if(cell.count!==(cell.bottom-cell.top)*(cell.right-cell.left))throw Error('Nonrectangular cell');
  const start=intent.axis==='row'?cell.top:cell.left,end=intent.axis==='row'?cell.bottom:cell.right;
  for(let i=start+1;i<end;i++)joined.add(i);
 }
 const keys=intent.axis==='row'?rows:grid.slice(0,width);
 if(intent.hidden){
  if(intent.hidden.length>=keys.length||new Set(intent.hidden.map(h=>h.key)).size!==intent.hidden.length||intent.hidden.some(h=>!keys.includes(h.key)||intent.axis==='row'&&keys.indexOf(h.key)<pins)||[...cells.values()].some(c=>c.count!==1))throw Error('Invalid logical deletion');
 }
 if(intent.joined){
  if(intent.axis!=='row'||intent.hidden||!validJoined(intent.joined)||groupsOf(intent.joined).flat().some(id=>!cells.has(id))||[...cells.values()].some(c=>c.count!==1))throw Error('Invalid logical cell merge');
  for(const group of groupsOf(intent.joined)){
  const members=group.map(id=>cells.get(id)!);
  const memberRows=new Set(members.map(c=>c.top)),memberColumns=new Set(members.map(c=>c.left));
  const projectedRows=[...memberRows].map(r=>intent.order.indexOf(rows[r])).sort((a,b)=>a-b);
  if(memberRows.size>100||memberColumns.size>100||members.length!==memberRows.size*memberColumns.size||projectedRows.some((r,i)=>r<0||r!==projectedRows[0]!+i)||projectedRows[0]!<pins&&projectedRows.at(-1)!>=pins)throw Error('Invalid rectangular cell merge');
  }
 }
 const order=indices(keys,intent.order);
 if(intent.axis==='row'&&order.slice(0,pins).some((v,i)=>v!==i))throw Error('Pinned header changed');
 const inverse=new Map(order.map((old,i)=>[old,i]));
 for(const i of joined)if(inverse.get(i)!==inverse.get(i-1)!+1)throw Error('Merged cell group split');
}
/** Experimental persistence contract. Visible records are append-only.
 * Stale but well-formed topology is retained for review, not applied to the
 * current XML. Default deployments cannot introduce this reserved metadata.
 * The opt-in is for isolated tests, not a production authorization scheme. */
export function validateExperimentalOrderTransition(before:Map<string,string>,doc:Y.Doc,allowExperimental:boolean){
 const after=captureExperimentalOrderLog(doc);
 for(const [id,value] of before)if(after.get(id)!==value)throw Error('Experimental order history rewritten');
 if(after.size===before.size)return;
 if(!allowExperimental)throw Error('Experimental table ordering disabled');
 const log=doc.getMap<Intent>(FIELD);
 const entries=new Map(log.entries());
 // Check all graph dependencies, including older topology generations;
 // a late order must not attach to a different table or axis.
 const visited=new Set<string>(),visiting=new Set<string>();
 function visit(id:string){
  if(visited.has(id))return;
  if(visiting.has(id))throw Error('Order history cycle');
  const v=entries.get(id);if(!v)throw Error('Missing order parent');
  visiting.add(id);
  if(new Set(v.parents).size!==v.parents.length)throw Error('Duplicate order parent');
  for(const parent of v.parents){
   const p=entries.get(parent);
   if(!p||p.tableId!==v.tableId||p.axis!==v.axis)throw Error('Invalid order parent');
   visit(parent);
  }
  visiting.delete(id);visited.add(id);
 }
 for(const [id,v] of entries){
  if(!before.has(id))validateEncodedTopology(v);
  visit(id);
 }
}


/** Resolve a displayed grid cell back to the exact physical Y.XmlElement.
 * PM node reference identity matters here: equal-looking cells can be distinct.
 * Coordinates are snapshot-local, not persisted anchors. */
export function resolveExperimentalCell(doc:Y.Doc,path:ExperimentalTablePath,row:number,column:number){
 const raw=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(doc,'content'));
 const located=locateTable(doc,path,raw),decision=inspectExperimentalOrder(doc,path,raw);
 if(decision.status!=='ready')throw Error('Order requires review');
 const grid=TableMap.get(decision.table);
 if(!Number.isSafeInteger(row)||!Number.isSafeInteger(column)||row<0||row>=grid.height||column<0||column>=grid.width)throw Error('Invalid logical cell');
 const target=decision.table.nodeAt(grid.map[row*grid.width+column]!)!;
 const matches:{node:PMNode;id:string;from:number}[]=[];
 const xmlRows=elements(located.xml);
 located.table.forEach((physicalRow,rowOffset,r)=>{
  const xmlCells=elements(xmlRows[r]!);
  physicalRow.forEach((cell,cellOffset,c)=>{
   if(cell===target)matches.push({node:cell,id:identity(xmlCells[c]!),from:located.pos+2+rowOffset+cellOffset});
  });
 });
 if(matches.length!==1)throw Error('Ambiguous physical cell identity');
 const cell=matches[0]!;
 // Only a single unmarked plain paragraph is editable through this adapter.
 // Never flatten nested tables, images, multiple paragraphs, or rich text.
 const paragraph=cell.node.firstChild;
 const editable=cell.node.childCount===1&&paragraph?.type.name==='paragraph'&&
  Array.from({length:paragraph.childCount},(_,i)=>paragraph.child(i)).every(n=>n.isText&&n.marks.length===0);
 return {tableId:decision.tableId,topology:decision.topology,heads:decision.heads,cellId:cell.id,
  physicalFrom:cell.from,physicalTo:cell.from+cell.node.nodeSize,
  text:cell.node.textContent,editable:!!editable};
}
/** Append-only compensation needs the previous effective permutation, not a
 * deletion from the order log. Conflicting/stale history has no safe inverse. */
export function experimentalEffectiveOrder(doc:Y.Doc,path:ExperimentalTablePath,axis:Axis):string[]{
 const current=inspectExperimentalOrder(doc,path);
 if(current.status!=='ready')throw Error('Order requires review');
 const head=current.heads[axis][0];
 return head?[...doc.getMap<Intent>(FIELD).get(head)!.order]:[...current.keys[axis]];
}


/** Freeze one validated logical export snapshot. Never silently export
 * physical order when there are unresolved, stale, or orphaned intents.
 * This helper is for the isolated research mode, not production activation. */
export function experimentalExportSnapshot(doc:Y.Doc,expectedPhysical:unknown){
 const physical=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(doc,'content'));
 const expected=editorSchema.nodeFromJSON(expectedPhysical);
 physical.check();expected.check();
 if(!physical.eq(expected))throw Error('Bản xuất và dữ liệu CRDT chưa trùng nhau.');
 const records=captureExperimentalOrderLog(doc);
 if(!records.size)return null;
 const projected=projectExperimentalDocument(doc);
 if(projected.tables.some(t=>t.status!=='ready'))throw Error('Cần duyệt thứ tự hoặc xử lý cấu trúc bảng trước khi xuất.');
 const tables=new Set(projected.tables.map(t=>t.tableId));
 for(const value of records.values()){
  const [id]=JSON.parse(value);
  if(!tables.has(id))throw Error('Có yêu cầu thứ tự bảng không còn đích; cần rà soát trước khi xuất.');
 }
 // Projection may hide a bookmark while leaving its referring link visible.
 // Reject newly broken references, without rejecting historical broken links.
 const physicalContent=physical.toJSON();
 if(newBrokenReferences(physicalContent,physicalContent,projected.content).length)throw Error('Bản chiếu bảng làm mất đích liên kết nội bộ; hãy hiện lại vùng chứa dấu trang trước khi xuất.');
 // Remap positional chart references by stable column identity in the
 // exported copy. Never change the physical chart or CRDT. A row permutation
 // may reorder a current series, but may not remove data or change its header.
 const output=editorSchema.nodeFromJSON(projected.content);
 function chartProjection(node:PMNode):PMNode{
  if(node.type.name!=='chartBlock'){
   return node.isLeaf?node:node.copy(Fragment.fromArray(node.content.content.map(chartProjection)));
  }
  const chart=parseVisual('chart',node.attrs.data);
  if(!chart?.source||chart.source.invalidated)return node;
  const source=chart.source;
  const candidates=projected.tables.filter(table=>table.path.reduce((n,index)=>n.child(index),physical).attrs.chartTableId===source.tableId);
  let mapped=source,rowsPermuted=false;
  if(candidates.length===1){
   const path=candidates[0]!.path,info=inspectExperimentalOrder(doc,path,physical);
   const cols=experimentalEffectiveOrder(doc,path,'column').filter(k=>!info.hidden.column.some(h=>h.key===k));
   const labelColumn=cols.indexOf(info.keys.column[source.labelColumn]!),valueColumn=cols.indexOf(info.keys.column[source.valueColumn]!);
   if(labelColumn<0||valueColumn<0)throw Error('Bản chiếu làm mất cột nguồn biểu đồ; hãy hiện lại cột trước khi xuất.');
   mapped={...source,labelColumn,valueColumn};
   const rows=experimentalEffectiveOrder(doc,path,'row').filter(k=>!info.hidden.row.some(h=>h.key===k));
   if(rows.length!==info.keys.row.length||source.header&&rows[0]!==info.keys.row[0])throw Error('Bản chiếu làm thay đổi dữ liệu liên kết biểu đồ; hãy rà soát nguồn.');
   rowsPermuted=!same(rows,info.keys.row);
  }
  const before=resolveChartSource(physical,source),after=resolveChartSource(output,mapped);
  let next={...chart,source:mapped};
  if(canonical(before)!==canonical(after)){
   if(!rowsPermuted||!before.ok||!after.ok||canonical([chart.labels,chart.values])!==canonical([before.labels,before.values]))throw Error('Bản chiếu làm thay đổi dữ liệu liên kết biểu đồ; hãy rà soát nguồn.');
   const pairs=(data:{labels:string[];values:number[]})=>data.labels.map((label,i)=>canonical([label,data.values[i]])).sort();
   if(!same(pairs(before),pairs(after)))throw Error('Bản chiếu làm thay đổi dữ liệu liên kết biểu đồ; hãy rà soát nguồn.');
   next={...next,labels:after.labels,values:after.values};
  }
  if(canonical(next)===canonical(chart))return node;
  if(!before.ok||!after.ok||!validChart(next))throw Error('Không thể ánh xạ nguồn biểu đồ an toàn.');
  return node.type.create({...node.attrs,data:JSON.stringify(next)},node.content,node.marks);
 }
 const result=chartProjection(output);result.check();
 return result.toJSON();
}


/** Resolve a physical chart binding across two Yjs snapshots by every
 * surviving row's integrated cells. Do not compare values, labels, or
 * source numeric indices against a changed grid without identity evidence. */
function physicalChartRemap(before:Y.Doc,after:Y.Doc,source:ChartSource):ChartSource{
 if(source.invalidated)return source;
 const raw=(d:Y.Doc)=>editorSchema.nodeFromJSON(yDocToProsemirrorJSON(d,'content'));
 const locate=(d:Y.Doc)=>{
  const root=raw(d),paths:number[][]=[];
  const visit=(node:PMNode,path:number[])=>{
   if(node.type.name==='table'){
    if(node.attrs.chartTableId===source.tableId)paths.push(path);
    return;
   }
   if(!node.isLeaf)node.forEach((child,_offset,i)=>visit(child,[...path,i]));
  };
  visit(root,[]);
  return paths.length===1?snapshot(d,paths[0]!,root):null;
 };
 const a=locate(before),b=locate(after);
 if(!a&&!b)return source;
 if(!a||!b||a.tableId!==b.tableId)return {...source,invalidated:true};
 if(a.topology===b.topology)return source;
 const [ar,ag,,aw]=JSON.parse(a.topology) as [string[],string[],number,number,number];
 const [br,bg,,bw]=JSON.parse(b.topology) as [string[],string[],number,number,number];
 const plain=(n:PMNode)=>n.content.content.every(r=>r.content.content.every(c=>c.attrs.colspan===1&&c.attrs.rowspan===1));
 if(!plain(a.table)||!plain(b.table)||source.labelColumn>=aw||source.valueColumn>=aw)return {...source,invalidated:true};
 const common=ar.filter(id=>br.includes(id));
 if(!common.length||source.header&&ar[0]!==br[0])return {...source,invalidated:true};
 const col=(index:number)=>{
  const mapped=common.map(id=>{
   const old=ar.indexOf(id),next=br.indexOf(id),key=ag[old*aw+index]!;
   return bg.slice(next*bw,(next+1)*bw).indexOf(key);
  });
  return mapped.every(v=>v>=0&&v===mapped[0])?mapped[0]!:-1;
 };
 const labelColumn=col(source.labelColumn),valueColumn=col(source.valueColumn);
 return labelColumn>=0&&valueColumn>=0&&labelColumn!==valueColumn&&labelColumn<100&&valueColumn<100?{...source,labelColumn,valueColumn}:{...source,invalidated:true};
}
/** Order-only review plans use stable table identity and explicit axis
 * permutations, not projected document positions. Source physical content
 * must equal base; target text may have changed, but affected topology must
 * still match. This deliberately does not merge arbitrary source text. */
export function planExperimentalOrderMerge(base:Y.Doc,source:Y.Doc,target:Y.Doc){
 const physical=(d:Y.Doc)=>editorSchema.nodeFromJSON(yDocToProsemirrorJSON(d,'content'));
 // Content changes have their own explicit bounded review plan.
 const contentPlans=planExperimentalContentMerge(base,source,target);
 const structuralPaths=new Set(contentPlans.filter(p=>p.order).map(p=>p.path.join('-')));
 const before=captureExperimentalOrderLog(base),from=captureExperimentalOrderLog(source),into=captureExperimentalOrderLog(target);
 validateExperimentalOrderTransition(before,source,true);validateExperimentalOrderTransition(before,target,true);
 for(const d of [base,source,target])experimentalExportSnapshot(d,physical(d).toJSON());
 if(contentPlans.length&&[before,from,into].some(log=>[...log.values()].some(v=>JSON.parse(v).length>5)))throw Error('Hợp nhất nội dung kèm lịch sử xóa hoặc gộp ô logic cần rà soát riêng.');
 for(const [id,value] of before)if(from.get(id)!==value||into.get(id)!==value)throw Error('Lịch sử thứ tự không cùng mốc.');
 const affected=new Map<string,{tableId:string;axis:Axis}>();
 for(const [id,value] of from)if(!before.has(id)){
  const [tableId,,axis]=JSON.parse(value) as [string,string,Axis];
  affected.set(tableId+':'+axis,{tableId,axis});
 }
 const paths=(d:Y.Doc)=>new Map(projectExperimentalDocument(d).tables.filter(t=>t.tableId).map(t=>[t.tableId!,t.path]));
 const bp=paths(base),sp=paths(source),tp=paths(target);
 return [...affected.values()].filter(v=>{const path=tp.get(v.tableId);return !path||!structuralPaths.has(path.join('-'));}).sort((a,b)=>(a.tableId+':'+a.axis).localeCompare(b.tableId+':'+b.axis)).map(({tableId,axis})=>{
  const b=bp.get(tableId),s=sp.get(tableId),t=tp.get(tableId);
  if(!b||!s||!t)throw Error('Bảng đã bị xóa hoặc thay thế.');
  const bd=inspectExperimentalOrder(base,b),sd=inspectExperimentalOrder(source,s),td=inspectExperimentalOrder(target,t);
  if([bd,sd,td].some(v=>v.status!=='ready'||v.topology!==bd.topology))throw Error('Cần duyệt xung đột hoặc thay đổi cấu trúc bảng trước khi hợp nhất.');
  const original=experimentalEffectiveOrder(base,b,axis),proposed=experimentalEffectiveOrder(source,s,axis),current=experimentalEffectiveOrder(target,t,axis);
  const hasVisibility=[bd,sd,td].some(d=>axes.some(a=>d.hidden[a].length));
  const hasJoin=[bd,sd,td].some(d=>d.joined.length);
  let visibility:{hidden:Hidden[];preview:{original:PMNode;proposed:PMNode;current:PMNode}}|undefined;
  if(hasVisibility){
   if([...affected.values()].filter(v=>v.tableId===tableId).length!==1)throw Error('Duyệt từng trục xóa logic riêng biệt trước khi hợp nhất.');
   const raw=snapshot(target,t),hidden={...td.hidden,[axis]:sd.hidden[axis]};
   if(!hiddenValid(raw,axis,hidden[axis]))throw Error('Vùng định xóa ở nhánh đích đã thay đổi. Giữ dữ liệu và rà soát lại trước khi hợp nhất.');
   const orders={row:experimentalEffectiveOrder(target,t,'row'),column:experimentalEffectiveOrder(target,t,'column'),[axis]:proposed};
   const projected=permuteTable(permuteTable(raw.table,'row',indices(raw.keys.row,orders.row)),'column',indices(raw.keys.column,orders.column));
   visibility={hidden:sd.hidden[axis],preview:{original:bd.table,proposed:projectVisibility(raw,projected,orders,hidden),current:td.table}};
  }
  let cellMerge:{joined:Joined;preview:{original:PMNode;proposed:PMNode;current:PMNode}}|undefined;
  if(hasJoin){
   if(hasVisibility||[...affected.values()].filter(v=>v.tableId===tableId).length!==1)throw Error('Cần duyệt riêng gộp/tách ô logic.');
   const raw=snapshot(target,t),joined=axis==='row'?sd.joined:td.joined;
   const orders={row:experimentalEffectiveOrder(target,t,'row'),column:experimentalEffectiveOrder(target,t,'column'),[axis]:proposed};
   const projected=permuteTable(permuteTable(raw.table,'row',indices(raw.keys.row,orders.row)),'column',indices(raw.keys.column,orders.column));
   cellMerge={joined,preview:{original:bd.table,proposed:projectJoined(raw,projected,orders,joined),current:td.table}};
  }
  return {id:tableId+':'+axis,tableId,axis,path:t,original,proposed,current,expected:td,visibility,cellMerge};
 });
}
export type ExperimentalOrderMergeChoice={id:string;action:'source'|'target'};
export function applyExperimentalOrderMerge(base:Y.Doc,source:Y.Doc,target:Y.Doc,choices:ExperimentalOrderMergeChoice[],makeId:()=>string){
 // Stage every reviewed change: Yjs transactions do not roll back on throw.
 const staged=new Y.Doc();
 try{
  Y.applyUpdate(staged,Y.encodeStateAsUpdate(target));
  const result=applyExperimentalOrderMergeStaged(base,source,staged,choices,makeId);
  Y.applyUpdate(target,Y.encodeStateAsUpdate(staged,Y.encodeStateVector(target)),'reviewed-table-merge');
  return result;
 }finally{staged.destroy();}
}
function applyExperimentalOrderMergeStaged(base:Y.Doc,source:Y.Doc,target:Y.Doc,choices:ExperimentalOrderMergeChoice[],makeId:()=>string){
 const plans=planExperimentalOrderMerge(base,source,target),contentPlans=planExperimentalContentMerge(base,source,target);
 const all=[...plans,...contentPlans],map=new Map(choices.map(c=>[c.id,c.action]));
 if(!all.length||map.size!==choices.length||map.size!==all.length||all.some(p=>!['source','target'].includes(map.get(p.id)??'')))throw Error('Cần chọn từng yêu cầu thứ tự và nội dung.');
 const before=captureExperimentalOrderLog(target);
 const chartBase=new Y.Doc();
 try{
 Y.applyUpdate(chartBase,Y.encodeStateAsUpdate(target));
 let expected=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(target,'content'));
 const replace=(node:PMNode,path:number[],value:PMNode):PMNode=>{
  if(!path.length)return value;
  const children:PMNode[]=[];node.forEach((child,_offset,i)=>children.push(i===path[0]?replace(child,path.slice(1),value):child));
  return node.copy(Fragment.fromArray(children));
 };
 for(const originalPatch of contentPlans)if(map.get(originalPatch.id)==='source'){
  const patch=originalPatch.afterPath&&map.get('content:'+originalPatch.path[0])==='source'?{...originalPatch,path:originalPatch.afterPath}:originalPatch;
  applyExperimentalContentChoice(target,patch);
  expected=replace(expected,patch.path,patch.proposed);
  if(patch.order){
   const current=inspectExperimentalOrder(target,patch.path);
   const orders={row:patch.order.row.map(i=>current.keys.row[i]!),column:patch.order.column.map(i=>current.keys.column[i]!)};
   if(current.status==='stale'){
    reviewExperimentalTopology(target,patch.path,current,orders,{row:makeId(),column:makeId()});
   }else if(current.status==='ready'){
    for(const axis of ['row','column'] as const){
     if(!same(experimentalEffectiveOrder(target,patch.path,axis),orders[axis]))proposeExperimentalOrder(target,patch.path,inspectExperimentalOrder(target,patch.path),axis,orders[axis],makeId());
    }
   }else throw Error('Invalid topology after reviewed insertion');
   const actual=inspectExperimentalOrder(target,patch.path);
   if(actual.status!=='ready'||!patch.preview||!actual.table.eq(patch.preview.proposed))throw Error('Inserted table projection differs from reviewed candidate');
  }
 }
 expected.check();
 if(!expected.eq(editorSchema.nodeFromJSON(yDocToProsemirrorJSON(target,'content'))))throw Error('Nội dung hợp nhất không trùng phương án đã duyệt.');

 for(const plan of plans){
  const action=map.get(plan.id)!;
  if(action==='target'||same(plan.current,plan.proposed)&&(!plan.visibility||sameHidden(plan.expected.hidden[plan.axis],plan.visibility.hidden))&&(!plan.cellMerge||sameJoined(plan.expected.joined,plan.cellMerge.joined)))continue;
  // Re-inspect after an earlier axis in this same atomic review.
  const current=inspectExperimentalOrder(target,plan.path);
  if(current.tableId!==plan.tableId||current.topology!==plan.expected.topology)throw Error('Bảng đã thay đổi.');
  if(plan.visibility){
   const next=reviewExperimentalVisibility(target,plan.path,current,plan.axis,plan.visibility.hidden.map(h=>h.key),makeId(),plan.proposed);
   if(next.status!=='ready'||!next.table.eq(plan.visibility.preview.proposed))throw Error('Bản xóa logic không trùng phương án đã duyệt.');
  }else if(plan.cellMerge){
   if(plan.axis==='row')reviewExperimentalCellMerge(target,plan.path,current,plan.cellMerge.joined,makeId(),plan.proposed);
   else proposeExperimentalOrder(target,plan.path,current,plan.axis,plan.proposed,makeId());
   const next=inspectExperimentalOrder(target,plan.path);
   if(next.status!=='ready'||!next.table.eq(plan.cellMerge.preview.proposed))throw Error('Bản gộp ô không trùng phương án đã duyệt.');
  }else proposeExperimentalOrder(target,plan.path,current,plan.axis,plan.proposed,makeId());
 }
 // Derived chart binding repair is part of accepting the structural
 // candidate. Keep target cached data and non-source chart attributes.
 if(contentPlans.some(p=>p.order&&map.get(p.id)==='source')){
  const rawBefore=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(chartBase,'content'));
  const rawAfter=editorSchema.nodeFromJSON(yDocToProsemirrorJSON(target,'content'));
  const beforeXml=elements(chartBase.getXmlFragment('content')),afterXml=elements(target.getXmlFragment('content'));
  for(let i=0;i<rawBefore.childCount;i++){
   const node=rawBefore.child(i);
   if(node.type.name!=='chartBlock')continue;
   const chart=parseVisual('chart',node.attrs.data);
   if(!chart?.source||chart.source.invalidated)continue;
   const j=afterXml.findIndex(x=>identity(x)===identity(beforeXml[i]!));
   if(j<0||!rawAfter.child(j).eq(node))throw Error('Biểu đồ đích đã thay đổi trong hợp nhất cấu trúc.');
   const source=physicalChartRemap(chartBase,target,chart.source);
   if(canonical(source)===canonical(chart.source))continue;
   const next={...chart,source};if(!validChart(next))throw Error('Nguồn biểu đồ sau hợp nhất không hợp lệ.');
   const data=JSON.stringify(next);
   afterXml[j]!.setAttribute('data',data);
   expected=replace(expected,[j],node.type.create({...node.attrs,data},node.content,node.marks));
  }
 }
 if(!expected.eq(editorSchema.nodeFromJSON(yDocToProsemirrorJSON(target,'content'))))throw Error('Nội dung biểu đồ không trùng phương án hợp nhất.');
 validateExperimentalOrderTransition(before,target,true);
 experimentalExportSnapshot(target,expected.toJSON());
 return all.map(p=>({id:p.id,action:map.get(p.id)!}));
 }finally{chartBase.destroy();}
}
/** Restore saved text and logical table state as new edits. Stage the whole
 * operation; neither Yjs history nor surviving structural anchors are replaced.
 * Aligned plain-grid changes retain surviving anchors, but deleted nodes
 * receive fresh identities when recreated from an explicit saved version. */
export function restoreExperimentalOrder(current:Y.Doc,saved:Y.Doc,makeId:()=>string){
 const staged=new Y.Doc();
 try{
  Y.applyUpdate(staged,Y.encodeStateAsUpdate(current));
  restoreExperimentalOrderStaged(staged,saved,makeId);
  Y.applyUpdate(current,Y.encodeStateAsUpdate(staged,Y.encodeStateVector(current)),'reviewed-table-restore');
 }finally{staged.destroy();}
}
function restoreExperimentalOrderStaged(current:Y.Doc,saved:Y.Doc,makeId:()=>string){
 const raw=(d:Y.Doc)=>editorSchema.nodeFromJSON(yDocToProsemirrorJSON(d,'content'));
 const original=raw(current),desired=raw(saved);
 const before=captureExperimentalOrderLog(current),savedLog=captureExperimentalOrderLog(saved);
 const protectedTopology=captureExperimentalProtectedTopology(current);
 for(const [id,value] of savedLog)if(before.get(id)!==value)throw Error('Phiên bản không thuộc lịch sử thứ tự hiện tại.');
 const affected=new Set<string>();
 for(const value of before.values())affected.add(JSON.parse(value)[0]);
 const paths=(d:Y.Doc)=>new Map(projectExperimentalDocument(d).tables.filter(t=>t.tableId).map(t=>[t.tableId!,t.path]));
 const cp=paths(current),sp=paths(saved);
 const tables:{path:number[];savedPath:number[];current:Decision;saved:Decision}[]=[];
 for(const id of affected){
  const c=cp.get(id),s=sp.get(id);
  if(!c||!s)throw Error('Không còn định danh bảng để khôi phục.');
  const cd=inspectExperimentalOrder(current,c),sd=inspectExperimentalOrder(saved,s);
  if(cd.status!=='ready'||sd.status!=='ready')throw Error('Cần xử lý cấu trúc hoặc xung đột trước khi khôi phục.');
  if(cd.topology!==sd.topology&&(protectedTopology.has(id)||sd.joined.length||axes.some(a=>sd.hidden[a].length)))throw Error('Hiện lại hàng/cột và tách ô logic trước khi khôi phục cấu trúc vật lý.');
  tables.push({path:c,savedPath:s,current:cd,saved:sd});
 }
 // Restore only aligned rectangular row/cell additions or removals. An
 // explicit version restore can remove newer data; the server keeps the
 // exact pre-restore checkpoint. Missing historical anchors are cloned as
 // new edits, never represented as resurrected Yjs identities.
 function patch(a:PMNode,b:PMNode,x:Y.XmlElement|Y.XmlFragment,y:Y.XmlElement|Y.XmlFragment,mode:'plain'|'spanRows'|'none'='none'){
  if(!a.sameMarkup(b)){
   // An explicit version restore can restore a saved valid chart binding
   // (and its cached data) on the same integrated chart node.
   if(a.type.name==='chartBlock'&&a.type===b.type&&a.hasMarkup(b.type,{...b.attrs,data:a.attrs.data},b.marks)&&parseVisual('chart',b.attrs.data)&&x instanceof Y.XmlElement){
    x.setAttribute('data',b.attrs.data);return;
   }
   const spanCell=mode==='spanRows'&&['tableCell','tableHeader'].includes(a.type.name)&&a.type===b.type&&a.hasMarkup(b.type,{...b.attrs,rowspan:a.attrs.rowspan},b.marks);
   if(!spanCell||!(x instanceof Y.XmlElement)||!(y instanceof Y.XmlElement))throw Error('Khôi phục thay đổi thuộc tính hoặc loại khối chưa được hỗ trợ.');
   const value=y.getAttribute('rowspan');
   if(value===undefined)x.removeAttribute('rowspan');else x.setAttribute('rowspan',value);
  }
  if(a.isTextblock){
   if(!a.eq(b)&&[a,b].some(n=>n.content.content.some(child=>!child.isText)))throw Error('Khôi phục đối tượng nội tuyến cần rà soát riêng.');
   if(!a.eq(b))updateYFragment(current,x,b,{mapping:new Map(),isOMark:new Map()});
   return;
  }
  if(a.isLeaf){if(!a.eq(b))throw Error('Khôi phục đối tượng cần rà soát riêng.');return;}
  const ac=elements(x),bc=elements(y),ai=ac.map(identity),bi=bc.map(identity);
  if(ac.length!==a.childCount||bc.length!==b.childCount)throw Error('Khôi phục cấu trúc XML không trùng.');
  const isPlain=(n:PMNode)=>n.type.name==='table'&&!TableMap.get(n).problems?.length&&n.content.content.every(r=>r.content.content.every(c=>c.attrs.rowspan===1&&c.attrs.colspan===1));
  let nextMode:'plain'|'spanRows'|'none'='none';
  if(a.type.name==='table'){
   if(isPlain(a)&&isPlain(b))nextMode='plain';
   else{
    const grid=(n:PMNode,children:Y.XmlElement[])=>{
     const map=TableMap.get(n),ids=new Map<number,string>();
     if(map.problems?.length||map.width*map.height>4096)throw Error('Cấu trúc gộp ô không hợp lệ.');
     n.forEach((row,offset,i)=>row.forEach((_cell,off,j)=>ids.set(offset+1+off,identity(elements(children[i]!)[j]!))));
     return {width:map.width,slots:map.map.map((off,i)=>JSON.stringify([ids.get(off),i%map.width-map.findCell(off).left]))};
    };
    const ga=grid(a,ac),gb=grid(b,bc);
    const common=ai.filter(id=>bi.includes(id));
    // Existing row/column slots must still refer to exactly the same cell
    // and horizontal offset. Only inserted/deleted rows may alter rowspan.
    if(ga.width===gb.width&&common.length&&common.every(id=>{
     const i=ai.indexOf(id),j=bi.indexOf(id);
     return same(ga.slots.slice(i*ga.width,(i+1)*ga.width),gb.slots.slice(j*gb.width,(j+1)*gb.width));
    }))nextMode='spanRows';
   }
  }else if(a.type.name==='tableRow')nextMode=mode;
  const canResize=a.type.name==='table'&&nextMode!=='none'||a.type.name==='tableRow'&&mode==='plain';
  if(!same(ai,bi)){
   const common=ai.filter(id=>bi.includes(id));
   if(!canResize||!common.length||!same(common,bi.filter(id=>ai.includes(id)))||common.length!==Math.min(ai.length,bi.length))throw Error('Khôi phục thay đổi cấu trúc vật lý cần rà soát riêng.');
  }
  // Patch survivors before insertion/removal; their integrated types stay.
  for(let i=0;i<ai.length;i++){
   const j=bi.indexOf(ai[i]!);
   if(j>=0)patch(a.child(i),b.child(j),ac[i]!,bc[j]!,nextMode);
  }
  for(let i=ai.length-1;i>=0;i--)if(!bi.includes(ai[i]!))x.delete(i,1);
  for(let j=0;j<bi.length;j++)if(!ai.includes(bi[j]!))x.insert(j,[bc[j]!.clone()]);
 }
 const x=current.getXmlFragment('content'),y=saved.getXmlFragment('content');
 patch(original,desired,x,y);
 if(!raw(current).eq(desired))throw Error('Nội dung khôi phục không trùng phiên bản đã lưu.');
 const plans:Intent[]=[];
 for(const table of tables){
  const {current:cd,saved:sd,savedPath}=table;
  const path=paths(current).get(cd.tableId);
  if(!path)throw Error('Bảng không còn định danh sau khôi phục.');
  const next=snapshot(current,path);
  for(const axis of axes){
   const desiredOrder=experimentalEffectiveOrder(saved,savedPath,axis);
   const order=indices(sd.keys[axis],desiredOrder).map(i=>next.keys[axis][i]!);
   const hidden=sd.hidden[axis],joined=axis==='row'?sd.joined:[];
   if(next.topology===cd.topology&&same(order,cd.heads[axis].length?current.getMap<Intent>(FIELD).get(cd.heads[axis][0]!)!.order:cd.keys[axis])&&sameHidden(cd.hidden[axis],hidden)&&(axis!=='row'||sameJoined(cd.joined,joined)))continue;
   plans.push({tableId:cd.tableId,topology:next.topology,axis,order,parents:[...cd.heads[axis]],...(hidden.length?{hidden}:{}),...(joined.length?{joined}:{})});
  }
 }
 const log=current.getMap<Intent>(FIELD);
 for(const intent of plans){
  const id=makeId();
  if(!/^[a-zA-Z0-9_-]{1,100}$/.test(id)||log.has(id)||log.size>=512)throw Error('Lịch sử đã đầy hoặc ID không hợp lệ.');
  log.set(id,intent);
 }
 validateExperimentalOrderTransition(before,current,true);
 validateExperimentalProtectedTopology(protectedTopology,current);
 const actual=experimentalExportSnapshot(current,desired.toJSON())??desired.toJSON();
 const expected=experimentalExportSnapshot(saved,desired.toJSON())??desired.toJSON();
 if(!editorSchema.nodeFromJSON(actual).eq(editorSchema.nodeFromJSON(expected)))throw Error('Bản chiếu khôi phục không trùng phiên bản đã lưu.');
}


/** Validate an additive rich subtree edit by integrated identity.
 * Existing destination children must have the original identity/order;
 * source can add siblings but cannot delete or recreate any original node. */
function checkCellTextChanges(original:PMNode,proposed:PMNode,current:PMNode,anchors:Y.XmlElement[]){
 if(proposed.eq(current))return;
 if(!original.sameMarkup(proposed)||!original.sameMarkup(current))throw Error('Cell block markup changed');
 if(original.isTextblock){
  if([original,proposed,current].some(n=>n.content.content.some(child=>!child.isText)))throw Error('Inline objects need separate review');
  return;
 }
 if(original.isLeaf||original.childCount>proposed.childCount||original.childCount!==current.childCount)throw Error('Cell block structure changed');
 const lists=anchors.map(elements),ids=lists.map(l=>l.map(identity));
 if(lists.some((l,j)=>l.length!==[original,proposed,current][j]!.childCount)||!same(ids[0]!,ids[2]!)||!same(ids[1]!.filter(id=>ids[0]!.includes(id)),ids[0]!))throw Error('Cell block identity changed');
 if(original.type.name==='table'&&[original,proposed,current].some(n=>n.content.content.some(r=>r.content.content.some(c=>c.attrs.rowspan!==1||c.attrs.colspan!==1))))throw Error('Nested physical spans need separate review');
 for(let i=0;i<original.childCount;i++){
  const j=ids[1]!.indexOf(ids[0]![i]!);
  checkCellTextChanges(original.child(i),proposed.child(j),current.child(i),[lists[0]![i]!,lists[1]![j]!,lists[2]![i]!]);
 }
}
function applyCellTextChanges(doc:Y.Doc,xml:Y.XmlElement,current:PMNode,proposed:PMNode,source:Y.XmlElement){
 if(current.eq(proposed))return;
 if(current.isTextblock){
  updateYFragment(doc,xml,proposed,{mapping:new Map(),isOMark:new Map()});
  return;
 }
 const children=elements(xml),from=elements(source),ids=children.map(identity);
 if(children.length!==current.childCount||from.length!==proposed.childCount||!same(from.map(identity).filter(id=>ids.includes(id)),ids))throw Error('Reviewed rich subtree anchors changed');
 for(let j=0;j<from.length;j++){
  const existing=ids.indexOf(identity(from[j]!));
  if(existing<0)xml.insert(j,[from[j]!.clone()]);
  else applyCellTextChanges(doc,children[existing]!,current.child(existing),proposed.child(j),from[j]!);
 }
}
/** Bounded mixed-content review. Same top-level anchors; edit existing cells
 * by identity, append rows, or insert columns in an unmerged grid after an
 * explicit topology review. Destructive or ambiguous migrations fail closed. */
export function planExperimentalContentMerge(base:Y.Doc,source:Y.Doc,target:Y.Doc){
 const raw=(d:Y.Doc)=>editorSchema.nodeFromJSON(yDocToProsemirrorJSON(d,'content'));
 const b=raw(base),s=raw(source),t=raw(target);
 if(b.eq(s))return [];
 const xml=[base,source,target].map(d=>elements(d.getXmlFragment('content')));
 const ids=xml.map(list=>list.map(identity));
 if(!same(ids[0]!,ids[1]!)||!same(ids[0]!,ids[2]!))throw Error('Chưa hỗ trợ thêm, xóa hoặc đổi vị trí khối cấp tài liệu trong hợp nhất hỗn hợp.');
 const ordered=new Set([...captureExperimentalOrderLog(base).values(),...captureExperimentalOrderLog(source).values(),...captureExperimentalOrderLog(target).values()].map(v=>JSON.parse(v)[0] as string));
 type Patch={id:string;path:number[];kind:'cell'|'block'|'appendRows'|'insertCells';original:PMNode;proposed:PMNode;current:PMNode;tableNumber:number;label:string;order?:Record<Axis,number[]>;insertions?:{row:number;index:number}[];rowInsertions?:number[];afterPath?:number[];cellSource?:Y.XmlElement;cellEdits?:{row:number;column:number;source:Y.XmlElement}[];spanEdits?:{row:number;column:number;attrs:Record<string,unknown>}[];preview?:{original:PMNode;proposed:PMNode;current:PMNode}};
 const patches:Patch[]=[];
 const sourceAnchors=new WeakMap<PMNode,Y.XmlElement>();
 // Additive migration may include source edits in existing cells, provided
 // the destination has not independently changed that cell. Divergence
 // gets a separate explicit cell choice with both physical paths.
 const mergeSurvivingCell=(original:PMNode,proposed:PMNode,current:PMNode,anchors:Y.XmlElement[],conflicts:Patch[],path:number[],afterPath:number[])=>{
  if(original.eq(proposed)||proposed.eq(current))return current;
  checkCellTextChanges(original,proposed,current,anchors);
  sourceAnchors.set(proposed,anchors[1]!);
  if(!original.eq(current)){
   conflicts.push({id:'content:'+path.join('-'),path,afterPath,kind:'cell',original,proposed,current,cellSource:anchors[1]!,tableNumber:path[0]!+1,label:'Xung đột ô đích hàng '+(path[1]!+1)+' cột '+(path[2]!+1)+' (duyệt riêng)'});
   return current;
  }
  return proposed;
 };
 const containsOrdered=(el:Y.XmlElement):boolean=>ordered.has(identity(el))||el.toArray().some(n=>n instanceof Y.XmlElement&&containsOrdered(n));
 const append=(a:PMNode,p:PMNode,c:PMNode,path:number[],kind:Patch['kind'],label:string)=>{
  if(a.eq(p)||p.eq(c))return;
  if(patches.length>=128)throw Error('Quá nhiều vùng nội dung cần duyệt.');
  patches.push({id:'content:'+path.join('-'),path,kind,original:a,proposed:p,current:c,tableNumber:path[0]!+1,label});
 };
 for(let i=0;i<b.childCount;i++){
  const a=b.child(i),p=s.child(i),c=t.child(i);
  if(a.type.name==='chartBlock'&&p.type===a.type&&c.type===a.type){
   const original=parseVisual('chart',a.attrs.data),proposed=parseVisual('chart',p.attrs.data);
   if(original?.source&&proposed?.source){
    const mapped=physicalChartRemap(base,source,original.source);
    // A source-side automatic column remap is derived from its table, not
    // an independent chart choice. Recalculate only against the accepted
    // target grid later. Other chart edits still need separate review.
    if(canonical({...original,source:mapped})===canonical(proposed))continue;
   }
  }
  if(a.eq(p)||p.eq(c)&&a.type.name!=='table')continue;
  const [be,se,te]=xml.map(nodes=>nodes[i]!) as [Y.XmlElement,Y.XmlElement,Y.XmlElement];
  if(a.type!==p.type||a.type!==c.type)throw Error('Loại khối đã thay đổi.');
  if(a.type.name==='table'){
   const bd=snapshot(base,i),sd=snapshot(source,i),td=snapshot(target,i);
   if(bd.topology===sd.topology&&bd.topology===td.topology){
    if(!a.sameMarkup(p)||!a.sameMarkup(c))throw Error('Thuộc tính bảng thay đổi; cần duyệt riêng.');
    for(let j=0;j<a.childCount;j++){
     const ar=a.child(j),pr=p.child(j),cr=c.child(j);
     if(!ar.sameMarkup(pr)||!ar.sameMarkup(cr))throw Error('Thuộc tính hàng thay đổi.');
     for(let k=0;k<ar.childCount;k++){
      const ac=ar.child(k),pc=pr.child(k),cc=cr.child(k);
      if(ac.eq(pc)||pc.eq(cc))continue;
      const ce=elements(elements(te)[j]!)[k]!;
      if(containsOrdered(ce)||!ac.sameMarkup(pc)||!ac.sameMarkup(cc))throw Error('Ô có cấu trúc hoặc bảng lồng cần duyệt riêng.');
      checkCellTextChanges(ac,pc,cc,[be,se,te].map(e=>elements(elements(e)[j]!)[k]!));
      append(ac,pc,cc,[i,j,k],'cell','Ô nguồn hàng '+(j+1)+' cột '+(k+1));
      patches[patches.length-1]!.cellSource=elements(elements(se)[j]!)[k]!;
     }
    }
   }else{
    // Single-axis additive insertion in a physically merged grid. Prove
    // that every old slot still belongs to its original cell. A span may
    // grow across inserted slots, but may not absorb another old identity.
    const spanGrid=[a,p,c].map(n=>TableMap.get(n));
    const hasSpans=[a,p,c].some(n=>n.content.content.some(row=>row.content.content.some(cell=>cell.attrs.rowspan!==1||cell.attrs.colspan!==1)));
    const rowGrowth=spanGrid[1]!.height>spanGrid[0]!.height&&spanGrid[1]!.width===spanGrid[0]!.width;
    const colGrowth=spanGrid[1]!.width>spanGrid[0]!.width&&spanGrid[1]!.height===spanGrid[0]!.height;
    const spanSplit=spanGrid[1]!.height===spanGrid[0]!.height&&spanGrid[1]!.width===spanGrid[0]!.width&&same(bd.keys.row,sd.keys.row);
    if(hasSpans&&ordered.has(bd.tableId)&&bd.topology===td.topology&&(rowGrowth||colGrowth||spanSplit)&&a.sameMarkup(p)&&a.sameMarkup(c)){
     const so=inspectExperimentalOrder(source,i),to=inspectExperimentalOrder(target,i);
     if(so.status!=='ready'||to.status!=='ready'||!so.heads.row.length||!so.heads.column.length)throw Error('Review physical span topology before merge');
     if([be,se,te].some(e=>elements(e).some(containsOrdered)))throw Error('Nested ordered table requires separate review');
     const [oldRows,oldGrid,,ow]=JSON.parse(bd.topology) as [string[],string[],number,number,number];
     const [newRows,newGrid,,nw]=JSON.parse(sd.topology) as [string[],string[],number,number,number];
     if(!same(newRows.filter(k=>oldRows.includes(k)),oldRows))throw Error('Physical span insertion removed or reordered old rows');
     const ri=oldRows.map(k=>newRows.indexOf(k));
     const idOf=(slot:string)=>JSON.parse(slot)[0] as string;
     const ci=Array.from({length:ow},(_,col)=>{
      if(rowGrowth||spanSplit)return col;
      const matches=new Set<number>();
      for(let r=0;r<oldRows.length;r++){
       const old=oldGrid[r*ow+col]!,id=idOf(old);
       const oldSlots=oldGrid.slice(r*ow,(r+1)*ow).filter(s=>idOf(s)===id);
       const nextSlots=newGrid.slice(ri[r]!*nw,(ri[r]!+1)*nw);
       const found=nextSlots.map((s,k)=>idOf(s)===id?k:-1).filter(k=>k>=0);
       // An unchanged-width span gives an exact offset witness. An
       // expanded span alone cannot identify its previous column slots.
       if(found.length===oldSlots.length){
        const k=nextSlots.indexOf(old);
        if(k>=0)matches.add(k);
       }
      }
      if(matches.size!==1)throw Error('No unique surviving column witness for span insertion');
      return [...matches][0]!;
     });
     if(ci.some((k,j)=>j>0&&k<=ci[j-1]!))throw Error('Old column order changed');
     const oldOwners=new Set(oldGrid.map(idOf)),newOwners=new Map<string,string>();
     for(let r=0;r<oldRows.length;r++)for(let k=0;k<ow;k++){
      const oldSlot=oldGrid[r*ow+k]!,nextSlot=newGrid[ri[r]!*nw+ci[k]!]!;
      const oldId=idOf(oldSlot),newId=idOf(nextSlot);
      if(oldId===newId)continue;
      if(!spanSplit)throw Error('Span insertion changed ownership of an old slot');
      const [,dr,dc]=JSON.parse(oldSlot) as [string,number,number];
      // A split may partition an original cell, but its top-left anchor
      // must remain. No existing cell may absorb another old identity.
      if(dr===0&&dc===0||oldOwners.has(newId)||newOwners.has(newId)&&newOwners.get(newId)!==oldId)throw Error('Physical split crosses or removes an old anchor');
      newOwners.set(newId,oldId);
     }
     if(spanSplit&&!newOwners.size)throw Error('No proven physical span partition');
     const rowInsertions:number[]=[],insertions:{row:number;index:number}[]=[],cellEdits:{row:number;column:number;source:Y.XmlElement}[]=[],spanEdits:{row:number;column:number;attrs:Record<string,unknown>}[]=[],conflicts:Patch[]=[];
     const rows=newRows.map((key,j)=>{
      const oldIndex=oldRows.indexOf(key);
      if(oldIndex<0){rowInsertions.push(j);return p.child(j);}
      const ar=a.child(oldIndex),pr=p.child(j),cr=c.child(oldIndex);
      const [oldCells,newCells,destCells]=[elements(elements(be)[oldIndex]!),elements(elements(se)[j]!),elements(elements(te)[oldIndex]!)];
      const ids=oldCells!.map(identity),nextIds=newCells!.map(identity);
      if(!ar.sameMarkup(pr)||!ar.sameMarkup(cr)||!same(ids,destCells!.map(identity))||!same(nextIds.filter(id=>ids.includes(id)),ids))throw Error('Span insertion changed old row or cell identities');
      const cells=nextIds.map((id,k)=>{
       const old=ids.indexOf(id),pc=pr.child(k);
       if(old<0){insertions.push({row:j,index:k});return pc;}
       const ac=ar.child(old),cc=cr.child(old),anchors=[oldCells![old]!,newCells![k]!,destCells![old]!];
       const attr=rowGrowth?'rowspan':'colspan';
       if(ac.sameMarkup(pc)){
        const value=mergeSurvivingCell(ac,pc,cc,anchors,conflicts,[i,oldIndex,old],[i,j,k]);
        if(!value.eq(cc))cellEdits.push({row:j,column:k,source:anchors[1]!});
        return value;
       }
       const changedAttrs:Record<string,unknown>=spanSplit?{rowspan:pc.attrs.rowspan,colspan:pc.attrs.colspan,colwidth:pc.attrs.colwidth}:{[attr]:pc.attrs[attr]};
       const oldAttrs=Object.fromEntries(Object.keys(changedAttrs).map(key=>[key,ac.attrs[key]]));
       const width=ac.attrs.colwidth;
       const validShrink=pc.attrs.rowspan<=ac.attrs.rowspan&&pc.attrs.colspan<=ac.attrs.colspan&&(pc.attrs.rowspan<ac.attrs.rowspan||pc.attrs.colspan<ac.attrs.colspan)&&canonical(pc.attrs.colwidth)===canonical(Array.isArray(width)?width.slice(0,pc.attrs.colspan):width);
       if(!ac.sameMarkup(cc)||!ac.hasMarkup(pc.type,{...pc.attrs,...oldAttrs},pc.marks)||!(spanSplit?validShrink:pc.attrs[attr]>ac.attrs[attr]))throw Error('Unsupported physical span attribute change');
       const normalized=pc.type.create(ac.attrs,pc.content,pc.marks);
       // Simultaneous edits to an expanded cell need the mixed-topology
       // review path; do not choose either branch silently.
       if(!normalized.eq(ac)&&!cc.eq(ac)&&!normalized.eq(cc))throw Error('Expanded cell has competing content edits');
       checkCellTextChanges(ac,normalized,cc,anchors);
       const value=pc.type.create(pc.attrs,normalized.eq(ac)?cc.content:pc.content,pc.marks);
       spanEdits.push({row:j,column:k,attrs:changedAttrs});
       if(!value.content.eq(cc.content))cellEdits.push({row:j,column:k,source:anchors[1]!});
       return value;
      });
      return cr.copy(Fragment.fromArray(cells));
     });
     const proposed=c.copy(Fragment.fromArray(rows));proposed.check();
     const g=TableMap.get(proposed);
     if(g.problems?.length||g.width!==nw||g.height!==newRows.length||g.width*g.height>4096)throw Error('Invalid expanded physical span grid');
     const order={row:indices(sd.keys.row,experimentalEffectiveOrder(source,i,'row')),column:indices(sd.keys.column,experimentalEffectiveOrder(source,i,'column'))};
     const projected=permuteTable(permuteTable(proposed,'row',order.row),'column',order.column);
     append(a,proposed,c,[i],rowGrowth?'appendRows':'insertCells',spanSplit?'Duyệt tách ô vật lý, giữ định danh ô gốc':'Duyệt chèn hàng/cột qua ô gộp vật lý, giữ định danh ô cũ');
     Object.assign(patches[patches.length-1]!,{order,rowInsertions,insertions,spanEdits,cellEdits,preview:{original:inspectExperimentalOrder(base,i).table,proposed:projected,current:to.table}});
     if(patches.length+conflicts.length>128)throw Error('Too many reviewed regions');
     patches.push(...conflicts);
     continue;
    }
    // Additive Cartesian union of independently reviewed rectangular grids.
    // Column identity is anchored in a surviving base row, not the first
    // physical row (which may itself be new). Every base-row mapping must agree.
    if(ordered.has(bd.tableId)&&bd.topology!==sd.topology&&(bd.topology!==td.topology||p.childCount>a.childCount&&TableMap.get(p).width>TableMap.get(a).width)&&a.sameMarkup(p)&&a.sameMarkup(c)){
     const grids=[a,p,c].map(n=>TableMap.get(n));
     const plain=(n:PMNode)=>n.content.content.every(row=>row.content.content.every(cell=>cell.attrs.rowspan===1&&cell.attrs.colspan===1));
     if(![a,p,c].every(plain)||grids.some(g=>g.width<grids[0]!.width||g.height<grids[0]!.height))throw Error('Concurrent additive topology requires unmerged grids');
     if([be,se,te].some(e=>elements(e).some(containsOrdered)))throw Error('Nested ordered table requires separate review');
     const so=inspectExperimentalOrder(source,i),to=inspectExperimentalOrder(target,i);
     if(so.status!=='ready'||to.status!=='ready'||!so.heads.row.length||!so.heads.column.length||bd.topology!==td.topology&&(!to.heads.row.length||!to.heads.column.length))throw Error('Review changed table topologies first');
     const baseRows=bd.keys.row;
     const rowLists=[baseRows,sd.keys.row,td.keys.row];
     if(rowLists.slice(1).some(keys=>!same(keys.filter(k=>baseRows.includes(k)),baseRows)))throw Error('Existing row identity/order changed');
     const anchorRows=[be,se,te].map((e,k)=>elements(e)[rowLists[k]!.indexOf(baseRows[0]!)]!);
     const columns=anchorRows.map(e=>elements(e).map(identity));
     const baseCols=columns[0]!;
     if(columns.slice(1).some(keys=>!same(keys.filter(k=>baseCols.includes(k)),baseCols)))throw Error('Existing column identity/order changed');
     for(let axis=0;axis<2;axis++){
      const lists=axis===0?rowLists:columns,common=lists[0]!;
      if(lists[1]!.some(k=>!common.includes(k)&&lists[2]!.includes(k)))throw Error('Shared newly inserted identity requires separate review');
     }
     // Validate the base cell identity at every mapped intersection.
     for(let j=0;j<baseRows.length;j++){
      const ar=a.child(j),baseCells=elements(elements(be)[j]!);
      for(let branch=1;branch<=2;branch++){
       const rowIndex=rowLists[branch]!.indexOf(baseRows[j]!);
       const rowNode=[a,p,c][branch]!.child(rowIndex);
       const cells=elements(elements([be,se,te][branch]!)[rowIndex]!);
       if(!ar.sameMarkup(rowNode)||baseCols.some((key,k)=>identity(cells[columns[branch]!.indexOf(key)]!)!==identity(baseCells[k]!)))throw Error('Existing cell identity or row attributes changed');
       if(!same(cells.map(identity).filter(id=>baseCells.some(e=>identity(e)===id)),baseCells.map(identity)))throw Error('Non-rectangular column insertion');
      }
     }
     // For physical axes retain destination order, adding source-only entries
     // at the next shared anchor. In a conflicting logical order, the reviewed
     // candidate explicitly takes source order while retaining target-only items.
     const combine=(from:string[],into:string[],common:string[])=>{
      const out=[...into];
      for(let j=0;j<from.length;j++){
       const key=from[j]!;
       if(common.includes(key))continue;
       const next=from.slice(j+1).find(k=>common.includes(k));
       out.splice(next===undefined?out.length:out.indexOf(next),0,key);
      }
      return out;
     };
     const logicalUnion=(from:string[],into:string[],common:string[])=>same(from.filter(k=>common.includes(k)),into.filter(k=>common.includes(k)))?combine(from,into,common):combine(into,from,common);
     const physicalRows=combine(rowLists[1]!,rowLists[2]!,baseRows);
     const physicalCols=combine(columns[1]!,columns[2]!,baseCols);
     if(physicalRows.length*physicalCols.length>4096)throw Error('Concurrent grid exceeds review limit');
     const logicalRows=logicalUnion(experimentalEffectiveOrder(source,i,'row'),experimentalEffectiveOrder(target,i,'row'),baseRows);
     const logicalColumns=logicalUnion(...([source,target].map((d,j)=>{
      const snap=[sd,td][j]!;
      return indices(snap.keys.column,experimentalEffectiveOrder(d,i,'column')).map(k=>columns[j+1]![k]!);
     }) as [string[],string[]]),baseCols);
     const rowInsertions:number[]=[],insertions:{row:number;index:number}[]=[],cellEdits:{row:number;column:number;source:Y.XmlElement}[]=[],conflicts:Patch[]=[];
     const rows=physicalRows.map((rowKey,j)=>{
      const [bi,si,ti]=rowLists.map(keys=>keys.indexOf(rowKey)) as [number,number,number];
      const ar=bi<0?null:a.child(bi),pr=si<0?null:p.child(si),cr=ti<0?null:c.child(ti);
      const rowNode=cr??pr!;
      if(!cr)rowInsertions.push(j);
      const cells=physicalCols.map((columnKey,k)=>{
       const [bc,sc,tc]=columns.map(keys=>keys.indexOf(columnKey)) as [number,number,number];
       const pc=pr&&sc>=0?pr.child(sc):null,cc=cr&&tc>=0?cr.child(tc):null;
       if(!cc&&cr)insertions.push({row:j,index:k});
       if(!pc&&!cc){
        // Neither branch authored the cross-intersection. Insert a blank cell,
        // never copy unrelated data into it. The preview shows the blank.
        const cellType=rowNode.content.content.every(n=>n.type.name==='tableHeader')?editorSchema.nodes.tableHeader:editorSchema.nodes.tableCell;
        const blank=cellType?.createAndFill();
        if(!blank)throw Error('Cannot create cross-intersection cell');
        return blank;
       }
       if(!cc)return pc!;
       if(!pc)return cc;
       if(!ar||bc<0)throw Error('Ambiguous shared new cell');
       const anchors=[elements(elements(be)[bi]!)[bc]!,elements(elements(se)[si]!)[sc]!,elements(elements(te)[ti]!)[tc]!];
       const value=mergeSurvivingCell(ar.child(bc),pc,cc,anchors,conflicts,[i,ti,tc],[i,j,k]);
       if(!value.eq(cc))cellEdits.push({row:j,column:k,source:sourceAnchors.get(value)!});
       return value;
      });
      return rowNode.copy(Fragment.fromArray(cells));
     });
     const proposed=c.copy(Fragment.fromArray(rows));proposed.check();
     const grid=TableMap.get(proposed);
     if(grid.problems?.length)throw Error('Invalid concurrent additive grid');
     const order={row:indices(physicalRows,logicalRows),column:indices(physicalCols,logicalColumns)};
     const projected=permuteTable(permuteTable(proposed,'row',order.row),'column',order.column);
     append(a,proposed,c,[i],'appendRows','Duyệt cấu trúc kết hợp hai nhánh (ưu tiên thứ tự nguồn khi bất đồng, giữ hàng/cột đích; giao điểm mới để trống)');
     Object.assign(patches[patches.length-1]!,{order,rowInsertions,insertions,cellEdits,preview:{original:inspectExperimentalOrder(base,i).table,proposed:projected,current:to.table}});
     if(patches.length+conflicts.length>128)throw Error('Too many reviewed regions');
     patches.push(...conflicts);
     continue;
    }
    // Add complete rows at stable physical positions; never recreate surviving
    // rows or cells. Middle insertion is restricted to unmerged grids.
    if(ordered.has(bd.tableId)&&bd.topology===td.topology&&p.childCount>a.childCount&&a.sameMarkup(p)&&a.sameMarkup(c)&&same(sd.keys.row.filter(key=>bd.keys.row.includes(key)),bd.keys.row)){
     const sourceOrder=inspectExperimentalOrder(source,i),targetOrder=inspectExperimentalOrder(target,i);
     if(sourceOrder.status!=='ready'||targetOrder.status!=='ready'||!sourceOrder.heads.row.length||!sourceOrder.heads.column.length)throw Error('Review changed table topology before merge');
     if([be,se,te].some(e=>elements(e).some(containsOrdered)))throw Error('Nested ordered table requires separate review');
     const rowInsertions:number[]=[],cellEdits:{row:number;column:number;source:Y.XmlElement}[]=[],conflicts:Patch[]=[];
     const rows=sd.keys.row.map((key,j)=>{
      const oldIndex=bd.keys.row.indexOf(key);
      if(oldIndex<0){rowInsertions.push(j);return p.child(j);}
      const ar=a.child(oldIndex),pr=p.child(j),cr=c.child(oldIndex);
      const [oldCells,newCells,destCells]=[elements(elements(be)[oldIndex]!),elements(elements(se)[j]!),elements(elements(te)[oldIndex]!)];
      if(!ar.sameMarkup(pr)||!same(oldCells!.map(identity),newCells!.map(identity))||!same(oldCells!.map(identity),destCells!.map(identity)))throw Error('Source changed existing row attributes or cell identity during row insertion');
      const cells=cr.content.content.map((cc,k)=>{
       const value=mergeSurvivingCell(ar.child(k),pr.child(k),cc,[oldCells![k]!,newCells![k]!,destCells![k]!],conflicts,[i,oldIndex,k],[i,j,k]);
       if(!value.eq(cc))cellEdits.push({row:j,column:k,source:sourceAnchors.get(value)!});
       return value;
      });
      return cr.copy(Fragment.fromArray(cells));
     });
     // A vertical span may survive insertion outside its covered rows.
     // Compare each old grid slot by stable cell identity and span offset.
     const [,oldGrid,,oldWidth]=JSON.parse(bd.topology) as [string[],string[],number,number,number];
     const [,newGrid,,newWidth]=JSON.parse(sd.topology) as [string[],string[],number,number,number];
     if(oldWidth!==newWidth||bd.keys.row.some((key,j)=>{
      const next=sd.keys.row.indexOf(key);
      return !same(oldGrid.slice(j*oldWidth,(j+1)*oldWidth),newGrid.slice(next*newWidth,(next+1)*newWidth));
     }))throw Error('Row insertion changes coverage of existing physical spans');
     const proposed=c.copy(Fragment.fromArray(rows));
     proposed.check();
     const grid=TableMap.get(proposed);
     if(grid.problems?.length||grid.width*grid.height>4096||grid.width!==TableMap.get(a).width)throw Error('Invalid inserted row grid');
     const order={row:indices(sd.keys.row,experimentalEffectiveOrder(source,i,'row')),column:indices(sd.keys.column,experimentalEffectiveOrder(source,i,'column'))};
     const projected=permuteTable(permuteTable(proposed,'row',order.row),'column',order.column);
     append(a,proposed,c,[i],'appendRows','Chèn hàng và duyệt chỉnh sửa ô nguồn (giữ chỉnh sửa độc lập của đích)');
     Object.assign(patches[patches.length-1]!,{order,rowInsertions,cellEdits,preview:{original:inspectExperimentalOrder(base,i).table,proposed:projected,current:targetOrder.table}});
     if(patches.length+conflicts.length>128)throw Error('Too many reviewed regions');
     patches.push(...conflicts);
     continue;
    }
    // Additive column insertion in a rectangular, unmerged grid. Match
    // surviving cells by integrated XML identity, never by their text.
    if(ordered.has(bd.tableId)&&bd.topology===td.topology&&a.sameMarkup(p)&&a.sameMarkup(c)&&same(bd.keys.row,sd.keys.row)){
     const grids=[a,p,c].map(n=>TableMap.get(n));
     const plainGrid=(n:PMNode)=>n.content.content.every(row=>row.content.content.every(cell=>cell.attrs.rowspan===1&&cell.attrs.colspan===1));
     if([a,p,c].every(plainGrid)&&grids[1]!.width>grids[0]!.width&&!grids.some(g=>g.problems?.length||g.width*g.height>4096)){
      if([be,se,te].some(e=>elements(e).some(containsOrdered)))throw Error('Nested ordered table requires separate review');
      const sourceOrder=inspectExperimentalOrder(source,i),targetOrder=inspectExperimentalOrder(target,i);
      if(sourceOrder.status!=='ready'||targetOrder.status!=='ready'||!sourceOrder.heads.row.length||!sourceOrder.heads.column.length)throw Error('Review changed table topology before merge');
      const rows:PMNode[]=[],insertions:{row:number;index:number}[]=[],cellEdits:{row:number;column:number;source:Y.XmlElement}[]=[],conflicts:Patch[]=[];
      let insertionColumns:number[]|undefined;
      for(let j=0;j<a.childCount;j++){
       const ar=a.child(j),pr=p.child(j),cr=c.child(j);
       if(!ar.sameMarkup(pr)||!ar.sameMarkup(cr))throw Error('Row attributes changed');
       const [old,newer,dest]=[be,se,te].map(e=>elements(elements(e)[j]!).map(identity));
       if(!same(old!,dest!)||!same(newer!.filter(id=>old!.includes(id)),old!))throw Error('Existing cell identity/order changed');
       const cells:PMNode[]=[],columns:number[]=[];
       for(let k=0;k<newer!.length;k++){
        const originalIndex=old!.indexOf(newer![k]!);
        if(originalIndex>=0){
         const cc=cr.child(originalIndex);
         const value=mergeSurvivingCell(ar.child(originalIndex),pr.child(k),cc,[elements(elements(be)[j]!)[originalIndex]!,elements(elements(se)[j]!)[k]!,elements(elements(te)[j]!)[originalIndex]!],conflicts,[i,j,originalIndex],[i,j,k]);
         if(!value.eq(cc))cellEdits.push({row:j,column:k,source:sourceAnchors.get(value)!});
         cells.push(value);
        }else{
         columns.push(k);insertions.push({row:j,index:k});cells.push(pr.child(k));
        }
       }
       if(insertionColumns&&!same(insertionColumns.map(String),columns.map(String)))throw Error('Column insertion is not rectangular');
       insertionColumns=columns;rows.push(cr.copy(Fragment.fromArray(cells)));
      }
      const proposed=c.copy(Fragment.fromArray(rows));proposed.check();
      if(TableMap.get(proposed).problems?.length)throw Error('Invalid inserted column grid');
      const order={row:indices(sd.keys.row,experimentalEffectiveOrder(source,i,'row')),column:indices(sd.keys.column,experimentalEffectiveOrder(source,i,'column'))};
      const projected=permuteTable(permuteTable(proposed,'row',order.row),'column',order.column);
      append(a,proposed,c,[i],'insertCells','Thêm cột và duyệt chỉnh sửa ô nguồn (giữ chỉnh sửa độc lập của đích)');
      Object.assign(patches[patches.length-1]!,{order,insertions,cellEdits,preview:{original:inspectExperimentalOrder(base,i).table,proposed:projected,current:targetOrder.table}});
      if(patches.length+conflicts.length>128)throw Error('Too many reviewed regions');
      patches.push(...conflicts);
      continue;
     }
    }
    // Safe structural subset: append complete rows to an independent table
    // whose destination is still unchanged. Existing cells are never moved.
    if(containsOrdered(be)||containsOrdered(se)||containsOrdered(te)||!a.eq(c)||bd.topology!==td.topology||p.childCount<=a.childCount||!a.sameMarkup(p)||bd.keys.row.some((key,j)=>sd.keys.row[j]!==key||!a.child(j).eq(p.child(j))))throw Error('Thay đổi topology bảng đang sắp xếp hoặc cấu trúc không phải nối hàng an toàn.');
    append(a,p,c,[i],'appendRows','Thêm '+(p.childCount-a.childCount)+' hàng cuối bảng độc lập');
   }
  }else{
   if(containsOrdered(be)||containsOrdered(se)||containsOrdered(te)||!['paragraph','heading'].includes(a.type.name)||!a.sameMarkup(p)||!a.sameMarkup(c)||[a,p,c].some(n=>Array.from({length:n.childCount},(_,x)=>n.child(x)).some(n=>!n.isText)))throw Error('Khối phức tạp hoặc thuộc tính khối thay đổi.');
   append(a,p,c,[i],'block','Nội dung khối '+(i+1));
  }
 }
 return patches;
}
function applyExperimentalContentChoice(target:Y.Doc,patch:ReturnType<typeof planExperimentalContentMerge>[number]){
 let node:Y.XmlElement|Y.XmlFragment=target.getXmlFragment('content');
 for(const index of patch.path){const next:unknown=node.get(index);if(!(next instanceof Y.XmlElement))throw Error('Mất neo vùng nội dung.');node=next;}
 if(!(node instanceof Y.XmlElement))throw Error('Mất neo vùng nội dung.');
 if(patch.kind==='appendRows'){
  const temporary=prosemirrorJSONToYDoc(editorSchema,{type:'doc',content:[patch.proposed.toJSON()]},'content');
  try{
   const table=temporary.getXmlFragment('content').get(0) as Y.XmlElement;
   const positions=patch.rowInsertions??Array.from({length:table.length-patch.current.childCount},(_,i)=>patch.current.childCount+i);
   for(const i of positions)node.insert(i,[(table.get(i) as Y.XmlElement).clone()]);
   for(const {row,index} of patch.insertions??[]){
    const destination=node.get(row) as Y.XmlElement,source=table.get(row) as Y.XmlElement;
    destination.insert(index,[(source.get(index) as Y.XmlElement).clone()]);
   }
  }finally{temporary.destroy();}
 }else if(patch.kind==='insertCells'){
  const temporary=prosemirrorJSONToYDoc(editorSchema,{type:'doc',content:[patch.proposed.toJSON()]},'content');
  try{
   const table=temporary.getXmlFragment('content').get(0) as Y.XmlElement;
   for(const {row,index} of patch.insertions!){
    const destination=node.get(row) as Y.XmlElement;
    const source=table.get(row) as Y.XmlElement;
    destination.insert(index,[(source.get(index) as Y.XmlElement).clone()]);
   }
  }finally{temporary.destroy();}
 }else if(patch.kind==='cell'){
  applyCellTextChanges(target,node,patch.current,patch.proposed,patch.cellSource!);
 }else updateYFragment(target,node,patch.proposed,{mapping:new Map(),isOMark:new Map()});
 for(const {row,column,attrs} of patch.spanEdits??[]){
  const r=node.get(row),cell=r instanceof Y.XmlElement?r.get(column):null;
  if(!(cell instanceof Y.XmlElement))throw Error('Missing surviving physical span anchor');
  for(const [key,value] of Object.entries(attrs)){if(value==null)cell.removeAttribute(key);else cell.setAttribute(key,value as any);}
 }
 const raw=patch.cellEdits?.length?editorSchema.nodeFromJSON(yDocToProsemirrorJSON(target,'content')):null;
 for(const {row,column,source} of patch.cellEdits??[]){
  const r=node.get(row),cell=r instanceof Y.XmlElement?r.get(column):null;
  if(!(cell instanceof Y.XmlElement))throw Error('Mất neo ô sau khi chèn cấu trúc.');
  const current=patch.path.reduce((n,index)=>n.child(index),raw!).child(row).child(column);
  applyCellTextChanges(target,cell,current,patch.proposed.child(row).child(column),source);
 }
}


/** A topology change cannot silently discard outstanding order requests.
 * Rebase both axes through an explicit review of *all* known heads. New
 * concurrent old-generation heads remain visible as stale after reconnect.
 * Existing rows/cells are not copied, rewritten or resurrected. */
/** Resolve historic column slots through surviving rows, even when a new
 * first row changes the current column-key anchors. Ambiguous mappings fail
 * closed; a matching label or cell value is never evidence of identity. */
/** Same-size partition proof: every old cell retains its top-left anchor;
 * new cells are confined to exactly one old rectangle. */
function isPhysicalSpanPartition(oldGrid:string[],newGrid:string[]){
 if(oldGrid.length!==newGrid.length)return false;
 const id=(s:string)=>JSON.parse(s)[0] as string;
 const oldIds=new Set(oldGrid.map(id)),owners=new Map<string,string>();
 for(let i=0;i<oldGrid.length;i++){
  const oldSlot=oldGrid[i]!,newSlot=newGrid[i]!,a=id(oldSlot),b=id(newSlot);
  if(a===b)continue;
  const [,r,c]=JSON.parse(oldSlot) as [string,number,number];
  if(r===0&&c===0||oldIds.has(b)||owners.has(b)&&owners.get(b)!==a)return false;
  owners.set(b,a);
 }
 return owners.size>0;
}
function remapReviewColumns(h:Intent,current:Decision,order:string[]){
 const [oldRows,oldGrid,,oldWidth]=JSON.parse(h.topology) as [string[],string[],number,number,number];
 const [newRows,newGrid,,newWidth]=JSON.parse(current.topology) as [string[],string[],number,number,number];
 if(oldWidth===newWidth&&same(oldRows,newRows)&&isPhysicalSpanPartition(oldGrid,newGrid)){
  return order.map(key=>{
   const i=oldGrid.slice(0,oldWidth).indexOf(key);
   if(i<0)throw Error('Invalid historic column key');
   return current.keys.column[i]!;
  });
 }
 const common=oldRows.map((key,i)=>[i,newRows.indexOf(key)] as const).filter(([,j])=>j>=0);
 const witnesses=common.map(([i,j])=>{
  const parse=(line:string[])=>{
   const slots=line.map(s=>JSON.parse(s) as [string,number,number]);
   const counts=new Map<string,number>(),positions=new Map<string,number>();
   slots.forEach(([id,,offset],k)=>{counts.set(id,(counts.get(id)??0)+1);positions.set(JSON.stringify([id,offset]),k);});
   return {slots,counts,positions};
  };
  return [parse(oldGrid.slice(i*oldWidth,(i+1)*oldWidth)),parse(newGrid.slice(j*newWidth,(j+1)*newWidth))] as const;
 });
 const mapped:string[]=[];
 for(const key of order){
  const c=oldGrid.slice(0,oldWidth).indexOf(key);
  if(c<0)throw Error('Invalid historic column key');
  const matches=new Set<number>();
  for(const [oldLine,newLine] of witnesses){
   const [id,,offset]=oldLine.slots[c]!;
   // Expanded horizontal spans cannot identify the old interior column.
   // Use an unchanged-width witness elsewhere; rowspan offsets may change.
   if(oldLine.counts.get(id)!==newLine.counts.get(id))continue;
   const found=newLine.positions.get(JSON.stringify([id,offset]));
   if(found!==undefined)matches.add(found);
  }
  if(matches.size>1)throw Error('Ambiguous historic column identity');
  if(matches.size===1)mapped.push(current.keys.column[[...matches][0]!]!);
 }
 if(new Set(mapped).size!==mapped.length)throw Error('Historic columns collapsed');
 return mapped;
}
export function planExperimentalTopologyReview(doc:Y.Doc,path:ExperimentalTablePath){
 const current=inspectExperimentalOrder(doc,path);
 if(current.status!=='stale')throw Error('Chỉ rà soát khi cấu trúc bảng đã thay đổi.');
 const log=doc.getMap<Intent>(FIELD);
 const orders={} as Record<Axis,{physical:string[];retained:string[]|null;inserted:string[];reason:string}>;
 for(const axis of ['row','column'] as const){
  const physical=[...current.keys[axis]],heads=current.heads[axis].map(id=>log.get(id)!);
  let candidates:string[][],inserted:string[];
  try{
   const historic=heads.length?heads:current.heads[axis==='row'?'column':'row'].map(id=>log.get(id)!);
   const mapped=historic.map(h=>{
    const [rows,grid,,width]=JSON.parse(h.topology) as [string[],string[],number,number,number];
    const oldOrder=heads.length?h.order:axis==='row'?rows:grid.slice(0,width);
    const keys=axis==='row'?oldOrder.filter(k=>physical.includes(k)):remapReviewColumns(h,current,oldOrder);
    return {keys,complete:keys.length===oldOrder.length};
   });
   candidates=heads.length?mapped.map(m=>m.keys):[];
   // Only offer placement controls for proven additive changes. Missing old
   // anchors belong to the destructive/ambiguous topology review path.
   inserted=physical.filter(k=>mapped.length>0&&mapped.every(old=>old.complete&&!old.keys.includes(k)));
  }catch{orders[axis]={physical,retained:null,inserted:[],reason:'Không xác minh được định danh cột cũ.'};continue;}
  const retained=candidates[0]??physical;
  if(candidates.some(c=>!same(c,retained))){
   orders[axis]={physical,retained:null,inserted,reason:'Các yêu cầu trước đó không cùng thứ tự.'};continue;
  }
  // Default keeps the previous append proposal. A reviewer may explicitly
  // position new identities anywhere without reordering surviving ones.
  let next=[...retained,...physical.filter(k=>!retained.includes(k))];
  // Insert new members of a physical span inside its indivisible group,
  // never at the end of a sorted axis. Preserve relative old order or fail.
  const groups=axisGroups(current.physical,axis).map(g=>g.map(i=>physical[i]!));
  const groupOf=new Map(groups.flatMap(g=>g.map(k=>[k,g] as const)));
  const grouped:string[]=[];
  for(const key of next){
   if(!grouped.includes(key))grouped.push(...groupOf.get(key)!);
  }
  if(same(grouped.filter(k=>retained.includes(k)),retained))next=grouped;
  if(axis==='row'){
   const pinned=physical.slice(0,pinnedHeaderCount(current.physical));
   const candidate=[...pinned,...next.filter(k=>!pinned.includes(k))];
   if(same(candidate.filter(k=>retained.includes(k)),retained))next=candidate;
  }
  try{
   if(heads.length&&retained.length===0)throw Error('Không còn neo cũ để giữ thứ tự.');
   permuteTable(snapshot(doc,path).table,axis,indices(physical,next));
   orders[axis]={physical,retained:next,inserted,reason:'Giữ tương đối các neo còn tồn tại; có thể chọn vị trí cho neo mới.'};
  }catch{orders[axis]={physical,retained:null,inserted,reason:'Neo cũ không còn đủ hoặc thứ tự tách nhóm ô gộp/hàng ghim.'};}
 }
 return {current,orders};
}
export function reviewExperimentalTopology(doc:Y.Doc,path:ExperimentalTablePath,expected:Decision,orders:Record<Axis,string[]>,ids:Record<Axis,string>){
 const current=inspectExperimentalOrder(doc,path),raw=snapshot(doc,path);
 if(current.status!=='stale'||expected.status!=='stale'||current.tableId!==expected.tableId||current.topology!==expected.topology||!same(current.heads.row,expected.heads.row)||!same(current.heads.column,expected.heads.column))throw Error('Bản rà soát cấu trúc đã cũ.');
 const log=doc.getMap<Intent>(FIELD),axes=['row','column'] as const;
 if(axes.some(axis=>current.heads[axis].some(id=>log.get(id)?.hidden?.length||log.get(id)?.joined?.length)))throw Error('Khôi phục vùng ẩn và tách ô logic trước khi duyệt cấu trúc.');
 if(ids.row===ids.column||log.size+2>512||axes.some(axis=>!(/^[a-zA-Z0-9_-]{1,100}$/.test(ids[axis]))||log.has(ids[axis])))throw Error('Lịch sử đã đầy hoặc ID không hợp lệ.');
 let projected=raw.table;
 for(const axis of axes)projected=permuteTable(projected,axis,indices(raw.keys[axis],orders[axis]));
 const before=captureExperimentalOrderLog(doc);
 const entries=axes.map((axis):[string,Intent]=>[ids[axis],{tableId:raw.tableId,topology:raw.topology,axis,order:[...orders[axis]],parents:[...current.heads[axis]]}]);
 // Validate the exact candidate before touching live state. A failed Yjs
 // transaction is not automatically rolled back.
 const sandbox=new Y.Doc();
 try{
  Y.applyUpdate(sandbox,Y.encodeStateAsUpdate(doc));
  sandbox.transact(()=>{for(const [id,intent] of entries)sandbox.getMap<Intent>(FIELD).set(id,intent);});
  validateExperimentalOrderTransition(before,sandbox,true);
  const decision=inspectExperimentalOrder(sandbox,path);
  if(decision.status!=='ready'||!decision.table.eq(projected))throw Error('Phương án cấu trúc không hợp lệ.');
 }finally{sandbox.destroy();}
 doc.transact(()=>{for(const [id,intent] of entries)log.set(id,intent);},'reviewed-table-topology');
 return inspectExperimentalOrder(doc,path);
}
