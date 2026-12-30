"use client";
import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { canRunEditorCommand,runEditorCommand } from '@/lib/editor-commands';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import type { Editor } from '@tiptap/react';
import { TextSelection } from '@tiptap/pm/state';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Eraser, Highlighter, Italic, Link2, List, ListOrdered, Minus, Quote, Redo2, Search, Strikethrough, Table2, Underline, Undo2, X, Check, Plus, Globe, Superscript, Subscript, ListChecks, IndentIncrease, IndentDecrease, Type } from 'lucide-react';
import { decodeParagraphStyles, encodeParagraphStyles, type ParagraphStylePresets, safeFontFamily, validBulletGlyph, EDITOR_FONTS, EDITOR_FONT_SIZES, isSafeLink, validateContent } from '@converge/shared';
import { captureStyle, applyNamedStyle, resetNamedStyle, loadStyles, saveStyles } from '@/lib/named-styles';
import {bundledFontNames,publicFontCatalog,isCatalogFont,ensureWebFont} from '@/lib/web-font-catalog';
import { findTextMatches } from '@/lib/editor-search';
import { FieldError, textFieldError } from './field-validation';
import { TableProperties } from './table-properties';
import type * as Y from 'yjs';
import { useTableResize } from '@/lib/table-resize';
import { useTableReorderHandles } from '@/lib/table-reorder-handles';
import { usePinnedTableHeaders } from '@/lib/pinned-table-headers';
import './editor-upgrade.css';

function TableMenu({ editor, locked, reorderAllowed,experimentalOrderDoc }: { editor: Editor | null; locked: boolean; reorderAllowed:boolean;experimentalOrderDoc?:Y.Doc }) {
  const [open, setOpen] = useState(false);
  const [properties,setProperties]=useState(false);
  useTableResize(editor,locked);
  useTableReorderHandles(editor,!locked&&reorderAllowed);
  usePinnedTableHeaders(editor);
  useEffect(()=>{if(!editor||editor.isDestroyed)return;const dom=editor.view.dom;const open=()=>{if(!locked&&editor.isEditable&&editor.isActive('table'))setProperties(true);};dom.addEventListener('converge-table-properties',open);return()=>dom.removeEventListener('converge-table-properties',open);},[editor,locked]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [rows, setRows] = useState(3), [cols, setCols] = useState(3);
  const [grid, setGrid] = useState({ rows: 1, cols: 1 });
  function tableAction(action:()=>unknown) {
    if(locked||!editor?.isEditable)return;
    const undo=yUndoPluginKey.getState(editor.state)?.undoManager;
    undo?.stopCapturing();
    try{action();}finally{undo?.stopCapturing();}
  }
  function insertTable(r: number, c: number) {
    if (locked || !editor?.isEditable || !Number.isInteger(r) || !Number.isInteger(c) || r < 1 || c < 1 || r > 20 || c > 20) return;
    tableAction(()=>editor.chain().focus().insertTable({ rows:r, cols:c, withHeaderRow:true }).run());
    setOpen(false);
  }

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current, menu = menuRef.current;
    if (!trigger || !menu) return;
    // The top layer escapes the toolbar's horizontal scroll container while
    // retaining DOM ancestry for the containing modal's focus trap.
    menu.showPopover();
    function position() {
      if (!trigger || !menu) return;
      const viewport = window.visualViewport;
      const leftEdge = (viewport?.offsetLeft ?? 0) + 8;
      const topEdge = (viewport?.offsetTop ?? 0) + 8;
      const width = viewport?.width ?? window.innerWidth;
      const bottomEdge = topEdge + (viewport?.height ?? window.innerHeight) - 16;
      const rightEdge = leftEdge + width - 16;
      const anchor = trigger.getBoundingClientRect();
      const strip = trigger.closest('.format-toolbar')?.getBoundingClientRect();
      if (anchor.bottom < topEdge || anchor.top > bottomEdge || (strip && (anchor.right <= strip.left || anchor.left >= strip.right))) {
        setOpen(false);
        return;
      }
      menu.style.width = `${Math.min(224, width - 16)}px`;
      const below = bottomEdge - anchor.bottom - 6, above = anchor.top - topEdge - 6;
      const opensAbove = below < Math.min(260, menu.scrollHeight) && above > below;
      const available=Math.max(0,opensAbove?above:below);
      menu.style.maxHeight = `${available}px`;
      menu.style.minHeight='0';
      const height = menu.getBoundingClientRect().height;
      menu.style.left = `${Math.max(leftEdge, Math.min(anchor.left, rightEdge - menu.getBoundingClientRect().width))}px`;
      menu.style.top = `${Math.max(topEdge, Math.min(opensAbove ? anchor.top - height - 6 : anchor.bottom + 6, bottomEdge - height))}px`;
    }
    function outside(event: PointerEvent) {
      if (!menu?.contains(event.target as Node) && !trigger?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger?.focus({ preventScroll: true });
    }
    position();
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    const observer=new ResizeObserver(position);observer.observe(trigger);observer.observe(menu);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      observer.disconnect();
      if (menu.matches(':popover-open')) menu.hidePopover();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const actions = [
    { name: 'Chèn bảng 3 × 3', disabled: locked, run: () => runEditorCommand(editor, 'table') },
    { name: 'Thêm hàng phía trên', disabled: locked || !editor?.can().addRowBefore(), run: () => runEditorCommand(editor, 'rowBefore') },
    { name: 'Thêm hàng', disabled: locked || !editor?.can().addRowAfter(), run: () => runEditorCommand(editor, 'rowAfter') },
    { name: 'Thêm cột bên trái', disabled: locked || !editor?.can().addColumnBefore(), run: () => editor?.chain().focus().addColumnBefore().run() },
    { name: 'Thêm cột', disabled: locked || !editor?.can().addColumnAfter(), run: () => runEditorCommand(editor, 'columnAfter') },
    { name: 'Hợp nhất ô', disabled: locked || !editor?.can().mergeCells(), run: () => runEditorCommand(editor, 'mergeCells') },
    { name: 'Tách ô', disabled: locked || !editor?.can().splitCell(), run: () => runEditorCommand(editor, 'splitCell') },
    { name: 'Bật/tắt hàng tiêu đề', disabled: locked || !editor?.can().toggleHeaderRow(), run: () => editor?.chain().focus().toggleHeaderRow().run() },
    { name: 'Cho phép chia hàng qua trang', disabled: locked || !editor?.isActive('table'), run: () => editor?.chain().focus().updateAttributes('tableRow', { splitAcrossPages: true }).run() },
    { name: 'Giữ hàng cùng trang', disabled: locked || !editor?.isActive('table'), run: () => editor?.chain().focus().updateAttributes('tableRow', { splitAcrossPages: false }).run() },
    { name: 'Xóa hàng', disabled: locked || !editor?.isActive('table'), run: () => editor?.chain().focus().deleteRow().run() },
    { name: 'Xóa cột', disabled: locked || !editor?.isActive('table'), run: () => editor?.chain().focus().deleteColumn().run() },
    { name: 'Xóa bảng', disabled: locked || !editor?.isActive('table'), run: () => editor?.chain().focus().deleteTable().run() },
    { name: 'Thuộc tính bảng', disabled: locked || !editor?.isActive('table'), run: () => runEditorCommand(editor,'tableProperties') },
  ];
  return <div className="format-table"><button ref={triggerRef} type="button" className={`format-button ${open ? 'active' : ''}`} disabled={locked} aria-label="Công cụ bảng" title="Công cụ bảng" aria-expanded={open} aria-controls={open ? menuId : undefined} onMouseDown={event => event.preventDefault()} onClick={() => setOpen(value => !value)}><Table2 size={17} strokeWidth={1.8} aria-hidden="true"/></button>{open && <div ref={menuRef} id={menuId} popover="manual" className="format-table-menu" role="group" aria-label="Tùy chọn bảng" onKeyDown={event => {
    if (event.target instanceof HTMLSelectElement || (event.target as HTMLElement).closest('.table-insert-grid') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next]?.focus();
  }}><div className="table-insert-grid" role="group" aria-label="Lưới chèn bảng" onKeyDown={event => {
    const offsets: Record<string,[number,number]> = { ArrowUp:[-1,0], ArrowDown:[1,0], ArrowLeft:[0,-1], ArrowRight:[0,1] };
    const offset=offsets[event.key];
    if (!offset) return;
    event.preventDefault(); event.stopPropagation();
    const next={ rows:Math.max(1,Math.min(10,grid.rows+offset[0])), cols:Math.max(1,Math.min(10,grid.cols+offset[1])) };
    setGrid(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-grid-row="${next.rows}"][data-grid-col="${next.cols}"]`)?.focus();
  }}>
    <div className="table-insert-preview" aria-live="polite">{grid.rows} × {grid.cols}</div>
    <div className="table-insert-cells">{Array.from({length:100},(_,index)=>{
      const r=Math.floor(index/10)+1,c=index%10+1;
      return <button key={index} type="button" disabled={locked} data-grid-row={r} data-grid-col={c} aria-label={`Chèn bảng ${r} hàng ${c} cột`} tabIndex={r===grid.rows&&c===grid.cols?0:-1} className={r<=grid.rows&&c<=grid.cols?'grid-active':''} onFocus={()=>setGrid({rows:r,cols:c})} onPointerEnter={()=>setGrid({rows:r,cols:c})} onMouseDown={event=>event.preventDefault()} onClick={()=>insertTable(r,c)}/>;
    })}</div>
  </div><div className="custom-table-size"><label>Hàng<select aria-label="Số hàng" value={rows} onChange={event => setRows(Number(event.target.value))}>{Array.from({ length: 20 }, (_, i) => i + 1).map(value => <option key={value}>{value}</option>)}</select></label><label>Cột<select aria-label="Số cột" value={cols} onChange={event => setCols(Number(event.target.value))}>{Array.from({ length: 20 }, (_, i) => i + 1).map(value => <option key={value}>{value}</option>)}</select></label><button type="button" disabled={locked} onClick={() => insertTable(rows, cols)}>Chèn bảng tùy chọn</button></div>{actions.map(action => <button type="button" key={action.name} disabled={action.disabled} onMouseDown={event => event.preventDefault()} onClick={() => { tableAction(action.run); setOpen(false); }}>{action.name}</button>)}</div>}{properties&&editor&&<TableProperties editor={editor} reorderAllowed={reorderAllowed} experimentalOrderDoc={experimentalOrderDoc} onClose={()=>setProperties(false)}/>}</div>;
}

function useRecentPreference(key:string,valid:(value:string)=>boolean){
 const [state,setState]=useState<{key:string;values:string[]}>({key:'',values:[]});
 useEffect(()=>{let values:string[]=[];try{const parsed=JSON.parse(localStorage.getItem(key)??'[]');if(Array.isArray(parsed))values=parsed.filter((v):v is string=>typeof v==='string'&&valid(v)).slice(0,12);}catch{}setState({key,values});},[key]);
 function remember(value:string){
  if(!valid(value))return;
  const values=[value,...(state.key===key?state.values:[]).filter(v=>v!==value)].slice(0,12);
  try{localStorage.setItem(key,JSON.stringify(values));}catch{}
  setState({key,values});
 }
 return {values:state.key===key?state.values:[],remember};
}
function selectedMarkState(editor:Editor|null,name:string):boolean|'mixed'{
 if(!editor)return false;
 if(editor.state.selection.empty)return editor.isActive(name);
 let yes=false,no=false;
 editor.state.doc.nodesBetween(editor.state.selection.from,editor.state.selection.to,node=>{if(node.isText){if(node.marks.some(m=>m.type.name===name))yes=true;else no=true;}});
 return yes&&no?'mixed':yes;
}
function selectedStyleValue(editor:Editor|null,name:string,fallback:string){
 if(!editor)return fallback;
 if(editor.state.selection.empty)return String(editor.getAttributes('textStyle')[name]||fallback);
 const values=new Set<string>();
 editor.state.doc.nodesBetween(editor.state.selection.from,editor.state.selection.to,node=>{if(node.isText)values.add(String(node.marks.find(m=>m.type.name==='textStyle')?.attrs[name]||fallback));});
 return values.size>1?'':values.values().next().value??fallback;
}
function ColorTools({editor,locked,userId}:{editor:Editor|null;locked:boolean;userId:string}) {
  const recent=useRecentPreference('converge:recent-colors:'+userId,v=>/^#[0-9a-f]{6}$/i.test(v));
  const presets=['#000000','#ffffff','#ff0000','#ff9900','#ffff00','#00ff00','#00ffff','#0000ff','#9900ff','#ff00ff','#fef08a'];
  const used:string[]=[];
  editor?.state.doc.descendants(node=>{
    for(const mark of node.marks){
      const color=mark.attrs.color;
      if(typeof color==='string' && /^#[0-9a-f]{6}$/i.test(color) && !used.includes(color.toLowerCase()))used.push(color.toLowerCase());
    }
  });
  const colors=[...new Set([...recent.values,...used])].slice(0,12);
  function apply(kind:'text'|'highlight',color:string){
    if(locked || !editor?.isEditable)return;
    if(color==='none'){if(kind==='text')editor.chain().focus().unsetColor().run();else editor.chain().focus().unsetHighlight().run();return;}
    if(!/^#[0-9a-f]{6}$/i.test(color))return;
    const applied=kind==='text'?editor.chain().focus().setColor(color).run():editor.chain().focus().setHighlight({color}).run();
    if(applied)recent.remember(color.toLowerCase());
  }
  const current=(kind:'text'|'highlight')=>{
    const value=editor?.getAttributes(kind==='text'?'textStyle':'highlight').color;
    return typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value)?value:kind==='text'?'#182c2d':'#fef08a';
  };
  return <>{(['text','highlight'] as const).map(kind=><div className="format-color-tools" key={kind}>
    <label className="format-color" title={kind==='text'?'Màu chữ':'Màu tô sáng'}><span aria-hidden="true">{kind==='text'?<Type size={16} strokeWidth={1.8}/>:<Highlighter size={16} strokeWidth={1.8}/>}</span><input type="color" aria-label={kind==='text'?'Màu chữ':'Màu tô sáng tùy chỉnh'} value={current(kind)} disabled={locked} onChange={e=>apply(kind,e.target.value)}/></label>
    <select className="format-color-palette" aria-label={kind==='text'?'Bảng màu chữ':'Bảng màu tô sáng'} title={kind==='text'?'Bảng màu chữ':'Bảng màu tô sáng'} value="" disabled={locked} onChange={e=>apply(kind,e.target.value)}>
      <option value="" disabled>▾</option><option value="none">Không màu</option>
      {colors.length>0&&<optgroup label="Màu gần đây">{colors.map(c=><option key={c} value={c}>{c.toUpperCase()}</option>)}</optgroup>}
      <optgroup label="Màu có sẵn">{presets.filter(c=>!colors.includes(c)).map(c=><option key={c} value={c}>{c.toUpperCase()}</option>)}</optgroup>
    </select>
  </div>)}</>;
}

function ListOptions({editor,locked}:{editor:Editor|null;locked:boolean}){
  const [start,setStart]=useState('1');
  const [glyph,setGlyph]=useState('');
  const [listMessage,setListMessage]=useState('');
  if(!editor)return null;
  const type=editor.isActive('orderedList')?'orderedList':editor.isActive('bulletList')?'bulletList':null;
  function update(attrs:Record<string,unknown>){
    if(!type||!editor?.isEditable||locked)return;
    const sel=editor.state.selection;
    for(let depth=sel.$from.depth;depth>0;depth--){
      const node=sel.$from.node(depth);
      if(node.type.name!==type)continue;
      const tr=editor.state.tr.setNodeMarkup(sel.$from.before(depth),undefined,{...node.attrs,...attrs});
      try{validateContent(tr.doc.toJSON());}catch{return;}
      const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();
      editor.view.dispatch(tr);undo?.stopCapturing();editor.view.focus();break;
    }
  }
  function changeNumberingMode(mode:string){
    if(!editor?.isEditable||locked||type!=='orderedList')return;
    const sel=editor.state.selection;let depth=0;
    for(let d=1;d<=sel.$from.depth;d++)if(sel.$from.node(d).type.name==='orderedList'){depth=d;break;}
    if(!depth)return;
    const pos=sel.$from.before(depth),root=sel.$from.node(depth),tr=editor.state.tr;
    tr.setNodeMarkup(pos,undefined,{...root.attrs,numberingMode:mode==='compound'?'compound':null});
    // Compound numbering is one hierarchy with a single root start;
    // preserve independent child starts by refusing the switch until reset.
    let invalid=false;root.descendants(n=>{if(n.type.name==='orderedList'&&Number(n.attrs.start??1)!==1)invalid=true;});
    if(mode==='compound'&&invalid){setListMessage('Đặt số bắt đầu của các cấp con về 1 trước khi dùng đánh số liên cấp.');return;}
    try{validateContent(tr.doc.toJSON());}catch{return;}
    const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();editor.view.dispatch(tr);undo?.stopCapturing();editor.view.focus();setListMessage('');
  }
  function continueList(){
    if(!editor||type!=='orderedList')return;
    const sel=editor.state.selection;
    for(let depth=sel.$from.depth;depth>0;depth--){
      if(sel.$from.node(depth).type.name!=='orderedList')continue;
      const parent=sel.$from.node(depth-1),index=sel.$from.index(depth-1);
      for(let i=index-1;i>=0;i--){const candidate=parent.child(i);if(candidate.type.name==='orderedList'){
        const next=Number(candidate.attrs.start??1)+candidate.childCount;
        if(next<=99999)update({start:next,listStyle:candidate.attrs.listStyle??null});return;
      }}
      return;
    }
  }
  let compound=false,nestedCompound=false;for(let d=1;d<=editor.state.selection.$from.depth;d++){const n=editor.state.selection.$from.node(d);if(n.type.name==='orderedList'){if(compound)nestedCompound=true;if(n.attrs.numberingMode==='compound')compound=true;}}
  const style=type?editor.getAttributes(type).listStyle??(type==='orderedList'?'decimal':'disc'):'';
  return <>
   <button type="button" className="format-button" title="Danh sách kiểm tra" aria-label="Danh sách kiểm tra" aria-pressed={editor.isActive('taskList')} disabled={locked} onMouseDown={e=>e.preventDefault()} onClick={()=>runEditorCommand(editor,'checklist')}><ListChecks size={17} strokeWidth={1.8} aria-hidden="true"/></button>
   <button type="button" className="format-button" title="Tăng cấp danh sách" aria-label="Tăng cấp danh sách" disabled={locked||!canRunEditorCommand(editor,'indentList')} onMouseDown={e=>e.preventDefault()} onClick={()=>runEditorCommand(editor,'indentList')}><IndentIncrease size={17} strokeWidth={1.8} aria-hidden="true"/></button>
   <button type="button" className="format-button" title="Giảm cấp danh sách" aria-label="Giảm cấp danh sách" disabled={locked||!canRunEditorCommand(editor,'outdentList')} onMouseDown={e=>e.preventDefault()} onClick={()=>runEditorCommand(editor,'outdentList')}><IndentDecrease size={17} strokeWidth={1.8} aria-hidden="true"/></button>
   {type&&<select aria-label="Kiểu ký hiệu danh sách" value={style} disabled={locked||compound} onChange={e=>update({listStyle:e.target.value,...(type==='bulletList'?{bulletGlyph:null}:{})})}>{(type==='orderedList'?['decimal','lower-alpha','upper-alpha','lower-roman','upper-roman']:['disc','circle','square']).map(v=><option key={v}>{v}</option>)}</select>}
   {type==='bulletList'&&<><input className="format-size" aria-label="Ký hiệu đầu dòng tùy chỉnh" maxLength={16} value={glyph} placeholder={editor.getAttributes('bulletList').bulletGlyph??'◆'} onChange={e=>setGlyph(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(validBulletGlyph(glyph))update({bulletGlyph:glyph,listStyle:null});}}}/><button type="button" disabled={locked||!validBulletGlyph(glyph)} className="format-button" aria-label="Áp dụng ký hiệu tùy chỉnh" onMouseDown={e=>e.preventDefault()} onClick={()=>update({bulletGlyph:glyph,listStyle:null})}><Check size={17} strokeWidth={1.8} aria-hidden="true"/></button></>}
   {type==='orderedList'&&<><select aria-label="Kiểu đánh số đa cấp" value={compound?'compound':'independent'} disabled={locked} onChange={e=>changeNumberingMode(e.target.value)}><option value="independent">Đánh số từng cấp</option><option value="compound">1.1 / 1.1.1</option></select>{listMessage&&<span role="status">{listMessage}</span>}<input disabled={locked||nestedCompound} className="format-size" aria-label="Bắt đầu đánh số từ" type="number" min={1} max={99999} value={start} onChange={e=>setStart(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(e.currentTarget.checkValidity())update({start:Number(start)});}}}/><button type="button" className="format-button" title="Bắt đầu lại đánh số" aria-label="Bắt đầu lại đánh số" disabled={locked||nestedCompound} onMouseDown={e=>e.preventDefault()} onClick={()=>update({start:1})}>1.</button><button type="button" className="format-button" title="Tiếp tục đánh số" aria-label="Tiếp tục đánh số" disabled={locked||nestedCompound} onMouseDown={e=>e.preventDefault()} onClick={continueList}>#</button></>}
  </>;
}
export function EditorToolbar({ editor, disabled = false, reorderAllowed=false,experimentalOrderDoc,userId='',documentStyles='',onDocumentStyles }: { editor: Editor | null; disabled?: boolean; reorderAllowed?:boolean;experimentalOrderDoc?:Y.Doc;userId?:string;documentStyles?:string;onDocumentStyles?:(styles:string,change?:()=>boolean)=>boolean }) {
  const [, redraw] = useReducer(value => value + 1, 0);
  const [advanced,setAdvanced]=useState(false);
  const [linkOpen, setLinkOpen] = useState(false), [url, setUrl] = useState(''), [linkError, setLinkError] = useState('');
  const [findOpen, setFindOpen] = useState(false), [query, setQuery] = useState(''), [replacement, setReplacement] = useState('');
  const validationId = useId();
  const [queryError, setQueryError] = useState('');
  const [matchCase,setMatchCase]=useState(false);
  const [regexMode,setRegexMode]=useState(false);
  const [regexResult,setRegexResult]=useState<{doc:import('@tiptap/pm/model').Node;query:string;matchCase:boolean;matches:{from:number;to:number}[];error?:string}|null>(null);
  const [replacementError, setReplacementError] = useState('');
  useEffect(() => { if (!editor) return; const update = () => redraw(); editor.on('transaction', update); return () => { editor.off('transaction', update); }; }, [editor]);
  const locked = !editor || disabled;
  const font=selectedStyleValue(editor,'fontFamily','Be Vietnam Pro').replace(/["']/g,'');
  const rawSize=selectedStyleValue(editor,'fontSize','16px');
  const size=rawSize?String(parseFloat(rawSize)):'';
  const [customSize,setCustomSize]=useState('');
  const [sizeUnit,setSizeUnit]=useState<'px'|'pt'>('px');
  const [fontSearch,setFontSearch]=useState('');
  const [deviceFonts,setDeviceFonts]=useState<string[]>([]);
  const [fontMessage,setFontMessage]=useState('');
  const fontHistory=useRecentPreference('converge:recent-fonts:'+userId,v=>!!safeFontFamily(v));
  const bundledFonts=bundledFontNames;
  const [showWebCatalog,setShowWebCatalog]=useState(false);
  const [fontLoading,setFontLoading]=useState(false);
  const [vietnameseOnly,setVietnameseOnly]=useState(false);
  const knownFonts=Array.from(new Set<string>([...EDITOR_FONTS,...deviceFonts,...fontHistory.values,...(safeFontFamily(font)?[font]:[])]));
  const search=fontSearch.trim().toLowerCase();
  const webChoices=publicFontCatalog.filter(f=>(showWebCatalog||search.length>=2)&&(!vietnameseOnly||f.vietnamese)&&f.family.toLowerCase().includes(search)&&!knownFonts.includes(f.family));
  const visibleFonts=knownFonts.filter(f=>f.toLowerCase().includes(search));
  async function chooseFont(value:string){
    if(!value||!editor?.isEditable||!safeFontFamily(value))return;
    const before=editor.state.doc,selection=editor.state.selection;
    if(!bundledFonts.has(value)&&isCatalogFont(value)){
      setFontLoading(true);setFontMessage('Đang tải phông chữ '+value+'…');
      try{await ensureWebFont(value);}
      catch{setFontMessage('Không tải được '+value+'. Hãy kết nối mạng hoặc chọn phông đã lưu.');return;}
      finally{setFontLoading(false);}
      if(editor.isDestroyed||!editor.isEditable||editor.state.doc!==before||!editor.state.selection.eq(selection)){setFontMessage('Vùng chọn đã thay đổi. Chọn lại phông chữ.');return;}
      setFontMessage('Đã tải '+value+' và lưu cache nếu trình duyệt cho phép.');
    }
    editor.chain().focus().setFontFamily(value).run();fontHistory.remember(value);setFontSearch('');
  }
  useEffect(()=>{
    if(!editor)return;
    let previous:unknown,alive=true;
    const scan=()=>{
      if(editor.state.doc===previous)return;previous=editor.state.doc;
      const names=new Set<string>();
      editor.state.doc.descendants(node=>{for(const mark of node.marks){const family=safeFontFamily(mark.attrs?.fontFamily);if(family&&isCatalogFont(family)&&!bundledFonts.has(family))names.add(family);}});
      for(const name of Array.from(names).slice(0,32))void ensureWebFont(name).catch(()=>{if(alive)setFontMessage('Chưa tải được font '+name+'; có thể đang dùng font thay thế.');});
    };
    scan();editor.on('transaction',scan);return()=>{alive=false;editor.off('transaction',scan);};
  },[editor]);
  async function discoverFonts(){
    const access=(window as Window&{queryLocalFonts?:()=>Promise<{family:string}[]>}).queryLocalFonts;
    if(!access){setFontMessage('Trình duyệt chưa hỗ trợ đọc phông chữ cục bộ.');return;}
    try{
      const result=await access.call(window);
      const families=Array.from(new Set(result.map(f=>safeFontFamily(f.family)).filter((f):f is string=>!!f))).sort((a,b)=>a.localeCompare(b)).slice(0,2000);
      setDeviceFonts(families);setFontMessage('Đã tìm thấy '+families.length+' họ font trên thiết bị. Font không được cài ở máy khác có thể dùng phông thay thế.');
    }catch{setFontMessage('Không có quyền truy cập danh mục font trên thiết bị.');}
  }
  const recentFonts=fontHistory.values.filter(f=>visibleFonts.some(v=>v===f));
  function applySize(value: number,unit:'px'|'pt'=rawSize.endsWith('pt')?'pt':'px') {
    if (!editor?.isEditable || locked || !Number.isFinite(value) || value < 1 || value > 400) return;
    editor.chain().focus().setFontSize(String(Math.round(value * 100) / 100) + unit).run();
    setCustomSize('');
  }
  const heading = editor?.isActive('heading') ? String(editor.getAttributes('heading').level) : editor?.getAttributes('paragraph').paragraphKind || '0';
  const defaultStyleKey='converge:default-styles:'+userId;
  const [styleMessage,setStyleMessage]=useState('');
  function useNamedStyle(name:string){
    if(!editor?.isEditable)return;
    if(name==='title'||name==='subtitle')editor.chain().focus().setParagraph().updateAttributes('paragraph',{paragraphKind:name,wordStyleChain:null}).run();
    else{const level=Number(name);if(![0,1,2,3,4,5,6].includes(level)||name==='')return;
      if(level)editor.chain().focus().setHeading({level:level as 1|2|3|4|5|6}).updateAttributes('heading',{paragraphKind:null,wordStyleChain:null}).run();
      else editor.chain().focus().setParagraph().updateAttributes('paragraph',{paragraphKind:null,wordStyleChain:null}).run();}
    const style=decodeParagraphStyles(documentStyles)?.[name];
    if(style)applyNamedStyle(editor,name,style,false);
  }
  function styleAction(action:string){
    if(!editor?.isEditable||locked||!action)return;
    try{
      const local:ParagraphStylePresets=decodeParagraphStyles(documentStyles)??{};
      if(!onDocumentStyles)throw Error('Chỉ sửa mẫu style trong chế độ chỉnh sửa tài liệu.');
      if(action==='capture'||action==='update'){
        const captured=captureStyle(editor);if(!captured)throw Error('Chọn một đoạn văn.');
        const styles=encodeParagraphStyles({...local,[heading]:captured});
        if(!onDocumentStyles(styles,action==='update'?()=>applyNamedStyle(editor,heading,captured,true):undefined))throw Error('Không cập nhật được style.');
        setStyleMessage(action==='update'?'Đã cập nhật mọi đoạn cùng style.':'Đã lưu mẫu style vào tài liệu.');
      }else if(action==='default'){
        if(!saveStyles(defaultStyleKey,local))throw Error('Không lưu được mặc định.');
        setStyleMessage('Đã lưu mẫu mặc định cho tài liệu mới trên trình duyệt.');
      }else if(action==='reset'){
        delete local[heading];
        if(!onDocumentStyles(encodeParagraphStyles(local),()=>resetNamedStyle(editor,heading)))throw Error('Không thể reset style.');
        setStyleMessage('Đã khôi phục style gốc cho các đoạn cùng loại.');
      }else if(action==='resetDefault'){
        if(!saveStyles(defaultStyleKey,{}))throw Error('Không xóa được mặc định.');
        setStyleMessage('Đã xóa mẫu style mặc định cá nhân.');
      }
    }catch(e){setStyleMessage(e instanceof Error?e.message:'Không thể thực hiện style.');}
  }
  useEffect(()=>{if(!editor||editor.isDestroyed)return;const dom=editor.view.dom;const handler=(e:Event)=>{const kind=(e as CustomEvent).detail;if(kind==='title'||kind==='subtitle')useNamedStyle(kind);else if(['capture','update','reset'].includes(kind))styleAction(kind);};dom.addEventListener('converge-named-style',handler);return()=>dom.removeEventListener('converge-named-style',handler);});
  const searchDoc=editor?.state.doc;
  useEffect(()=>{
    if(!findOpen||!regexMode||!searchDoc||!query)return;
    const result=(matches:{from:number;to:number}[],error?:string)=>setRegexResult({doc:searchDoc,query,matchCase,matches,error});
    if(query.length>256){result([],'Regex tối đa 256 ký tự.');return;}
    const blocks:{start:number;text:string}[]=[];let total=0;
    searchDoc.descendants((node,pos)=>{if(!node.isTextblock)return;let text='';node.forEach(child=>{text+=child.isText?child.text!:child.type.name==='hardBreak'?'\n':'\ufffc'.repeat(child.nodeSize);});total+=text.length;blocks.push({start:pos+1,text});return false;});
    if(total>2000000){result([],'Tài liệu vượt giới hạn tìm Regex.');return;}
    let worker:Worker;
    try{worker=new Worker(new URL('../lib/editor-regex.worker.ts',import.meta.url));}catch{result([],'Trình duyệt không hỗ trợ tìm Regex an toàn.');return;}
    let done=false;const finish=(matches:{from:number;to:number}[],error?:string)=>{if(done)return;done=true;clearTimeout(timer);worker.terminate();result(matches,error);};
    const timer=setTimeout(()=>finish([],'Regex quá phức tạp hoặc hết thời gian xử lý.'),1500);
    worker.onmessage=e=>finish(e.data.matches??[],e.data.error);worker.onerror=()=>finish([],'Không thể chạy Regex.');worker.postMessage({blocks,pattern:query,matchCase});
    return()=>{done=true;clearTimeout(timer);worker.terminate();};
  },[findOpen,regexMode,searchDoc,query,matchCase]);
  const currentRegex=regexMode&&regexResult?.doc===searchDoc&&regexResult?.query===query&&regexResult?.matchCase===matchCase?regexResult:null;
  const regexPending=regexMode&&!!query&&!currentRegex;
  const matches = regexMode?(currentRegex?.matches??[]):editor && query.length <= 2000000 ? findTextMatches(editor.state.doc, query, 2001, matchCase) : [];
  const truncated = matches.length > 2000;
  const found = truncated ? matches.slice(0, 2000) : matches;
  const button = (label: string, Icon: typeof Bold, run: () => unknown, active: boolean|'mixed' = false, extraDisabled = false) => <button key={label} type="button" className={`format-button ${active===true ? 'active' : active==='mixed'?'format-mixed':''}`} aria-label={label} title={label} aria-pressed={active} disabled={locked || extraDisabled} onMouseDown={event => event.preventDefault()} onClick={run}><Icon size={17} strokeWidth={1.8} aria-hidden="true"/></button>;
  function applyLink(event: React.FormEvent) {
    event.preventDefault();
    if (!editor || locked) return;
    const value = url.trim();
    const normalized = /^[a-z][\w+.-]*:/i.test(value) ? value : `https://${value}`;
    const error = textFieldError(value, { label: 'Đường dẫn liên kết', max: 2048 }) ||
      (isSafeLink(normalized) ? '' : 'Nhập liên kết HTTP, HTTPS hoặc mailto hợp lệ.');
    setLinkError(error);
    if (error) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href: normalized, target: '_blank', rel: 'noopener noreferrer nofollow' }).run();
    setLinkOpen(false);
  }

  function findNext() {
    const error = textFieldError(query, { label: 'Nội dung cần tìm', max: 2000000, trim: false });
    setQueryError(error);
    if (error || !editor || !found.length || (regexMode&&(!currentRegex||currentRegex.doc!==editor.state.doc))) return;
    const next = found.find(match => match.from >= editor.state.selection.to) ?? found[0]!;
    editor.chain().focus().setTextSelection(next).scrollIntoView().run();
  }

  function replace(matches: { from: number; to: number }[], next?: { from: number; to: number }) {
    if (!editor || locked || !matches.length || (regexMode&&(!currentRegex||currentRegex.doc!==editor.state.doc))) return;
    const removed = matches.reduce((length, match) => length + match.to - match.from, 0);
    const projectedLength = editor.state.doc.textContent.length - removed + replacement.length * matches.length;
    if (projectedLength > 2000000) {
      setReplacementError('Nội dung sau khi thay thế vượt giới hạn kích thước tài liệu.');
      return;
    }
    const transaction = editor.state.tr;
    for (const match of [...matches].reverse()) transaction.insertText(replacement, match.from, match.to);
    try { validateContent(transaction.doc.toJSON()); }
    catch {
      setReplacementError('Nội dung sau khi thay thế vượt giới hạn hoặc có cấu trúc không được hỗ trợ.');
      return;
    }
    setReplacementError('');
    if (next) {
      const from = transaction.mapping.map(next.from, 1);
      const to = transaction.mapping.map(next.to, -1);
      transaction.setSelection(TextSelection.create(transaction.doc, from, to)).scrollIntoView();
    }
    const undo = yUndoPluginKey.getState(editor.state)?.undoManager;
    undo?.stopCapturing();
    editor.view.dispatch(transaction);
    undo?.stopCapturing();
    editor.commands.focus();
  }

  function replaceCurrent() {
    if (!editor || locked) return;
    const { from, to } = editor.state.selection;
    const index = found.findIndex(match => match.from === from && match.to === to);
    if (index < 0) return findNext();
    const next = found.length > 1 ? found[(index + 1) % found.length] : undefined;
    replace([{ from, to }], next);
  }
  return <div className="format-toolbar-wrap"><div className="format-toolbar" data-advanced={advanced} role="toolbar" aria-label="Định dạng văn bản">
    <div className="format-group">{button('Hoàn tác', Undo2, () => runEditorCommand(editor, 'undo'), false, !editor?.can().undo())}{button('Làm lại', Redo2, () => runEditorCommand(editor, 'redo'), false, !editor?.can().redo())}</div>
    <div className="format-group"><select aria-label="Kiểu đoạn văn" value={heading} disabled={locked} onChange={event=>useNamedStyle(event.target.value)}><option value="0">Văn bản thường</option><option value="title">Tiêu đề chính (Title)</option><option value="subtitle">Tiêu đề phụ (Subtitle)</option>{[1,2,3,4,5,6].map(level => <option key={level} value={level}>Tiêu đề {level}</option>)}</select><select aria-label="Quản lý kiểu đoạn văn" value="" disabled={locked} onChange={e=>styleAction(e.target.value)}><option value="">Style ▾</option><option value="capture">Lưu mẫu từ đoạn đang chọn</option><option value="update">Cập nhật mọi đoạn cùng style</option><option value="default">Lưu style mặc định</option><option value="reset">Khôi phục style gốc</option><option value="resetDefault">Xóa mặc định cá nhân</option></select>{styleMessage&&<span role="status" className="format-style-message">{styleMessage}</span>}</div>
    <div className="format-group"><input className="format-font-search" aria-label="Tìm phông chữ" placeholder="Tìm font" value={fontSearch} disabled={locked} onChange={e=>setFontSearch(e.target.value)}/><select className="format-font" aria-label="Phông chữ" value={font} disabled={locked||fontLoading} onChange={event=>void chooseFont(event.target.value)}>{!font&&<option value="">Hỗn hợp</option>}{font&&!visibleFonts.some(f=>f===font)&&<option value={font}>{font}</option>}{recentFonts.length>0&&<optgroup label="Phông chữ gần đây">{recentFonts.map(f=><option key={f} value={f}>{f}</option>)}</optgroup>}<optgroup label="Phông web đã đóng gói">{visibleFonts.filter(f=>bundledFonts.has(f)&&!recentFonts.includes(f)).map(name=><option key={name} value={name}>{name}</option>)}</optgroup>{deviceFonts.length>0&&<optgroup label="Phông trên thiết bị">{visibleFonts.filter(f=>deviceFonts.includes(f)&&!bundledFonts.has(f)&&!recentFonts.includes(f)).map(name=><option key={name} value={name}>{name}</option>)}</optgroup>}<optgroup label="Phông hệ thống / có thể cần cài">{visibleFonts.filter(f=>!bundledFonts.has(f)&&!deviceFonts.includes(f)&&!recentFonts.includes(f)).map(name=><option key={name} value={name}>{name}</option>)}</optgroup>{webChoices.length>0&&<optgroup label="Phông web tải theo yêu cầu">{webChoices.map(f=><option key={f.id} value={f.family}>{f.family}</option>)}</optgroup>}</select><button type="button" className="format-button" disabled={locked||fontLoading} aria-label="Danh mục phông web" aria-expanded={showWebCatalog} onMouseDown={e=>e.preventDefault()} onClick={()=>setShowWebCatalog(v=>!v)}><Globe size={17} strokeWidth={1.8} aria-hidden="true"/></button>{showWebCatalog&&<label title="Chỉ hiện phông web hỗ trợ tiếng Việt"><input type="checkbox" checked={vietnameseOnly} onChange={e=>setVietnameseOnly(e.target.checked)}/>VI</label>}<button type="button" className="format-button" disabled={locked} aria-label="Thêm phông chữ từ thiết bị" title="Chỉ đọc tên phông chữ được cài khi bạn cấp quyền" onMouseDown={e=>e.preventDefault()} onClick={()=>void discoverFonts()}><Plus size={17} strokeWidth={1.8} aria-hidden="true"/></button>{fontMessage&&<span role="status">{fontMessage}</span>}<select className="format-size" aria-label="Cỡ chữ" value={size} disabled={locked} onChange={event => { const value = EDITOR_FONT_SIZES.find(size => size === event.target.value); if (value) editor?.chain().focus().setFontSize(`${value}px`).run(); }}>{!EDITOR_FONT_SIZES.includes(size as typeof EDITOR_FONT_SIZES[number]) && <option value={size}>{size}</option>}{EDITOR_FONT_SIZES.map(value => <option key={value} value={value}>{value}</option>)}</select><button type="button" className="format-button" aria-label="Giảm cỡ chữ" title="Giảm cỡ chữ" disabled={locked || !size || Number(size)<=1} onMouseDown={e=>e.preventDefault()} onClick={()=>applySize(Math.max(1,Number(size)-1))}><Minus size={17} strokeWidth={1.8} aria-hidden="true"/></button><button type="button" className="format-button" aria-label="Tăng cỡ chữ" title="Tăng cỡ chữ" disabled={locked || !size || Number(size)>=400} onMouseDown={e=>e.preventDefault()} onClick={()=>applySize(Math.min(400,Number(size)+1))}><Plus size={17} strokeWidth={1.8} aria-hidden="true"/></button><input className="format-size" aria-label="Cỡ chữ tùy chỉnh" title="Nhập cỡ chữ 1–400 rồi Enter" type="number" min={1} max={400} step={0.01} value={customSize} placeholder={size||'Hỗn hợp'} disabled={locked} onChange={e=>setCustomSize(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(e.currentTarget.checkValidity() && customSize)applySize(Number(customSize),sizeUnit);}}}/><select aria-label="Đơn vị cỡ chữ tùy chỉnh" value={sizeUnit} disabled={locked} onChange={e=>setSizeUnit(e.target.value==='pt'?'pt':'px')}><option value="px">px</option><option value="pt">pt</option></select></div>
    <div className="format-group">{button('Chữ đậm', Bold, () => runEditorCommand(editor, 'bold'), selectedMarkState(editor,'bold'))}{button('Chữ nghiêng', Italic, () => runEditorCommand(editor, 'italic'), selectedMarkState(editor,'italic'))}{button('Gạch chân', Underline, () => runEditorCommand(editor, 'underline'), selectedMarkState(editor,'underline'))}{button('Gạch ngang', Strikethrough, () => runEditorCommand(editor, 'strike'), selectedMarkState(editor,'strike'))}<button type="button" className="format-button" aria-label="Chỉ số trên" title="Chỉ số trên" aria-pressed={!!editor?.isActive('scriptPosition',{position:'super'})} disabled={locked} onMouseDown={event=>event.preventDefault()} onClick={()=>runEditorCommand(editor,'superscript')}><Superscript size={17} strokeWidth={1.8} aria-hidden="true"/></button><button type="button" className="format-button" aria-label="Chỉ số dưới" title="Chỉ số dưới" aria-pressed={!!editor?.isActive('scriptPosition',{position:'sub'})} disabled={locked} onMouseDown={event=>event.preventDefault()} onClick={()=>runEditorCommand(editor,'subscript')}><Subscript size={17} strokeWidth={1.8} aria-hidden="true"/></button><ColorTools editor={editor} locked={locked} userId={userId}/>{button('Tô sáng', Highlighter, () => editor?.chain().focus().toggleHighlight({ color: '#fef08a' }).run(), !!editor?.isActive('highlight'))}</div>
    <div className="format-group">{button('Căn trái', AlignLeft, () => runEditorCommand(editor, 'alignLeft'), !!editor?.isActive({ textAlign: 'left' }))}{button('Căn giữa', AlignCenter, () => runEditorCommand(editor, 'alignCenter'), !!editor?.isActive({ textAlign: 'center' }))}{button('Căn phải', AlignRight, () => runEditorCommand(editor, 'alignRight'), !!editor?.isActive({ textAlign: 'right' }))}{button('Căn đều', AlignJustify, () => runEditorCommand(editor, 'justify'), !!editor?.isActive({ textAlign: 'justify' }))}</div>
    <div className="format-group">{button('Danh sách', List, () => runEditorCommand(editor, 'bullets'), !!editor?.isActive('bulletList'))}{button('Danh sách đánh số', ListOrdered, () => runEditorCommand(editor, 'numbers'), !!editor?.isActive('orderedList'))}<ListOptions editor={editor} locked={locked}/>{button('Trích dẫn', Quote, () => runEditorCommand(editor, 'quote'), !!editor?.isActive('blockquote'))}{button('Đường phân cách', Minus, () => runEditorCommand(editor, 'rule'))}</div>
    <div className="format-group">{button('Chèn liên kết', Link2, () => { setUrl(editor?.getAttributes('link').href || ''); setLinkOpen(!linkOpen); setLinkError(''); }, !!editor?.isActive('link'))}<TableMenu editor={editor} locked={locked} reorderAllowed={reorderAllowed} experimentalOrderDoc={experimentalOrderDoc} />{button('Xóa định dạng', Eraser, () => runEditorCommand(editor, 'clear'))}<button type="button" className={`format-button ${findOpen ? 'active' : ''}`} aria-label="Tìm và thay thế" title="Tìm và thay thế" aria-pressed={findOpen} onClick={() => setFindOpen(!findOpen)}><Search size={17} strokeWidth={1.8} aria-hidden="true"/></button></div>
    <button type="button" className="format-button format-more" aria-label="Thêm công cụ định dạng" title="Thêm công cụ định dạng" aria-expanded={advanced} onMouseDown={e=>e.preventDefault()} onClick={()=>setAdvanced(v=>!v)}>{advanced?"−":"⋯"}</button>
  </div>{linkOpen && <form className="format-link-panel" noValidate onSubmit={applyLink}><input aria-label="Đường dẫn liên kết" value={url} onChange={event => { setUrl(event.target.value); setLinkError(''); }}
    aria-invalid={Boolean(linkError)} aria-describedby={linkError ? `${validationId}-link` : undefined} placeholder="https://example.com" autoFocus /><button className="button primary small" disabled={locked}>Áp dụng</button><button className="button ghost small" type="button" disabled={locked} onClick={() => { editor?.chain().focus().unsetLink().run(); setLinkOpen(false); }}>Bỏ liên kết</button><button className="icon-button" type="button" aria-label="Đóng liên kết" onClick={() => setLinkOpen(false)}><X size={15} /></button><FieldError id={`${validationId}-link`} message={linkError} /></form>}{findOpen && <div className="format-find-panel"><input aria-label="Tìm trong tài liệu" value={query} onChange={event => { const value = event.target.value;
      setQuery(value);
      setQueryError(textFieldError(value, { label: 'Nội dung cần tìm', min: 0, max: 2000000, trim: false }));
      setReplacementError(''); }}
    aria-invalid={Boolean(queryError)} aria-describedby={queryError ? `${validationId}-query` : undefined} placeholder="Tìm nội dung…" autoFocus onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); findNext(); } }} /><FieldError id={`${validationId}-query`} message={queryError} /><label><input type="checkbox" checked={matchCase} onChange={event=>{setMatchCase(event.target.checked);setReplacementError('');}}/> Phân biệt chữ hoa/thường</label><label><input type="checkbox" checked={regexMode} onChange={e=>{setRegexMode(e.target.checked);setRegexResult(null);setReplacementError('');}}/> Biểu thức chính quy</label>{regexMode&&<small>Regex tối đa 256 ký tự; bỏ qua kết quả rỗng, thay thế bằng văn bản thuần (không mở rộng nhóm $1).</small>}{currentRegex?.error&&<span role="alert">{currentRegex.error}</span>}<span role="status">{regexPending?'Đang tìm Regex…':truncated ? 'Hơn 2.000 kết quả' : `${found.length} kết quả`}</span><button type="button" onClick={findNext} disabled={!found.length}>Tìm tiếp</button><input aria-label="Nội dung thay thế" value={replacement} onChange={event => { const value = event.target.value;
      setReplacement(value);
      setReplacementError(textFieldError(value, { label: 'Nội dung thay thế', min: 0, max: 2000000, trim: false })); }}
    aria-invalid={Boolean(replacementError)} aria-describedby={replacementError ? `${validationId}-replacement` : undefined} placeholder="Thay bằng…" /><FieldError id={`${validationId}-replacement`} message={replacementError} /><button type="button" onClick={replaceCurrent} disabled={locked || !found.length}>Thay thế</button><button type="button" onClick={() => replace(found)} disabled={locked || !found.length}>{truncated ? 'Thay 2.000 kết quả' : 'Thay tất cả'}</button><button className="icon-button" aria-label="Đóng tìm kiếm" onClick={() => setFindOpen(false)}><X size={15} /></button></div>}</div>;
}
