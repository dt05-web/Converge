import type {ContextRegion} from './context.js';
import {foldQuery} from './query-language.js';

// Resolve a single cell only when both axes are explicit and unambiguous.
export function tableLookup(request:string,regions:ContextRegion[]){
 const normalize=(text:string)=>foldQuery(text).replace(/[^a-z0-9]+/gu,' ').trim();
 const query=normalize(request);
 if(!/\b(?:bao nhieu|may|la gi|la bao nhieu|gia tri|nghia gi|nghia la gi)\b/u.test(query)||
    /\b(?:tong|trung binh|so sanh|chenh lech|nhieu hon|it hon|cao nhat|thap nhat|khong|tru|cong|nhan|chia|vi sao|tai sao|giai thich|va|hoac|khac|tang|giam)\b/u.test(query))return;
 const section=query.match(/\b(?:bai|chuong|muc|phan|bang) \d+\b/u)?.[0];
 const matches=regions.filter(region=>{
  const s=region.structure;
  if(s?.kind!=='table-cell'||s.header||s.merged||s.column===0||s.labels.length!==2)return false;
  if(section&&!region.headingPath.some(title=>(' '+normalize(title)+' ').includes(' '+section+' ')))return false;
  const [row,column]=s.labels.map(normalize);
  const field=column!.replace(/^(?:so |tong so )/u,'').replace(/\s+(?:nguoi|giay|phut|ngay|kg|dong)$/u,'');
  const rowMatch=/^\d+$/u.test(row!)?(' '+query+' ').includes(' cau '+row+' '):(' '+query+' ').includes(' '+row+' ');
  return Boolean(row&&field&&rowMatch&&(' '+query+' ').includes(' '+field+' '));
 });
 if(matches.length>1){
  const titles=[...new Set(matches.map(r=>r.headingPath.at(-1)).filter(Boolean))];
  const options=titles.length===matches.length&&titles.length<=4?titles.join(' hoặc '):'tên bài hoặc bảng';
  return {answer:'Có nhiều ô phù hợp. Bạn muốn hỏi ở '+options+'?',evidence:matches.slice(0,4)};
 }
 if(matches.length!==1)return;
 const cell=matches[0]!,s=cell.structure!;
 const same=(region:ContextRegion)=>region.structure?.container===s.container;
 const row=regions.find(r=>same(r)&&r.structure?.row===s.row&&r.structure?.column===0&&r.text===s.labels[0]);
 const column=regions.find(r=>same(r)&&r.structure?.header&&r.structure.column===s.column&&r.text===s.labels[1]);
 if(!row||!column||cell.text.length>180)return;
 const label=/^\d+$/u.test(row.text)&&section?cell.headingPath.at(-1)+' — Câu '+row.text:row.text;
 return {answer:`${label} — ${column.text}: ${cell.text}.`,evidence:[row,column,cell]};
}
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
