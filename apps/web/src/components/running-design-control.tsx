"use client";
import { useState } from 'react';
import { decodeRunningDesign, encodeRunningDesign, runningPlain, RUNNING_FONTS, type RunningDesign, type RunningRun } from '@converge/shared';
import { readEmbeddedImage } from '@/lib/editor-image';

export function RunningDesignControl({label,text,value,onChange}:{label:string;text:string;value:string;onChange:(text:string,design:string)=>void}){
  const [open,setOpen]=useState(false);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const current=decodeRunningDesign(value,text)??{runs:[{text}]};
  function commit(next:RunningDesign){
    try{onChange(runningPlain(next),encodeRunningDesign(next));setError('');}catch{setError('Tối đa 180 ký tự, 24 đoạn định dạng và một ảnh nhỏ.');}
  }
  function change(index:number,patch:Partial<RunningRun>){commit({...current,runs:current.runs.map((run,i)=>i===index?{...run,...patch}:run)});}
  return <div className="running-design-control page-setup-full">
    <button className="button secondary" type="button" aria-expanded={open} onClick={()=>setOpen(v=>!v)}>Định dạng và ảnh — {label}</button>
    {open&&<fieldset disabled={busy}>
      <legend>Định dạng {label.toLowerCase()}</legend>
      <label>Căn nội dung<select value={current.align??'center'} onChange={e=>commit({...current,align:e.target.value as RunningDesign['align']})}><option value="left">Trái</option><option value="center">Giữa</option><option value="right">Phải</option></select></label>
      {current.runs.map((run,i)=><div className="running-design-run" key={i}>
        <label>Đoạn {i+1}<input maxLength={180} value={run.field?(run.field==='PAGE'?'[Số trang]':'[Tổng số trang]'):run.text} disabled={!!run.field} onChange={e=>change(i,{text:e.target.value})}/></label>
        <div className="running-design-buttons">{(['bold','italic','underline','strike'] as const).map((key,j)=><button key={key} type="button" aria-pressed={!!run[key]} aria-label={['Đậm','Nghiêng','Gạch chân','Gạch ngang'][j]+' đoạn '+(i+1)} onClick={()=>change(i,{[key]:!run[key]})}>{['B','I','U','S'][j]}</button>)}</div>
        <label>Font đoạn {i+1}<select aria-label={'Font đoạn '+(i+1)} value={run.font??'Arial'} onChange={e=>change(i,{font:e.target.value as RunningRun['font']})}>{RUNNING_FONTS.map(font=><option key={font}>{font}</option>)}</select></label>
        <label>Cỡ chữ đoạn {i+1}<input type="number" min={8} max={24} value={run.size??10} onChange={e=>change(i,{size:e.target.valueAsNumber})}/></label>
        <label>Màu đoạn {i+1}<input type="color" value={run.color??'#000000'} onChange={e=>change(i,{color:e.target.value})}/></label>
        <button type="button" className="button secondary" disabled={current.runs.length===1} onClick={()=>commit({...current,runs:current.runs.filter((_,j)=>j!==i)})}>Xóa đoạn {i+1}</button>
      </div>)}
      <button type="button" className="button secondary" disabled={current.runs.length>=24} onClick={()=>commit({...current,runs:[...current.runs,{text:''}]})}>Thêm đoạn định dạng</button>
      <label>Ảnh hoặc logo — {label}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={async e=>{
        const file=e.target.files?.[0];if(!file)return;setBusy(true);setError('');
        try{
          const src=await readEmbeddedImage(file);const img=new Image();img.src=src;await img.decode();
          const ratio=Math.min(1,160/img.width,48/img.height);
          const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*ratio));canvas.height=Math.max(1,Math.round(img.height*ratio));
          canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height);
          const logo={src:canvas.toDataURL('image/png'),alt:file.name.slice(0,120),width:canvas.width,height:canvas.height};
          commit({...current,logo});
        }catch(e){setError(e instanceof Error?e.message:'Không đọc được ảnh.');}finally{setBusy(false);}
      }}/></label>
      {current.logo&&<div><img src={current.logo.src} alt={current.logo.alt} width={current.logo.width} height={current.logo.height}/><label>Văn bản thay thế<input maxLength={120} value={current.logo.alt} onChange={e=>commit({...current,logo:{...current.logo!,alt:e.target.value}})}/></label><button type="button" className="button secondary" onClick={()=>commit({...current,logo:undefined})}>Xóa logo</button></div>}
      <div className="running-design-sample" style={{textAlign:current.align??'center'}}>{current.logo&&<img src={current.logo.src} alt="" width={current.logo.width} height={current.logo.height}/>} {current.runs.map((run,i)=><span key={i} style={{fontFamily:run.font,fontSize:(run.size??10)+'pt',fontWeight:run.bold?'bold':undefined,fontStyle:run.italic?'italic':undefined,textDecoration:[run.underline?'underline':'',run.strike?'line-through':''].join(' '),color:run.color}}>{run.field?(run.field==='PAGE'?'[Số trang]':'[Tổng số trang]'):run.text}</span>)}</div>
      <button type="button" className="button secondary" onClick={()=>onChange(text,'')}>Xóa định dạng và ảnh</button>
      {error&&<p role="alert">{error}</p>}
    </fieldset>}
  </div>;
}
