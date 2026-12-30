import type {Editor} from '@tiptap/react';
import type {Node as PMNode} from '@tiptap/pm/model';
import type {Transaction} from '@tiptap/pm/state';
import {selectedRect, isInTable, TableMap, CellSelection, type Rect} from '@tiptap/pm/tables';
import {yUndoPluginKey} from '@tiptap/y-tiptap';
import {validateContent,pinnedHeaderCount,axisGroups,permuteTable} from '@converge/shared';
export {pinnedHeaderCount,axisGroups,permuteTable};
import {applyTableWidths, MIN_COLUMN_PX} from './ruler-table';

export type TableArea=Rect & {table:PMNode;tableStart:number;map:TableMap};
export type Patch=Record<string,unknown>;
export const sides=['Top','Right','Bottom','Left'] as const;
type Side=typeof sides[number];
export type BorderTarget='all'|'outer'|'inner'|'horizontal'|'vertical'|'top'|'right'|'bottom'|'left';
export function tableArea(editor:Editor):TableArea|null{
  if(!isInTable(editor.state))return null;
  try{const a=selectedRect(editor.state);return a.map.problems?.some(p=>p.type!=='colwidth mismatch')?null:a;}catch{return null;}
}
export function tableDOM(editor:Editor,pos:number){
  const dom=editor.view.nodeDOM(pos);
  return dom instanceof HTMLTableElement?dom:dom instanceof HTMLElement?dom.querySelector<HTMLTableElement>(':scope > table'):null;
}
export function readGeometry(editor:Editor,area:TableArea){
  const dom=tableDOM(editor,area.tableStart-1);
  if(!dom)return null;
  const scale=dom.getBoundingClientRect().width/dom.offsetWidth || 1;
  const columns=Array.from(dom.querySelectorAll(':scope > colgroup > col')).map(c=>Math.round(c.getBoundingClientRect().width/scale));
  const rows=Array.from(dom.tBodies[0]?.rows??[]).filter(r=>!r.hasAttribute('data-page-layout-widget')).map(r=>Math.round(r.getBoundingClientRect().height/scale));
  const capacity=Math.floor((dom.parentElement?.clientWidth??dom.offsetWidth) - Number(area.table.attrs.tableIndent??0));
  return {dom,scale,columns,rows,capacity};
}
export function applyTransaction(editor:Editor,tr:Transaction){
  if(!editor.isEditable||editor.isDestroyed||!tr.docChanged)return false;
  validateContent(tr.doc.toJSON());
  const undo=yUndoPluginKey.getState(editor.state)?.undoManager;
  undo?.stopCapturing();
  try{editor.view.dispatch(tr);return true;}finally{undo?.stopCapturing();}
}
export function patchTable(editor:Editor,patch:Patch){
  const a=tableArea(editor);if(!a)return false;
  return applyTransaction(editor,editor.state.tr.setNodeMarkup(a.tableStart-1,undefined,{...a.table.attrs,...patch}));
}
export function selectedRows(a:TableArea){
  const out:{node:PMNode;pos:number;index:number}[]=[];
  a.table.forEach((node,off,index)=>{if(index>=a.top&&index<a.bottom)out.push({node,pos:a.tableStart+off,index});});
  return out;
}
export function patchRows(editor:Editor,patch:Patch){
  const a=tableArea(editor);if(!a)return false;
  const tr=editor.state.tr;
  for(const row of selectedRows(a))tr.setNodeMarkup(row.pos,undefined,{...row.node.attrs,...patch});
  return applyTransaction(editor,tr);
}
export function selectedCells(a:TableArea){
  return a.map.cellsInRect(a).map(off=>({off,pos:a.tableStart+off,node:a.table.nodeAt(off)!}));
}
export function patchCells(editor:Editor,patch:Patch){
  const a=tableArea(editor);if(!a)return false;
  const tr=editor.state.tr;
  for(const {node,pos} of selectedCells(a)){
    tr.setNodeMarkup(pos,undefined,{...node.attrs,...patch});
    if('cellTextAlign' in patch)node.descendants((child,offset)=>{
      if(child.isTextblock&&'textAlign' in child.attrs)tr.setNodeMarkup(pos+1+offset,undefined,{...child.attrs,textAlign:patch.cellTextAlign});
      return child.type.name!=='table';
    });
  }
  return applyTransaction(editor,tr);
}
const opposite:Record<Side,Side>={Top:'Bottom',Right:'Left',Bottom:'Top',Left:'Right'};
export function borderPatches(a:TableArea,target:BorderTarget,change:Patch){
  const result=new Map<number,Patch>();
  const put=(off:number,side:Side)=>{
    const patch=result.get(off)??{};
    for(const [key,value] of Object.entries(change))patch['border'+side+key]=value;
    result.set(off,patch);
  };
  // Each edge is an interval on the logical grid. For merged cells a single
  // physical border applies to the whole edge, and each touching neighbour.
  const edges=(r:Rect,side:Side):number[]=>{
    const out:number[]=[];
    if(side==='Top'||side==='Bottom'){
      const row=side==='Top'?r.top-1:r.bottom;
      if(row>=0&&row<a.map.height)for(let col=r.left;col<r.right;col++)out.push(a.map.map[row*a.map.width+col]!);
    }else{
      const col=side==='Left'?r.left-1:r.right;
      if(col>=0&&col<a.map.width)for(let row=r.top;row<r.bottom;row++)out.push(a.map.map[row*a.map.width+col]!);
    }
    return [...new Set(out)];
  };
  const offsets=a.map.cellsInRect(a);
  const selected=new Set(offsets);
  for(const off of offsets){
    const rect=a.map.findCell(off);
    for(const side of sides){
      const outside=side==='Top'?rect.top<=a.top:side==='Bottom'?rect.bottom>=a.bottom:side==='Left'?rect.left<=a.left:rect.right>=a.right;
      const use=target==='all'||target==='outer'&&outside||target==='inner'&&!outside||
        target==='horizontal'&&!outside&&(side==='Top'||side==='Bottom')||
        target==='vertical'&&!outside&&(side==='Left'||side==='Right')||
        target===side.toLowerCase()&&outside;
      if(!use)continue;
      put(off,side);
      for(const neighbor of edges(rect,side))if(neighbor!==off)put(neighbor,opposite[side]);
    }
  }
  return result;
}
export function patchBorders(editor:Editor,target:BorderTarget,change:Patch){
  const a=tableArea(editor);if(!a)return false;
  const tr=editor.state.tr;
  for(const [off,patch] of borderPatches(a,target,change)){
    const pos=a.tableStart+off,node=tr.doc.nodeAt(pos)!;
    tr.setNodeMarkup(pos,undefined,{...node.attrs,...patch});
  }
  return applyTransaction(editor,tr);
}
export function fitWidths(widths:number[],left:number,right:number,value:number,capacity:number){
  if(!Number.isInteger(value)||value<MIN_COLUMN_PX||value>2000||!Number.isInteger(left)||!Number.isInteger(right)||left<0||right<=left||right>widths.length||!Number.isFinite(capacity)||capacity<0||widths.some(w=>!Number.isFinite(w)||w<MIN_COLUMN_PX||w>2000))return null;
  const next=widths.map((w,i)=>i>=left&&i<right?value:Math.round(w));
  let excess=next.reduce((a,b)=>a+b,0)-capacity;
  if(excess>0){
    for(let i=0;i<next.length&&excess>0;i++){
      if(i>=left&&i<right)continue;
      const reduce=Math.min(excess,next[i]!-MIN_COLUMN_PX);
      next[i]!-=reduce;excess-=reduce;
    }
  }
  return excess>0?null:next;
}
export function equalWidths(widths:number[],left:number,right:number){
  if(!Number.isInteger(left)||!Number.isInteger(right)||left<0||right<=left||right>widths.length||widths.some(w=>!Number.isFinite(w)||w<MIN_COLUMN_PX||w>2000))throw new Error('Vùng cột không hợp lệ.');
  const sum=widths.slice(left,right).reduce((a,b)=>a+b,0);
  const base=Math.floor(sum/(right-left)),remainder=sum-base*(right-left);
  return widths.map((w,i)=>i>=left&&i<right?base+(i-left<remainder?1:0):w);
}
export function changeWidths(editor:Editor,value:number|'equal'){
  const a=tableArea(editor);if(!a)return false;
  const g=readGeometry(editor,a);
  if(!g||g.columns.length!==a.map.width)throw new Error('Không đo được cột.');
  const widths=value==='equal'?equalWidths(g.columns,a.left,a.right):fitWidths(g.columns,a.left,a.right,value,g.capacity);
  if(!widths)throw new Error('Chiều rộng không vừa vùng nội dung hoặc nhỏ hơn 65 px.');
  const tr=editor.state.tr;applyTableWidths(tr,a.tableStart-1,widths);
  return applyTransaction(editor,tr);
}
export function distributeRows(editor:Editor){
  const a=tableArea(editor);if(!a)return false;
  const g=readGeometry(editor,a);if(!g||g.rows.length!==a.map.height)throw new Error('Không đo được hàng.');
  return patchRows(editor,{rowMinHeight:Math.max(...g.rows.slice(a.top,a.bottom))});
}
export function pinHeaderRows(editor:Editor,count:number){
  const a=tableArea(editor);if(!a)return false;
  if(!Number.isInteger(count)||count<0||count>a.map.height)throw new Error('Số hàng tiêu đề không hợp lệ.');
  if([...new Set(a.map.map)].some(off=>{const r=a.map.findCell(off);return r.top<count&&r.bottom>count;}))throw new Error('Không thể ghim qua ranh giới ô gộp dọc.');
  const tr=editor.state.tr;
  a.table.forEach((row,offset,index)=>tr.setNodeMarkup(a.tableStart+offset,undefined,{...row.attrs,pinHeader:index<count}));
  return applyTransaction(editor,tr);
}
// Stable order: numeric values, valid dates, then Vietnamese text, with
// blanks last in either direction. Ties retain the source row order.
const collator=new Intl.Collator('vi',{numeric:true,sensitivity:'base'});
function sortKey(raw:string):{kind:number;value:number|string}{
  const text=raw.trim();
  if(!text)return {kind:3,value:''};
  if(/^[+-]?\d+(?:[.,]\d+)?$/.test(text)){
    const number=Number(text.replace(',','.'));
    if(Number.isFinite(number))return {kind:0,value:number};
  }
  const iso=text.match(/^(\d{4})-(\d{2})-(\d{2})$/),local=text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(iso||local){
    const [year,month,day]=iso?[Number(iso[1]),Number(iso[2]),Number(iso[3])]:[Number(local![3]),Number(local![2]),Number(local![1])];
    const date=new Date(Date.UTC(year,month-1,day));
    if(date.getUTCFullYear()===year&&date.getUTCMonth()===month-1&&date.getUTCDate()===day)return {kind:1,value:date.valueOf()};
  }
  return {kind:2,value:text};
}
export function compareTableValues(a:string,b:string,descending=false){
  const x=sortKey(a),y=sortKey(b);
  if(x.kind!==y.kind)return x.kind-y.kind;
  if(x.kind===3)return 0;
  const result=typeof x.value==='number'&&typeof y.value==='number'?x.value-y.value:collator.compare(String(x.value),String(y.value));
  return descending?-result:result;
}
export function moveAxisOrder(table:PMNode,axis:'row'|'column',from:number,to:number){
  const groups=axisGroups(table,axis),a=groups.findIndex(g=>g.includes(from)),b=groups.findIndex(g=>g.includes(to));
  if(a<0||b<0)throw new Error('Vị trí không hợp lệ.');
  if(axis==='row'){
    const pins=pinnedHeaderCount(table);
    if(groups[a]![0]!<pins||groups[b]![0]!<pins)throw new Error('Bỏ ghim hàng tiêu đề trước khi di chuyển.');
  }
  const [group]=groups.splice(a,1);groups.splice(b,0,group!);
  return groups.flat();
}
export function sortedRowOrder(table:PMNode,column:number,descending=false){
  const map=TableMap.get(table);
  if(!Number.isInteger(column)||column<0||column>=map.width)throw new Error('Cột không hợp lệ.');
  const pins=pinnedHeaderCount(table),groups=axisGroups(table,'row');
  if(groups.some(g=>g[0]!<pins&&g.at(-1)!>=pins))throw new Error('Ô gộp vượt ranh giới hàng ghim.');
  const fixed=groups.filter(g=>g[0]!<pins);
  const body=groups.filter(g=>g[0]!>=pins).map((group,i)=>({group,i,key:table.nodeAt(map.map[group[0]!*map.width+column]!)!.textContent}));
  body.sort((a,b)=>compareTableValues(a.key,b.key,descending)||a.i-b.i);
  return [...fixed,...body.map(entry=>entry.group)].flat();
}
export function assertReorderSafe(editor:Editor){
  if(!editor.isEditable)throw new Error('Không có quyền chỉnh sửa.');
  const awareness=editor.extensionManager.extensions.find(ext=>ext.name==='collaborationCaret')?.options.provider?.awareness;
  if(awareness&&awareness.getStates().size>1)throw new Error('Có nhiều phiên đang mở tài liệu. Hãy đóng phiên khác trước khi đổi thứ tự bảng.');
}
function applyPermutation(editor:Editor,a:TableArea,axis:'row'|'column',order:number[],selected:number,column=0){
  if(order.every((v,i)=>v===i))return true;
  const next=permuteTable(a.table,axis,order);
  const tr=editor.state.tr.replaceWith(a.tableStart-1,a.tableStart-1+a.table.nodeSize,next);
  const map=TableMap.get(next),index=order.indexOf(selected);
  const row=axis==='row'?index:Math.min(a.top,map.height-1),col=axis==='column'?index:column;
  const offset=map.map[row*map.width+col];
  if(offset!==undefined)tr.setSelection(CellSelection.create(tr.doc,a.tableStart+offset));
  return applyTransaction(editor,tr);
}
/** Apply the exact preview, never re-sort a changed document. Callers must
 * still enforce branch/session eligibility, just as with the existing commands. */
export function applyTableOrder(editor:Editor,expected:PMNode,axis:'row'|'column',order:number[]){
  const a=tableArea(editor);if(!a||editor.state.doc!==expected)return false;
  assertReorderSafe(editor);
  permuteTable(a.table,axis,order);
  const selected=axis==='row'?a.top:a.left;
  return applyPermutation(editor,a,axis,order,selected,a.left);
}
export function sortTable(editor:Editor,column:number,descending=false){
  const a=tableArea(editor);if(!a)return false;assertReorderSafe(editor);
  const order=sortedRowOrder(a.table,column,descending);
  return applyPermutation(editor,a,'row',order,order[pinnedHeaderCount(a.table)]??0,column);
}
export function moveTableAxisAt(editor:Editor,a:TableArea,axis:'row'|'column',from:number,to:number){
  assertReorderSafe(editor);
  if(editor.state.doc.nodeAt(a.tableStart-1)!==a.table)return false;
  return applyPermutation(editor,a,axis,moveAxisOrder(a.table,axis,from,to),from,a.left);
}
export function moveTableAxis(editor:Editor,axis:'row'|'column',from:number,to:number){
  const a=tableArea(editor);return a?moveTableAxisAt(editor,a,axis,from,to):false;
}
export function selectionValue(nodes:PMNode[],key:string):unknown|'mixed'{
  if(!nodes.length)return null;
  const value=nodes[0]!.attrs[key];
  return nodes.every(n=>Object.is(n.attrs[key],value))?value:'mixed';
}
