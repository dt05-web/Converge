"use client";
import {useState,useMemo} from 'react';
import {DEFAULT_WATERMARK,decodePdfWatermark,encodePdfWatermark,watermarkSize,type PdfWatermark,type PageLayout} from '@converge/shared';
import {readEmbeddedImage} from '@/lib/editor-image';
import {Modal} from './ui';

export function WatermarkPreview({raw,frame}:{raw:string;frame:{width:number;height:number;left:number;right:number;paddingTop:number;paddingBottom:number}}){
 const design=decodePdfWatermark(raw);
 const size=useMemo(()=>{
  if(!design)return null;
  const ctx=typeof document==='undefined'?null:document.createElement('canvas').getContext('2d');
  if(ctx)ctx.font='700 64px "Be Vietnam Pro", Arial, sans-serif';
  return watermarkSize(design,frame.width-frame.left-frame.right,frame.height-frame.paddingTop-frame.paddingBottom,ctx?.measureText(design.text).width??design.text.length*64);
 },[raw,frame.width,frame.height,frame.left,frame.right,frame.paddingTop,frame.paddingBottom]);
 if(!design||!size)return null;
 const style={left:frame.left+(frame.width-frame.left-frame.right)/2,top:frame.paddingTop+(frame.height-frame.paddingTop-frame.paddingBottom)/2,color:design.color,opacity:design.opacity/100,transform:'translate(-50%,-50%) rotate('+design.angle+'deg)',fontSize:size.fontSize};
 return design.kind==='image'?<img className="document-watermark-preview" alt="" aria-hidden="true" src={design.src} style={{...style,width:size.width,height:size.height,objectFit:'contain'}}/>:<span className="document-watermark-preview" aria-hidden="true" style={style}>{design.text}</span>;
}
export function WatermarkDialog({base,onApply,onClose}:{base:PageLayout;onApply:(value:PageLayout,base:PageLayout)=>boolean;onClose:()=>void}){
 const [draft,setDraft]=useState<PdfWatermark>(()=>decodePdfWatermark(base.pdfWatermark??'')??{...DEFAULT_WATERMARK});
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 function patch(value:Partial<PdfWatermark>){setDraft(old=>({...old,...value}));}
 async function image(file:File|undefined){
  if(!file)return;
  setBusy(true);setError('');
  try{
   if(!['image/png','image/jpeg'].includes(file.type)||file.size>41000)throw Error('Chọn ảnh PNG hoặc JPEG tối đa 41 KB.');
   const src=await readEmbeddedImage(file),img=new Image();img.src=src;await img.decode();
   if(img.naturalWidth>2048||img.naturalHeight>2048)throw Error('Mỗi chiều ảnh tối đa 2048 pixel.');
   patch({kind:'image',src,width:img.naturalWidth,height:img.naturalHeight,text:''});
  }catch(e){setError(e instanceof Error?e.message:'Không đọc được ảnh.');}
  finally{setBusy(false);}
 }
 function apply(raw:string){
  if(onApply({...base,pdfWatermark:raw},base))onClose();else setError('Hình mờ hoặc bố cục vừa thay đổi, hãy mở lại hộp thoại.');
 }
 return <Modal title="Hình mờ (PDF)" subtitle="Hình mờ được lưu theo nhánh, chỉ dùng cho xem trang và PDF." onClose={onClose}>
  <form className="page-setup-form" onSubmit={e=>{e.preventDefault();try{apply(encodePdfWatermark(draft));}catch{setError('Thiết lập hình mờ không hợp lệ.');}}}>
   <label className="page-setup-full">Kiểu hình mờ<select aria-label="Kiểu hình mờ" value={draft.kind} disabled={busy} onChange={e=>patch({kind:e.target.value as PdfWatermark['kind']})}><option value="text">Văn bản</option><option value="image">Ảnh</option></select></label>
   {draft.kind==='text'?<><label className="page-setup-full">Nội dung hình mờ<input aria-label="Nội dung hình mờ" value={draft.text} maxLength={80} onChange={e=>patch({text:e.target.value})}/></label><label>Màu hình mờ<input type="color" aria-label="Màu hình mờ" value={draft.color} onChange={e=>patch({color:e.target.value})}/></label></>:<><label className="page-setup-full">Tệp ảnh hình mờ<input aria-label="Tệp ảnh hình mờ" type="file" accept="image/png,image/jpeg" disabled={busy} onChange={e=>void image(e.target.files?.[0])}/></label>{draft.src&&<img src={draft.src} alt="Ảnh hình mờ đã chọn" style={{maxWidth:180,maxHeight:100}}/>}</>}
   <label>Góc xoay (độ)<input aria-label="Góc xoay hình mờ" type="number" min={-180} max={180} value={draft.angle} onChange={e=>patch({angle:Number(e.target.value)})}/></label>
   <label>Độ mờ (%)<input aria-label="Độ mờ hình mờ" type="number" min={5} max={90} value={draft.opacity} onChange={e=>patch({opacity:Number(e.target.value)})}/></label>
   <label>Tỷ lệ (%)<input aria-label="Tỷ lệ hình mờ" type="number" min={20} max={100} value={draft.scale} onChange={e=>patch({scale:Number(e.target.value)})}/></label>
   <p className="page-setup-full">Hình mờ tự co vừa vùng in; không thay đổi nội dung hoặc kích thước chữ. Ảnh PNG/JPEG tối đa 41 KB. Không xuất vào DOCX/ODT/RTF.</p>
   {error&&<p role="alert" className="page-setup-full">{error}</p>}
   <div className="page-setup-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>apply('')}>Xóa hình mờ</button><button type="submit" className="button primary" disabled={busy}>Áp dụng</button></div>
  </form>
 </Modal>;
}
