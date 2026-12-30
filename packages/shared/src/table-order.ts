import type {Node as PMNode} from '@tiptap/pm/model';
import {TableMap} from '@tiptap/pm/tables';

export function pinnedHeaderCount(table:PMNode){
  let count=0;
  for(let i=0;i<table.childCount;i++){
    const row=table.child(i);
    if(row.attrs.pinHeader===false||row.attrs.pinHeader!==true&&Array.from({length:row.childCount},(_,c)=>row.child(c)).some(c=>c.type.name!=='tableHeader'))break;
    count++;
  }
  return count;
}
// Connected spans are indivisible groups. Moving or sorting a group never
// splits a merged cell, and preserves row attributes and each cell's content.
export function axisGroups(table:PMNode,axis:'row'|'column'){
  const map=TableMap.get(table),count=axis==='row'?map.height:map.width;
  const joined=new Set<number>();
  for(const off of new Set(map.map)){
    const r=map.findCell(off),start=axis==='row'?r.top:r.left,end=axis==='row'?r.bottom:r.right;
    for(let i=start+1;i<end;i++)joined.add(i);
  }
  const groups:number[][]=[];
  for(let i=0;i<count;i++){
    if(joined.has(i))groups.at(-1)!.push(i);else groups.push([i]);
  }
  return groups;
}
export function permuteTable(table:PMNode,axis:'row'|'column',order:number[]){
  const map=TableMap.get(table),count=axis==='row'?map.height:map.width;
  if(map.problems?.some(p=>p.type!=='colwidth mismatch')||order.length!==count||new Set(order).size!==count||order.some(i=>!Number.isInteger(i)||i<0||i>=count))throw new Error('Thứ tự bảng không hợp lệ.');
  if(axis==='row'&&order.slice(0,pinnedHeaderCount(table)).some((old,i)=>old!==i))throw new Error('Không được đổi thứ tự hàng tiêu đề đang ghim.');
  const inverse=new Map(order.map((old,i)=>[old,i]));
  for(const group of axisGroups(table,axis)){
    const first=inverse.get(group[0]!)!;
    if(group.some((old,i)=>inverse.get(old)!==first+i))throw new Error('Không thể tách nhóm ô gộp.');
  }
  const next=axis==='row'?table.type.create(table.attrs,order.map(i=>table.child(i)),table.marks):
    table.type.create(table.attrs,Array.from({length:map.height},(_,i)=>{
      const row=table.child(i),cells: {node:PMNode;col:number}[]=[];
      for(const off of new Set(map.map.slice(i*map.width,(i+1)*map.width))){
        const rect=map.findCell(off);
        if(rect.top===i)cells.push({node:table.nodeAt(off)!,col:inverse.get(rect.left)!});
      }
      cells.sort((a,b)=>a.col-b.col);
      return row.type.create(row.attrs,cells.map(c=>c.node),row.marks);
    }),table.marks);
  const check=TableMap.get(next);
  if(check.width!==map.width||check.height!==map.height||check.problems?.some(p=>p.type!=='colwidth mismatch'))throw new Error('Đổi thứ tự tạo bảng không hợp lệ.');
  return next;
}
