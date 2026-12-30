import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';

export const MIN_COLUMN_PX = 65;
export type TableBoundary = { tablePos:number; widths:number[]; boundary:number };
/** Resize adjacent columns as a single action, keeping total table width fixed. */
export function resizeColumnWidths(widths:number[],boundary:number,delta:number) {
  if (!Number.isInteger(boundary) || boundary < 1 || boundary >= widths.length || !Number.isFinite(delta) || widths.some(w=>!Number.isFinite(w)||w<MIN_COLUMN_PX)) return null;
  const next=widths.map(w=>Math.round(w));
  const left=boundary-1,right=boundary;
  const shift=Math.max(MIN_COLUMN_PX-next[left]!,Math.min(next[right]!-MIN_COLUMN_PX,Math.round(delta)));
  next[left]!+=shift;next[right]!-=shift;
  return next;
}
export function applyTableWidths(tr:Transaction, tablePos:number,widths:number[]) {
  const table=tr.doc.nodeAt(tablePos);
  if(!table || table.type.name!=='table')throw new Error('Table changed');
  const map=TableMap.get(table);
  if(map.problems?.some(problem=>problem.type!=='colwidth mismatch')||map.width!==widths.length||widths.some(w=>!Number.isInteger(w)||w<MIN_COLUMN_PX||w>2000))throw new Error('Invalid table geometry');
  for(const offset of new Set(map.map)) {
    const pos=tablePos+1+offset;
    const cell:PMNode| null=tr.doc.nodeAt(pos);
    if(!cell||!['tableCell','tableHeader'].includes(cell.type.name))throw new Error('Invalid cell');
    const {left,right}=map.findCell(offset);
    tr.setNodeMarkup(pos,undefined,{...cell.attrs,colwidth:widths.slice(left,right)});
  }
}
