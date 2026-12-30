"use client";
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Plus,MoreHorizontal,FilePlus,Pencil,Copy,ArrowUp,ArrowDown,FolderInput,Trash2,Link2,Download,CornerDownRight} from 'lucide-react';
import type {PaneAttrs} from '@converge/shared';
import {Modal} from './ui';

export function DocumentPaneControls({panes,active,onSelect,onAction,canEdit,canDestruct,synced,onExport,allowDownload}:{panes:PaneAttrs[];active:PaneAttrs|undefined;onSelect:(id:string)=>void;onAction:(body:Record<string,unknown>)=>Promise<void>;canEdit:boolean;canDestruct:boolean;synced:boolean;onExport:(format:'txt'|'html'|'docx')=>void;allowDownload:boolean}){
 const [name,setName]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[parent,setParent]=useState('');
 const [dialog,setDialog]=useState<'create'|'child'|'rename'|'move'|'delete'|null>(null);
 const [menuOpen,setMenuOpen]=useState(false);
 const menu=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),list=useRef<HTMLDivElement>(null);
 const disabled=busy||!synced||!canEdit;
 const depth=(id:string)=>{let n=panes.find(p=>p.id===id),d=0;while(n?.parentId&&d<3){d++;n=panes.find(p=>p.id===n?.parentId);}return d;};
 const subtree=new Set(active?[active.id]:[]);for(let pass=0;pass<panes.length;pass++)for(const p of panes)if(p.parentId&&subtree.has(p.parentId))subtree.add(p.id);
 const activeId=active?.id;
 useEffect(()=>{setDialog(null);setMessage('');if(menu.current?.matches(':popover-open'))menu.current.hidePopover();list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});},[activeId]);
 useEffect(()=>{if(!message||dialog)return;const timer=window.setTimeout(()=>setMessage(''),6500);return()=>clearTimeout(timer);},[message,dialog]);
 async function run(body:Record<string,unknown>){if(disabled)return;setBusy(true);setMessage('');try{await onAction(body);setDialog(null);setName('');}catch(e){setMessage(e instanceof Error?e.message:'Không thể đổi tab.');}finally{setBusy(false);}}
 function hideMenu(){if(menu.current?.matches(':popover-open'))menu.current.hidePopover();}
 function openDialog(kind:NonNullable<typeof dialog>){hideMenu();setMessage('');setName(kind==='rename'?active?.title??'':'');setParent(active?.parentId??'');setDialog(kind);}
 function toggleMenu(){const el=menu.current,button=trigger.current;if(!el||!button)return;if(el.matches(':popover-open')){el.hidePopover();return;}el.showPopover();const b=button.getBoundingClientRect(),v=window.visualViewport;const left=(v?.offsetLeft??0)+8,top=(v?.offsetTop??0)+8,right=left+(v?.width??innerWidth)-16,bottom=top+(v?.height??innerHeight)-16;el.style.maxHeight=Math.max(48,bottom-top)+'px';el.style.left=Math.max(left,Math.min(b.right-el.offsetWidth,right-el.offsetWidth))+'px';el.style.top=Math.max(top,Math.min(b.bottom+4,bottom-el.offsetHeight))+'px';}
 if(!active)return null;
 const title=dialog==='create'?'Thêm tab':dialog==='child'?'Thêm tab con':dialog==='rename'?'Đổi tên tab':dialog==='move'?'Di chuyển tab':'Xóa tab';
 return <section className="document-pane-controls compact-pane-bar" aria-label="Tab tài liệu">
  <div ref={list} role="tablist" aria-label="Danh sách tab">{panes.map(p=><button type="button" role="tab" title={p.title} aria-label={(p.parentId?'↳ ':'')+p.title} aria-selected={p.id===active.id} key={p.id} draggable={!disabled} onDragStart={e=>{if(disabled){e.preventDefault();return;}e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-converge-tab',p.id);}} onDragOver={e=>{if(!disabled&&e.dataTransfer.types.includes('application/x-converge-tab')){e.preventDefault();e.dataTransfer.dropEffect='move';}}} onDrop={e=>{e.preventDefault();if(disabled)return;const id=e.dataTransfer.getData('application/x-converge-tab'),source=panes.find(t=>t.id===id);if(!source||source.id===p.id||source.parentId!==p.parentId){setMessage('Chỉ kéo thả giữa các tab cùng cấp.');return;}void run({action:'move',id,beforeId:p.id});}} onClick={()=>onSelect(p.id)}>{p.parentId&&<CornerDownRight size={13} aria-hidden="true"/>}<span>{p.title}</span></button>)}</div>
  <div className="pane-quick-actions">
   {canEdit&&<button type="button" className="pane-icon" aria-label="Thêm tab" title="Thêm tab" disabled={disabled} onClick={()=>openDialog('create')}><Plus size={17}/></button>}
   <button ref={trigger} type="button" className="pane-icon" title={'Thao tác: '+active.title} aria-label="Thao tác tab" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={toggleMenu}><MoreHorizontal size={19}/></button>
  </div>
  {!synced&&<span className="pane-offline-note" title="Đổi cấu trúc tab cần kết nối; nội dung vẫn sửa ngoại tuyến.">Ngoại tuyến</span>}
  <div ref={menu} popover="auto" className="pane-command-menu" role="dialog" aria-label="Thao tác tab" onToggle={e=>setMenuOpen(e.currentTarget.matches(':popover-open'))}>
    <div className="pane-menu-title">{active.title}</div>
    {canEdit&&<><button disabled={disabled} onClick={()=>openDialog('rename')}><Pencil size={15}/>Đổi tên tab</button><button disabled={disabled||depth(active.id)>=2} onClick={()=>openDialog('child')}><FilePlus size={15}/>Thêm tab con</button><button disabled={disabled} onClick={()=>{hideMenu();void run({action:'copy',id:active.id});}}><Copy size={15}/>Sao chép tab</button><button disabled={disabled} onClick={()=>{hideMenu();void run({action:'move',id:active.id,direction:'up'});}}><ArrowUp size={15}/>Lên</button><button disabled={disabled} onClick={()=>{hideMenu();void run({action:'move',id:active.id,direction:'down'});}}><ArrowDown size={15}/>Xuống</button><button disabled={disabled} onClick={()=>openDialog('move')}><FolderInput size={15}/>Di chuyển tab</button><hr/></>}
    <button onClick={()=>{hideMenu();const u=new URL(location.href);u.searchParams.set('tab',active.id);void navigator.clipboard.writeText(u.href).then(()=>setMessage('Đã sao chép liên kết tab.')).catch(()=>setMessage('Không thể sao chép liên kết.'));}}><Link2 size={15}/>Sao chép liên kết tab</button>
    {allowDownload&&<>{(['txt','html','docx'] as const).map(format=><button key={format} onClick={()=>{hideMenu();onExport(format);}}><Download size={15}/>Xuất tất cả tab {format==='docx'?'Word':format.toUpperCase()}</button>)}</>}
    {canDestruct&&<><hr/><button className="pane-danger" disabled={disabled||subtree.size>=panes.length} onClick={()=>openDialog('delete')}><Trash2 size={15}/>Xóa tab</button></>}
  </div>
  {dialog&&createPortal(<Modal title={title} onClose={()=>{if(!busy)setDialog(null);}}><form className="pane-dialog-form" onSubmit={e=>{e.preventDefault();if(dialog==='delete'){void run({action:'delete',id:active.id});return;}if(dialog==='move'){void run({action:'move',id:active.id,parentId:parent||null});return;}const value=name.trim();if(!value)return;void run(dialog==='rename'?{action:'rename',id:active.id,title:value}:{action:'create',title:value,parentId:dialog==='child'?active.id:null});}}>
   {dialog==='delete'?<p role="group" aria-label="Xác nhận xóa tab">Xóa nội dung của {active.title}{subtree.size>1?' và '+(subtree.size-1)+' tab con/cháu':''}?</p>:dialog==='move'?<label className="field">Chuyển vào<select aria-label="Tab cha" value={parent} onChange={e=>setParent(e.target.value)}><option value="">Gốc</option>{panes.filter(p=>!subtree.has(p.id)&&depth(p.id)<2).map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>:<label className="field">Tên tab<input aria-label="Tên tab" autoFocus value={name} placeholder={dialog==='child'?'Tab con':'Tab mới'} maxLength={100} onChange={e=>setName(e.target.value)} required/></label>}
   {message&&<p role="alert">{message}</p>}
   <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={()=>setDialog(null)}>Hủy</button><button type="submit" className="button primary" disabled={disabled||(!['delete','move'].includes(dialog)&&!name.trim())}>{dialog==='delete'?'Xác nhận xóa':title}</button></div>
  </form></Modal>,document.body)}
  {message&&!dialog&&<span className="pane-status" role="status">{message}</span>}
 </section>;
}
