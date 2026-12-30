import {Extension} from '@tiptap/core';
import type {Node as PMNode} from '@tiptap/pm/model';
import {Plugin,type Transaction} from '@tiptap/pm/state';
import {Mapping} from '@tiptap/pm/transform';
import {TableMap} from '@tiptap/pm/tables';
import {ySyncPluginKey} from '@tiptap/y-tiptap';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import {parseVisual,validChart,type ChartData} from './visual-objects';

export type ChartSource={tableId:string;labelColumn:number;valueColumn:number;header:boolean;invalidated?:true};
export function isChartTableId(v:unknown):v is string{return typeof v==='string'&&/^ct_[a-f0-9]{32}$/.test(v);}
export function newChartTableId(){return 'ct_'+crypto.randomUUID().replaceAll('-','');}
export function validChartSource(v:unknown):v is ChartSource{
  if(!v||typeof v!=='object'||Array.isArray(v))return false;
  const s=v as ChartSource;
  return Object.keys(s).every(k=>['tableId','labelColumn','valueColumn','header','invalidated'].includes(k))&&isChartTableId(s.tableId)&&Number.isInteger(s.labelColumn)&&s.labelColumn>=0&&s.labelColumn<100&&Number.isInteger(s.valueColumn)&&s.valueColumn>=0&&s.valueColumn<100&&s.labelColumn!==s.valueColumn&&typeof s.header==='boolean'&&(s.invalidated===undefined||s.invalidated===true);
}
export function listChartTables(doc:PMNode){
  const tables:{pos:number;node:PMNode;id:string|null;name:string}[]=[];
  doc.descendants((node,pos)=>{if(node.type.name==='table'){
    const id=isChartTableId(node.attrs.chartTableId)?node.attrs.chartTableId:null;
    const first=node.firstChild?.firstChild?.textContent.trim().slice(0,45)||'';
    tables.push({pos,node,id,name:'Bảng '+(tables.length+1)+(first?' — '+first:'')});
    return false;
  }});
  return tables;
}
export type SourceResult={ok:true;labels:string[];values:number[]}|{ok:false;reason:string};
export function readChartTable(table:PMNode,source:Pick<ChartSource,'header'|'labelColumn'|'valueColumn'>):SourceResult{
  if(table.type.name!=='table')return {ok:false,reason:'Nguồn không phải bảng.'};
  const labels:string[]=[],values:number[]=[];
  for(let i=source.header?1:0;i<table.childCount;i++){
    const row=table.child(i);
    if(row.childCount<=Math.max(source.labelColumn,source.valueColumn)||Array.from({length:row.childCount},(_,j)=>row.child(j)).some(c=>c.attrs.colspan!==1||c.attrs.rowspan!==1))return {ok:false,reason:'Bảng nguồn phải có đủ cột và không có ô gộp trong vùng dữ liệu.'};
    const label=row.child(source.labelColumn).textContent.trim(),raw=row.child(source.valueColumn).textContent.trim();
    if(!label&&!raw)continue;
    if(!label||label.length>32||!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw))return {ok:false,reason:'Dòng '+(i+1)+' cần nhãn và số hợp lệ (dấu chấm hoặc phẩy thập phân).'};
    const value=Number(raw.replace(',','.'));
    if(!Number.isFinite(value)||Math.abs(value)>1e9)return {ok:false,reason:'Giá trị vượt giới hạn.'};
    labels.push(label);values.push(value);
    if(labels.length>16)return {ok:false,reason:'Tối đa 16 dòng dữ liệu.'};
  }
  if(!labels.length)return {ok:false,reason:'Nguồn không có dữ liệu.'};
  return {ok:true,labels,values};
}
export function resolveChartSource(doc:PMNode,source:ChartSource):SourceResult{
  if(source.invalidated)return {ok:false,reason:'Cột nguồn đã bị xóa hoặc thay đổi cấu trúc; cần chọn lại nguồn.'};
  const matches=listChartTables(doc).filter(t=>t.id===source.tableId);
  if(matches.length!==1)return {ok:false,reason:matches.length?'Nguồn bị trùng định danh.':'Bảng nguồn không còn tồn tại.'};
  return readChartTable(matches[0]!.node,source);
}
export function chartSourceStatus(doc:PMNode,chart:ChartData):{state:'current'|'stale'|'missing'|'unlinked';message:string}{
  if(!chart.source)return {state:'unlinked',message:''};
  const result=resolveChartSource(doc,chart.source);
  if(!result.ok)return {state:'missing',message:result.reason+' Giữ dữ liệu đã cập nhật gần nhất.'};
  if(!validChart({...chart,labels:result.labels,values:result.values}))return {state:'missing',message:'Dữ liệu nguồn không phù hợp với loại biểu đồ. Giữ bản gần nhất.'};
  const stale=JSON.stringify([chart.labels,chart.values])!==JSON.stringify([result.labels,result.values]);
  return stale?{state:'stale',message:'Nguồn đã thay đổi — mở biểu đồ để cập nhật.'}:{state:'current',message:'Đã đồng bộ với bảng nguồn.'};
}
/** Map a local physical column edit through its exact transaction mapping.
 * Do not infer identities from cell content, and do not recalculate remotely.
 * If mapping is ambiguous, keep cached chart data and require a rebind. */
export function remapChartColumns(transactions:readonly Transaction[],oldDoc:PMNode,tr:Transaction):Transaction|null{
  if(!transactions.some(t=>t.docChanged)||transactions.some(t=>t.getMeta(ySyncPluginKey)||t.getMeta('chart-column-remap')))return null;
  const mapping=new Mapping();
  for(const t of transactions)mapping.appendMapping(t.mapping);
  const oldTables=listChartTables(oldDoc),newTables=listChartTables(tr.doc);
  let changed=false;
  oldDoc.descendants((node,pos)=>{
    if(node.type.name!=='chartBlock')return;
    const chart=parseVisual('chart',node.attrs.data),source=chart?.source;
    if(!chart||!source||source.invalidated)return;
    const before=oldTables.filter(t=>t.id===source.tableId),after=newTables.filter(t=>t.id===source.tableId);
    if(before.length!==1||after.length!==1)return;
    const a=before[0]!,b=after[0]!;
    if(a.node===b.node)return;
    const am=TableMap.get(a.node),bm=TableMap.get(b.node);
    if(am.width===bm.width)return;
    const chartPosition=mapping.mapResult(pos,1),current=tr.doc.nodeAt(chartPosition.pos);
    if(chartPosition.deleted||current?.type.name!=='chartBlock'||current.attrs.data!==node.attrs.data)return;
    let next:ChartSource={...source,invalidated:true};
    if(!am.problems?.length&&!bm.problems?.length&&am.width*am.height<=4096&&bm.width*bm.height<=4096&&source.labelColumn<am.width&&source.valueColumn<am.width){
      const mapColumn=(col:number)=>{
        let result:number|undefined,seen=0;
        for(let i=0;i<am.height;i++){
          const off=am.map[i*am.width+col]!,rect=am.findCell(off);
          if(rect.right-rect.left!==1||rect.bottom-rect.top!==1)return -1;
          const mapped=mapping.mapResult(a.pos+1+off,1);
          if(mapped.deletedAfter||mapped.deleted)return -1;
          const nextOffset=mapped.pos-b.pos-1;
          if(!bm.map.includes(nextOffset))return -1;
          const target=bm.findCell(nextOffset);
          if(target.right-target.left!==1||target.bottom-target.top!==1)return -1;
          if(result!==undefined&&result!==target.left)return -1;
          result=target.left;seen++;
        }
        return seen?result??-1:-1;
      };
      const labelColumn=mapColumn(source.labelColumn),valueColumn=mapColumn(source.valueColumn);
      if(labelColumn>=0&&valueColumn>=0&&labelColumn!==valueColumn&&labelColumn<100&&valueColumn<100)next={...source,labelColumn,valueColumn};
    }
    if(JSON.stringify(next)===JSON.stringify(source))return;
    tr.setNodeMarkup(chartPosition.pos,undefined,{...current.attrs,data:JSON.stringify({...chart,source:next})});
    changed=true;
  });
  return changed?tr.setMeta('chart-column-remap',true):null;
}
export const ChartTableSource=Extension.create({
  name:'chartTableSource',
  addGlobalAttributes(){return [{types:['table'],attributes:{chartTableId:{default:null,parseHTML:el=>{const id=el.getAttribute('data-chart-table-id');return isChartTableId(id)?id:null;},renderHTML:attrs=>isChartTableId(attrs.chartTableId)?{'data-chart-table-id':attrs.chartTableId}:{}}}}];},
  addProseMirrorPlugins(){return [new Plugin({appendTransaction(transactions,oldState,newState){return remapChartColumns(transactions,oldState.doc,newState.tr);},props:{decorations(state){
    const decorations:Decoration[]=[];
    state.doc.descendants((node,pos)=>{
      if(node.type.name!=='chartBlock')return;
      const data=parseVisual('chart',node.attrs.data);if(!data?.source)return;
      const status=chartSourceStatus(state.doc,data);
      decorations.push(Decoration.node(pos,pos+node.nodeSize,{'data-chart-source-state':status.state,'title':status.message}));
      // Display only; no CRDT write from derived state.
      decorations.push(Decoration.widget(pos+node.nodeSize,()=>{
        const el=document.createElement('div');el.className='chart-source-status chart-source-'+status.state;el.contentEditable='false';el.dataset.pageLayoutWidget='true';el.textContent=status.message;return el;
      },{side:-1,key:'chart-source-'+pos+'-'+status.state+'-'+status.message}));
    });
    return DecorationSet.create(state.doc,decorations);
  }}})];}
});
