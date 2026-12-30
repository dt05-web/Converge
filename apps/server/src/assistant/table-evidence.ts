import type {ContextRegion} from './context.js';
/** Reconstruct only explicit, rectangular numeric cells. No unit is borrowed
 * across columns or from merged/ambiguous layouts. Citations remain original. */
export function tableEvidence(regions:ContextRegion[]):ContextRegion[]{
 return regions.flatMap(region=>{
  const s=region.structure;if(s?.kind!=='table-cell'||s.header||s.merged||!/^\d+(?:[,.]\d+)?$/u.test(region.text.trim()))return[];
  const row=s.labels[0],column=s.labels[1];if(!row||!column)return[];
  const units=[...column.matchAll(/(?<!\p{L})(người dùng|người|phiếu|mẫu|giây|phút|ngày|kg|%)(?!\p{L})/giu)].map(m=>m[1]!.toLowerCase());if(new Set(units).size!==1)return[];
  return[{...region,text:`${row} có ${region.text.trim()} ${units[0]}.`,quote:region.quote}];
 });
}
