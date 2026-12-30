import type {DocumentContent} from '@converge/shared';

/** A physical table grid has one width per logical column. Never invent a
 * width for contradictory cells; unspecified columns use an even share. */
export function interchangeColumnWidths(rows:DocumentContent[],columns:number,available:number):number[]{
 const widths=Array<number|undefined>(columns).fill(undefined);
 const occupied=Array.from({length:rows.length},()=>Array<boolean>(columns).fill(false));
 for(let y=0;y<rows.length;y++){
  let x=0;
  for(const cell of rows[y]!.content??[]){
   while(occupied[y]![x])x++;
   const w=Number(cell.attrs?.colspan??1),h=Number(cell.attrs?.rowspan??1),values=cell.attrs?.colwidth;
   if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||x+w>columns||y+h>rows.length)throw Error('Lưới bảng không hợp lệ.');
   if(values!=null){
    if(!Array.isArray(values)||values.length!==w)throw Error('Độ rộng cột không khớp ô gộp.');
    values.forEach((v,i)=>{
     if(v===0)return;
     if(typeof v!=='number'||!Number.isFinite(v)||v<1||v>2000)throw Error('Độ rộng cột không hợp lệ.');
     if(widths[x+i]!==undefined&&Math.abs(widths[x+i]!-v)>.01)throw Error('Độ rộng cột mâu thuẫn giữa các hàng.');
     widths[x+i]=v;
    });
   }
   for(let dy=0;dy<h;dy++)for(let dx=0;dx<w;dx++){
    if(occupied[y+dy]![x+dx])throw Error('Ô gộp chồng nhau.');
    occupied[y+dy]![x+dx]=true;
   }
   x+=w;
  }
  if(occupied[y]!.some(v=>!v))throw Error('Lưới bảng không đều.');
 }
 const unknown=widths.filter(w=>w===undefined).length,known=widths.reduce<number>((sum,w)=>sum+(w??0),0);
 const fallback=unknown?Math.max(1,(available-known)/unknown):0;
 const result=widths.map(w=>w??fallback);
 if(result.some(w=>w<1||w>2000)||result.reduce((a,b)=>a+b,0)>available+1)throw Error('Bảng vượt chiều rộng vùng nội dung.');
 return result;
}
