"use client";
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {useRouter} from 'next/navigation';
import {api,type DocumentRecord} from '@/lib/api';
import {normalizePage} from '@/lib/page-settings';
import type { Editor } from '@tiptap/react';
import { NodeSelection, Selection } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import type { Mark } from '@tiptap/pm/model';
import { EDITOR_FONTS, validateContent, equationHTML, isRenderableEquation, remapPastedBookmarks, type DocumentContent } from '@converge/shared';
import { Modal } from './ui';
import { RunningDesignControl } from './running-design-control';
import { RunningPageOptions, type RunningPatch } from './running-page-options';
import type { PageLayout } from './page-layout';
import { canRunEditorCommand, runEditorCommand } from '@/lib/editor-commands';

type Kind = 'word' | 'wordReview' | 'textFile' | 'header' | 'toc' | 'equation';
function insertChecked(editor: Editor, content: DocumentContent[], beforeCommit?: () => void) {
  if (!editor.isEditable || editor.isDestroyed) throw new Error('Tài liệu đang ở chế độ chỉ xem.');
  // Construct a candidate transaction first; validation must precede mutation.
  const nodes = content.map(node => editor.schema.nodeFromJSON(node));
  const tr = editor.state.tr;
  const slice = editor.schema.node('doc', null, nodes).slice(0, nodes.reduce((n, node) => n + node.nodeSize, 0));
  tr.replaceSelection(remapPastedBookmarks(slice));
  validateContent(tr.doc.toJSON());
  if (tr.docChanged) {
    beforeCommit?.();
    const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();
    try{editor.view.dispatch(tr.scrollIntoView());}finally{undo?.stopCapturing();}
  }
}

export function DocumentExtras({ kind, editor, writable, layoutWritable, layout, onLayout, onClose }: {
  kind: Kind; editor: Editor | null; writable: boolean; layoutWritable: boolean; layout: PageLayout; onLayout: (value: PageLayout, base: PageLayout) => boolean; onClose: () => void;
}) {
  const router=useRouter();
  const [baseLayout] = useState(layout);
  const [runningPatch, setRunningPatch] = useState<RunningPatch>({});
  const [header, setHeader] = useState(layout.header ?? '');
  const [footer, setFooter] = useState(layout.footer ?? '');
  const [originalEquation] = useState(() => editor?.state.selection instanceof NodeSelection && ['equationBlock','equationInline'].includes(editor.state.selection.node.type.name) ? editor.state.selection.node : null);
  const equationInput=useRef<HTMLInputElement>(null);
  const [equationMode,setEquationMode]=useState<'inline'|'block'>(originalEquation?.type.name==='equationInline'?'inline':'block');
  const [equation, setEquation] = useState<string>(originalEquation?.attrs.latex ?? '');
  const [originalToc] = useState(() => editor?.state.selection instanceof NodeSelection && editor.state.selection.node.type.name === 'documentToc' ? editor.state.selection.node : null);
  const [minLevel, setMinLevel] = useState<number>(originalToc?.attrs.minLevel ?? 1);
  const [maxLevel, setMaxLevel] = useState<number>(originalToc?.attrs.maxLevel ?? 6);
  const [tocStyle, setTocStyle] = useState<string>(originalToc?.attrs.tocStyle ?? 'dots');
  const [tocFont, setTocFont] = useState<string>(originalToc?.attrs.tocFont ?? 'Be Vietnam Pro');
  const [tocSize, setTocSize] = useState<number>(originalToc?.attrs.tocSize ?? 14);
  const [tocSpacing, setTocSpacing] = useState<number>(originalToc?.attrs.tocSpacing ?? 1.5);
  const tocAttrs = { minLevel, maxLevel, tocStyle, tocFont, tocSize, tocSpacing };
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const headings: { level: number; text: string }[] = [];
  editor?.state.doc.descendants(node => { if (node.type.name === 'heading' && node.textContent.trim()) headings.push({ level: node.attrs.level, text: node.textContent }); });
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setError('');
    if (kind === 'header') {
      if (writable && onLayout({ ...baseLayout, ...runningPatch, header, footer }, baseLayout)) onClose();
      else setError('Không áp dụng được thiết lập. Hãy đóng và mở lại hộp thoại để xem giá trị mới.');
      return;
    }
    if (!editor || !writable || !editor.isEditable) return;
    setBusy(true);
    const original = editor.state.doc;
    const selection = editor.state.selection;
    try {
      if(kind==='wordReview'){
        if(!file)throw Error('Hãy chọn tệp Word.');
        const {importReviewedWord}=await import('@/lib/word-review-import');
        const assets=(await import('@/lib/word-import-assets')).createWordImportAssets();
        const imported=await importReviewedWord(file,assets.store);
        if(!mounted.current)return;
        const result=await api<{document:DocumentRecord}>('/documents/import-word-review',{method:'POST',body:JSON.stringify({title:(file.name.replace(/\.docx$/i,'')||'Word rà soát').slice(0,180),content:imported.content,importAssets:assets.envelope(),pageLayout:normalizePage({...imported.layout.initialGeometry,...imported.layout.initialRunning}),...(imported.comments?{comments:imported.comments}:{}),...(imported.proposed?{proposed:imported.proposed,provenance:imported.provenance}:{})})});
        if(mounted.current){onClose();router.push('/documents/'+result.document.id);}return;
      }else if (kind === 'word') {
        if (!file) throw new Error('Hãy chọn tệp Word.');
        const { importWordContent } = await import('@/lib/word-file');
        const {readEditorImage}=await import('@/lib/editor-image');
        const imported = await importWordContent(file,image=>readEditorImage(editor,image));
        if (!mounted.current || editor.isDestroyed) return;
        if (!editor.state.doc.eq(original) || !editor.state.selection.eq(selection)) throw new Error('Tài liệu hoặc vùng chọn đã thay đổi. Hãy thử nhập lại.');
        if (!imported.content.content?.length) throw new Error('Tệp không chứa nội dung có thể nhập.');
        insertChecked(editor, imported.content.content, () => {
          if (editor.isEmpty && layoutWritable && (imported.initialGeometry || imported.initialRunning) && !onLayout({ ...baseLayout, ...imported.initialGeometry, ...imported.initialRunning }, baseLayout)) {
            throw new Error('Thiết lập trang vừa đổi. Hãy thử nhập lại.');
          }
        });
      } else if(kind==='textFile'){
        if(!file)throw new Error('Hãy chọn tệp.');
        const {importInterchange}=await import('@/lib/interchange-files');
        const odt=/\.odt$/i.test(file.name)?await (async()=>{const {importOdtDocument}=await import('@/lib/odt-file');const {readEditorImage}=await import('@/lib/editor-image');return importOdtDocument(file,image=>readEditorImage(editor,image));})():null;
        const rtf=/\.rtf$/i.test(file.name)?await (async()=>{if(!file.size||file.size>2_000_000)throw Error('Chọn RTF tối đa 2 MB.');const {importRtfWithAssets}=await import('@/lib/rtf-import');const {readEditorImage}=await import('@/lib/editor-image');return importRtfWithAssets(file,image=>readEditorImage(editor,image));})():null;
        const importedFile=odt??rtf;
        const imported=importedFile?.content??await importInterchange(file);
        if(!mounted.current||editor.isDestroyed)return;
        if(!editor.state.doc.eq(original)||!editor.state.selection.eq(selection))throw new Error('Tài liệu hoặc vùng chọn đã thay đổi. Hãy thử nhập lại.');
        if(!imported.content?.length)throw new Error('Tệp không chứa nội dung có thể nhập.');
        insertChecked(editor,imported.content,()=>{
          if(importedFile?.geometry&&editor.isEmpty&&layoutWritable&&!onLayout({...baseLayout,...importedFile.geometry,...importedFile.running},baseLayout))throw Error('Thiết lập trang vừa đổi. Hãy thử nhập lại.');
        });
      } else if (kind === 'toc') {
        if (!headings.length && !originalToc) throw new Error('Tài liệu chưa có tiêu đề.');
        if (minLevel > maxLevel) throw new Error('Cấp bắt đầu phải nhỏ hơn hoặc bằng cấp kết thúc.');
        if (originalToc) {
          const sel = editor.state.selection;
          if (!(sel instanceof NodeSelection) || !sel.node.eq(originalToc)) throw new Error('Mục lục đã thay đổi. Hãy chọn lại.');
          const tr = editor.state.tr.setNodeMarkup(sel.from, undefined, tocAttrs);
          validateContent(tr.doc.toJSON()); editor.view.dispatch(tr);
        } else insertChecked(editor, [{type:'documentToc',attrs:tocAttrs},{type:'paragraph'}]);
      } else {
        if (!isRenderableEquation(equation.trim())) throw new Error('Phương trình LaTeX chưa hợp lệ hoặc vượt giới hạn.');
        if(originalEquation) {
          const sel=editor.state.selection;
          if(!(sel instanceof NodeSelection)||!sel.node.eq(originalEquation))throw new Error('Vùng phương trình đã thay đổi. Hãy chọn lại.');
          const tr=editor.state.tr.setNodeMarkup(sel.from,undefined,{latex:equation.trim()});validateContent(tr.doc.toJSON());const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();try{editor.view.dispatch(tr);}finally{undo?.stopCapturing();}
        } else if(equationMode==='inline') {
          const sel=editor.state.selection;
          if(!sel.$from.parent.inlineContent||!sel.$from.sameParent(sel.$to))throw new Error('Chọn con trỏ hoặc văn bản trong cùng một đoạn.');
          const tr=editor.state.tr.replaceSelectionWith(editor.schema.nodes.equationInline!.create({latex:equation.trim()}),false);validateContent(tr.doc.toJSON());const undo=yUndoPluginKey.getState(editor.state)?.undoManager;undo?.stopCapturing();try{editor.view.dispatch(tr.scrollIntoView());}finally{undo?.stopCapturing();}
        }else insertChecked(editor, [{type:'equationBlock',attrs:{latex:equation.trim()}},{type:'paragraph'}]);
      }
      if (mounted.current) { onClose(); editor.commands.focus(); }
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : 'Không thể áp dụng.'); }
    finally { if (mounted.current) setBusy(false); }
  }
  function insertMath(template:string){const el=equationInput.current;if(!el)return;const from=el.selectionStart??equation.length,to=el.selectionEnd??from;const selected=equation.slice(from,to);const value=template.replace('◊',selected||'x');const next=equation.slice(0,from)+value+equation.slice(to);if(next.length>500){setError('Tối đa 500 ký tự LaTeX.');return;}setEquation(next);requestAnimationFrame(()=>{el.focus();const placeholder=template.indexOf('◊');el.setSelectionRange(from+(placeholder<0?value.length:placeholder),from+(placeholder<0?value.length:placeholder+(selected||'x').length));});}
  const titles = { word:'Nhập Word (.docx)',wordReview:'Nhập rà soát Word thành tài liệu mới',textFile:'Nhập TXT / HTML / Markdown / ODT / RTF', header:'Đầu trang và chân trang', toc:'Chèn mục lục', equation:'Phương trình LaTeX' };
  return <Modal title={titles[kind]} onClose={onClose}>
    <form className="page-setup-form" onSubmit={submit}>
      {kind==='header' && <><label className="page-setup-full">Đầu trang<input value={header} maxLength={180} onChange={e=>{setHeader(e.target.value);setRunningPatch(old=>({...old,headerDesign:''}));}} /></label><RunningDesignControl label="Đầu trang" text={header} value={runningPatch.headerDesign??baseLayout.headerDesign} onChange={(text,design)=>{setHeader(text);setRunningPatch(old=>({...old,headerDesign:design}));}}/><label className="page-setup-full">Chân trang<input value={footer} maxLength={180} onChange={e=>{setFooter(e.target.value);setRunningPatch(old=>({...old,footerDesign:''}));}} /></label><RunningDesignControl label="Chân trang" text={footer} value={runningPatch.footerDesign??baseLayout.footerDesign} onChange={(text,design)=>{setFooter(text);setRunningPatch(old=>({...old,footerDesign:design}));}}/><RunningPageOptions value={{...baseLayout,...runningPatch}} onChange={patch=>setRunningPatch(old=>({...old,...patch}))}/><p className="page-setup-full">Nội dung được đồng bộ theo nhánh và lặp lại khi in trên trình duyệt hỗ trợ.</p></>}
      {kind==='wordReview'&&<><label className="page-setup-full">Tệp Word có rà soát<input type="file" accept=".docx" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)} required/></label><p className="page-setup-full">Tạo tài liệu riêng mới, không sửa tài liệu đang mở. Bình luận và phản hồi được nhập dưới dạng văn bản thuần (không giữ định dạng thân bình luận), giữ neo chữ qua đoạn và ô bảng kể cả ô gộp, trạng thái giải quyết và tác giả/ngày gốc; người nhập là tác giả tài khoản Converge. Track Changes thêm/xóa chữ và định dạng được hỗ trợ được nhập thành bản gốc cùng một đề xuất đang chờ duyệt; các tác giả nguồn được ghi nhận chung, không duyệt riêng từng tác giả. Không tự chấp nhận thay đổi. Có thể nhập cùng bình luận và Track Changes nếu vùng chữ được bình luận không thay đổi giữa hai bản. Thay đổi cấu trúc hoặc neo đối tượng chưa hỗ trợ sẽ bị từ chối.</p></>}
      {kind==='word' && <><label className="page-setup-full">Tệp Word<input type="file" accept=".docx" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)} required /></label><p className="page-setup-full">Nhập tiêu đề, chữ đậm/nghiêng, danh sách, bảng và ảnh vào vùng chọn (ảnh lớn tối đa 8 MB/ảnh). Tệp có bình luận hoặc Track Changes cần dùng lệnh Nhập rà soát Word thành tài liệu mới. Thiết lập trang và đầu/chân dạng văn bản của phần đầu chỉ được nhập khi tài liệu đang trống; ảnh và rich-text trong đầu/chân Word chưa được nhập.</p></>}
      {kind==='textFile'&&<><label className="page-setup-full">Tệp văn bản<input type="file" accept=".txt,.html,.htm,.md,.markdown,.odt,.rtf" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)} required /></label><p className="page-setup-full">TXT/HTML/Markdown UTF-8, tối đa 2 MB. ODT tối đa 10 MB: rich-text, danh sách lồng, bảng gồm ô gộp và ảnh PNG/JPEG nhúng; nhập khổ/lề trang đơn khi tài liệu trống; ảnh lớn lưu vào kho ảnh; chưa hỗ trợ mọi định dạng nâng cao. RTF tối đa 2 MB: rich-text, danh sách lồng, bảng gồm ô gộp và ảnh PNG nhúng; hỗ trợ JPEG, chưa hỗ trợ mọi định dạng ô và đối tượng nâng cao. Từ chối đối tượng nhúng và field không an toàn. HTML chỉ nhập cấu trúc và định dạng an toàn, không chạy script hoặc tải ảnh từ Internet. Markdown hỗ trợ tiêu đề, đậm, nghiêng, liên kết, danh sách đơn giản và code; cú pháp khác được giữ dạng chữ. ODT/RTF hỗ trợ nhập thiết lập trang đơn và đầu/chân trang văn bản, số trang khi tài liệu trống. Các định dạng khác không nhập thiết lập trang. RTF có thể không giữ văn bản thay thế ảnh (alt), chỉ hỗ trợ Unicode và một số bảng mã đơn byte. ODT chưa giữ đầy đủ style kế thừa của bảng và nhiều master page. Cả hai chưa hỗ trợ đầu/chân trang giàu định dạng; các thuộc tính ngoài phạm vi có thể không được giữ. Giữ tệp gốc để đối chiếu.</p></>}
      {kind==='toc' && <div className="page-setup-full"><label>Cấp tiêu đề bắt đầu<select value={minLevel} onChange={e=>setMinLevel(Number(e.target.value))}>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>Heading {n}</option>)}</select></label><label>Cấp tiêu đề kết thúc<select value={maxLevel} onChange={e=>setMaxLevel(Number(e.target.value))}>{[1,2,3,4,5,6].map(n=><option key={n} value={n}>Heading {n}</option>)}</select></label><label>Kiểu mục lục<select value={tocStyle} onChange={e=>setTocStyle(e.target.value)}><option value="dots">Số trang và đường chấm</option><option value="plain">Số trang không đường chấm</option><option value="links">Chỉ liên kết</option></select></label><label>Font mục lục<select value={tocFont} onChange={e=>setTocFont(e.target.value)}>{EDITOR_FONTS.map(font=><option key={font}>{font}</option>)}</select></label><label>Cỡ chữ mục lục<input type="number" min={8} max={32} value={tocSize} onChange={e=>setTocSize(Number(e.target.value))}/></label><label>Giãn dòng mục lục<input type="number" min={1} max={3} step={0.1} value={tocSpacing} onChange={e=>setTocSpacing(Number(e.target.value))}/></label><p>Chèn danh sách từ {headings.length} tiêu đề hiện tại. Mục lục tự cập nhật khi sửa tiêu đề. Bấm vào mục để điều hướng.</p><ol>{headings.filter(h=>h.level>=minLevel && h.level<=maxLevel).slice(0,30).map((h,i)=><li key={i} style={{marginLeft:(h.level-1)*12}}>{h.text}</li>)}</ol></div>}
      {kind==='equation' && <><label className="page-setup-full">Kiểu phương trình<select disabled={!!originalEquation} value={equationMode} onChange={e=>setEquationMode(e.target.value as 'inline'|'block')}><option value="block">Phương trình dạng khối</option><option value="inline">Phương trình trong dòng</option></select></label><label className="page-setup-full">Nội dung phương trình<input ref={equationInput} value={equation} maxLength={500} onChange={e=>setEquation(e.target.value)} required /></label><div className="page-setup-full equation-tools">{([{"label":"Chữ cái Hy Lạp","items":[["α","\\alpha "],["β","\\beta "],["γ","\\gamma "],["Δ","\\Delta "],["π","\\pi "],["θ","\\theta "],["Ω","\\Omega "],["λ","\\lambda "]]},{"label":"Toán tử và quan hệ","items":[["±","\\pm "],["×","\\times "],["÷","\\div "],["∞","\\infty "],["≤","\\le "],["≥","\\ge "],["≠","\\ne "],["≈","\\approx "],["∈","\\in "],["→","\\to "]]},{"label":"Cấu trúc phương trình","items":[["Phân số","\\frac{◊}{y}"],["Căn bậc hai","\\sqrt{◊}"],["Căn bậc n","\\sqrt[n]{◊}"],["Tích phân","\\int_{0}^{1} ◊\\,dx"],["Tổng","\\sum_{i=1}^{n} ◊"],["Giới hạn","\\lim_{x\\to 0} ◊"],["Ma trận","\\begin{bmatrix}◊&b\\\\c&d\\end{bmatrix}"],["Chỉ số trên","{◊}^{2}"],["Chỉ số dưới","{◊}_{i}"],["Vector","\\vec{◊}"],["Ngoặc tròn","\\left(◊\\right)"],["Ngoặc vuông","\\left[◊\\right]"]]}]).map(group=><fieldset key={group.label}><legend>{group.label}</legend>{group.items.map(([label,template])=><button type="button" key={label} onMouseDown={e=>e.preventDefault()} onClick={()=>insertMath(template!)}>{label}</button>)}</fieldset>)}</div><div className="page-setup-full document-equation" dangerouslySetInnerHTML={{__html:equationHTML(equation,equationMode==='block')}}/><p className="page-setup-full">Chọn mẫu để chèn vào vị trí con trỏ; có thể thay các biến mẫu. Chọn lại phương trình để chỉnh sửa.</p></>}
      {error && <p className="page-setup-full" role="alert">{error}</p>}
      <div className="page-setup-actions"><button type="submit" className="button primary" disabled={busy || !writable || (kind!=='header' && !editor)}>{busy?'Đang xử lý…':'Áp dụng'}</button></div>
    </form>
  </Modal>;
}

const copiedMarkNames = ['bold','italic','underline','strike','textStyle','highlight','code','scriptPosition'];
const copiedParagraphAttrs = ['textAlign','paragraphLineHeight','spaceBefore','spaceAfter','indentLeft','indentRight','indentFirst','keepWithNext','keepLinesTogether','widowControl','pageBreakBefore','paragraphBackground','paragraphBorderColor','paragraphBorderWidth','paragraphBorderStyle','paragraphPadding','paragraphBorderSides'];
export function useFormatPainter(editor: Editor | null, writable: boolean, report: (message:string)=>void) {
  const [armed,setArmed] = useState(false);
  const stored = useRef<{editor:Editor;marks:readonly Mark[];paragraph:Record<string,unknown>;repeat:boolean;sourceSelection:Selection}|null>(null);
  const cancel = () => { stored.current=null; setArmed(false); };
  function capture(repeat=false) {
    if (!editor?.isEditable || !writable) return;
    const selection = editor.state.selection;
    let sourceMarks=editor.state.storedMarks ?? selection.$from.marks();
    if(!selection.empty){let found=false;editor.state.doc.nodesBetween(selection.from,selection.to,node=>{if(!found&&node.isText){sourceMarks=node.marks;found=true;}return !found;});}
    const paragraph:Record<string,unknown>={};
    for(let depth=selection.$from.depth;depth>0;depth--){
      const node=selection.$from.node(depth);
      if(['paragraph','heading'].includes(node.type.name)){
        for(const key of copiedParagraphAttrs) if(key in node.attrs) paragraph[key]=node.attrs[key];
        break;
      }
    }
    stored.current={editor,marks:sourceMarks.filter(m=>copiedMarkNames.includes(m.type.name)),paragraph,repeat,sourceSelection:selection};
    setArmed(true);
    editor.commands.focus();
  }
  useEffect(()=>{
    if(!editor || !writable) { stored.current=null;setArmed(false);return; }
    const apply = () => {
      const source=stored.current, sel=editor.state.selection;
      if(!source || source.editor!==editor || sel.empty || !editor.isEditable || editor.view.composing || sel.eq(source.sourceSelection)) return;
      if(!source.repeat) cancel();
      try {
        const tr=editor.state.tr;
        for(const name of copiedMarkNames){const type=editor.schema.marks[name];if(type)tr.removeMark(sel.from,sel.to,type);}
        for(const mark of source.marks)tr.addMark(sel.from,sel.to,mark);
        // Paragraph formatting is applied to the touched blocks; never copy IDs,
        // heading level, section settings or unrelated object attributes.
        editor.state.doc.nodesBetween(sel.from,sel.to,(node,pos)=>{
          if(!['paragraph','heading'].includes(node.type.name)) return;
          const current=tr.doc.nodeAt(pos);
          if(!current)return;
          const attrs={...current.attrs};
          for(const [key,value] of Object.entries(source.paragraph))if(key in attrs)attrs[key]=value;
          tr.setNodeMarkup(pos,undefined,attrs);
          return false;
        });
        validateContent(tr.doc.toJSON());
        if(tr.docChanged)editor.view.dispatch(tr);
      }catch{cancel();report('Không thể sao chép định dạng vào vùng này.');}
    };
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')cancel();};
    const keyboard=(event:KeyboardEvent)=>{if(event.shiftKey || event.key==='Shift')apply();};
    let frame=0;
    const pointer=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(apply);};
    const dom=editor.view.dom;
    dom.addEventListener('pointerup',pointer);dom.addEventListener('keyup',keyboard);dom.addEventListener('keydown',escape);
    return ()=>{cancelAnimationFrame(frame);dom.removeEventListener('pointerup',pointer);dom.removeEventListener('keyup',keyboard);dom.removeEventListener('keydown',escape);stored.current=null;setArmed(false);};
  },[editor,writable,report]);
  return {armed,capture:()=>capture(false),captureRepeated:()=>capture(true),cancel};
}

export function EditorContextMenu({ editor, allowCopy=true, writable, onComment, onImage, onEquation, onDrawing, onChart, onLink, onPaint, onSuggest, canSuggest, onCommandError, onAI }: {
  editor: Editor | null; allowCopy?:boolean; writable: boolean; canSuggest: boolean;
  onComment: () => void; onImage: () => void; onEquation: () => void; onDrawing: () => void; onChart: () => void; onLink: () => void; onPaint: () => void; onSuggest: () => void;
  onCommandError: (error: string) => void; onAI?: (request?:string,task?:'QUESTION_ANSWERING'|'REWRITE'|'PROOFREAD'|'SHORTEN'|'EXPAND'|'TRANSLATE')=>void;
}) {
  const [point, setPoint] = useState<{ x: number; y: number; threadId?:string } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!editor) return;
    const view = editor.view;
    function openWithPointer(event: MouseEvent) {
      // Shift + right-click preserves access to browser clipboard and spelling tools.
      if (event.shiftKey) return;
      const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
      if (hit) {
        const { doc, selection, tr } = view.state;
        const node = hit.inside >= 0 ? doc.nodeAt(hit.inside) : null;
        if (node && ['embeddedImage', 'inlineImage', 'equationBlock','equationInline','drawingBlock','chartBlock'].includes(node.type.name)) {
          view.dispatch(tr.setSelection(NodeSelection.create(doc, hit.inside)));
        } else if (selection.empty || !selection.ranges.some(range => hit.pos >= range.$from.pos && hit.pos <= range.$to.pos)) {
          view.dispatch(tr.setSelection(Selection.near(doc.resolve(hit.pos))));
        }
      }
      event.preventDefault();
      const target=event.target instanceof Element?event.target.closest<HTMLElement>('[data-review-thread]'):null;
      setPoint({ x: event.clientX, y: event.clientY, threadId:target?.dataset.reviewThread });
    }
    function openWithKeyboard(event: KeyboardEvent) {
      if (event.isComposing || event.defaultPrevented || !(event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey)) return;
      event.preventDefault();
      const rect = view.coordsAtPos(view.state.selection.from);
      setPoint({ x: rect.left, y: rect.bottom });
    }
    view.dom.addEventListener('contextmenu', openWithPointer);
    view.dom.addEventListener('keydown', openWithKeyboard);
    return () => {
      view.dom.removeEventListener('contextmenu', openWithPointer);
      view.dom.removeEventListener('keydown', openWithKeyboard);
    };
  }, [editor]);
  useLayoutEffect(() => {
    const current = menu.current;
    if (!point || !current) return;
    current.showPopover();
    const position = () => {
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = Math.max(0, (viewport?.width ?? innerWidth) - 16);
      const height = Math.max(0, (viewport?.height ?? innerHeight) - 16);
      current.style.maxWidth = `${width}px`;
      current.style.maxHeight = `${height}px`;
      current.style.left = `${Math.max(left, Math.min(point.x, left + width - current.offsetWidth))}px`;
      current.style.top = `${Math.max(top, Math.min(point.y, top + height - current.offsetHeight))}px`;
    };
    const outside = (event: PointerEvent) => {
      if (!current.contains(event.target as Node)) setPoint(null);
    };
    position();
    current.querySelector('button')?.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    document.addEventListener('pointerdown', outside, true);
    return () => {
      if (current.matches(':popover-open')) current.hidePopover();
      window.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('resize', position);
      window.visualViewport?.removeEventListener('scroll', position);
      document.removeEventListener('pointerdown', outside, true);
    };
  }, [point]);
  if (!point || !editor || editor.isDestroyed) return null;
  const { selection } = editor.state;
  const isTable = editor.isActive('table');
  const node = selection instanceof NodeSelection ? selection.node.type.name : undefined;
  const actions = [
    { label: 'Chọn tất cả', run: () => { runEditorCommand(editor, 'selectAll'); } },
    { label: 'Bình luận', run: onComment },
  ];
  if(point.threadId){const threadId=point.threadId;actions.push({label:'Mở bình luận tại vùng này',run:()=>{editor.view.dom.dispatchEvent(new CustomEvent('converge-open-comment',{detail:threadId}));}});}
  if (allowCopy&&!selection.empty) actions.push({ label: 'Sao chép', run: () => { runEditorCommand(editor, 'copy', onCommandError); } });
  if (writable && editor.isEditable) {
    if (allowCopy&&!selection.empty) actions.push({ label: 'Cắt', run: () => { runEditorCommand(editor, 'cut', onCommandError); } });
    actions.push({ label: 'Dán', run: () => { runEditorCommand(editor, 'paste', onCommandError); } });
    if (isTable) {
      actions.push(
        { label: 'Thuộc tính bảng', run: () => { runEditorCommand(editor, 'tableProperties'); } },
        { label: 'Thêm hàng bên trên', run: () => { runEditorCommand(editor, 'rowBefore'); } },
        { label: 'Thêm cột bên trái', run: () => { editor.chain().focus().addColumnBefore().run(); } },
        { label: 'Xóa hàng', run: () => { editor.chain().focus().deleteRow().run(); } },
        { label: 'Xóa cột', run: () => { editor.chain().focus().deleteColumn().run(); } },
        { label: 'Thêm hàng bên dưới', run: () => { runEditorCommand(editor, 'rowAfter'); } },
        { label: 'Thêm cột bên phải', run: () => { runEditorCommand(editor, 'columnAfter'); } },
      );
      if (canRunEditorCommand(editor, 'mergeCells')) actions.push({ label: 'Gộp ô đã chọn', run: () => { runEditorCommand(editor, 'mergeCells'); } });
      if (canRunEditorCommand(editor, 'splitCell')) actions.push({ label: 'Tách ô', run: () => { runEditorCommand(editor, 'splitCell'); } });
    } else if ((node === 'embeddedImage'||node==='inlineImage')) actions.push({ label: 'Chỉnh ảnh', run: onImage });
    else if (node === 'equationBlock'||node==='equationInline') actions.push({ label: 'Chỉnh phương trình', run: onEquation });
    else if(node==='drawingBlock')actions.push({label:'Chỉnh bản vẽ',run:onDrawing});
    else if(node==='chartBlock')actions.push({label:'Chỉnh biểu đồ',run:onChart});
    else {
      if (editor.isActive('link')) actions.push({ label: 'Chỉnh liên kết', run: onLink });
      if(editor.isActive('heading')){
        actions.push({label:'Văn bản thường',run:()=>{runEditorCommand(editor,'normalText');}});
        for(const level of [1,2,3,4,5,6] as const)actions.push({label:'Tiêu đề '+level,run:()=>{runEditorCommand(editor,`heading${level}`);}});
      }
      actions.push({ label: 'Chữ đậm', run: () => { runEditorCommand(editor, 'bold'); } }, { label: 'Chữ nghiêng', run: () => { runEditorCommand(editor, 'italic'); } });
      actions.push({ label: 'Chỉ số trên', run: () => { runEditorCommand(editor, 'superscript'); } }, { label: 'Chỉ số dưới', run: () => { runEditorCommand(editor, 'subscript'); } });
      if (!selection.empty) actions.push({ label: 'Sao chép định dạng', run: onPaint });
    }
    if(onAI&&!selection.empty){actions.push({label:'Hỏi AI về vùng chọn',run:()=>onAI(undefined,'QUESTION_ANSWERING')});if(writable)actions.push({label:'Viết lại với AI',run:()=>onAI('Viết lại rõ ràng, giữ nguyên dữ kiện và ý nghĩa.','REWRITE')},{label:'Sửa lỗi với AI',run:()=>onAI('Sửa lỗi trong vùng chọn, giữ nguyên số liệu.','PROOFREAD')},{label:'Rút gọn với AI',run:()=>onAI('Rút gọn vùng chọn, bảo toàn dữ kiện.','SHORTEN')},{label:'Mở rộng với AI',run:()=>onAI('Mở rộng giải thích từ ngữ cảnh, không thêm dữ kiện chưa có nguồn.','EXPAND')},{label:'Dịch với AI',run:()=>onAI('Dịch vùng chọn sang tiếng Anh, giữ nguyên dữ kiện.','TRANSLATE')});}
    if (canSuggest && !selection.empty) actions.push({ label: 'Đề xuất vùng đã chọn', run: onSuggest });
  }
  function close() {
    setPoint(null);
    editor?.view.dom.focus({ preventScroll: true });
  }
  return createPortal(<div className="editor-context-menu" ref={menu} popover="manual" role="menu" aria-label="Thao tác văn bản" onKeyDown={event => {
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const items = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
      : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    {actions.map(action => <button key={action.label} role="menuitem" tabIndex={-1} onClick={() => { close(); action.run(); }}>{action.label}</button>)}
    <small>Shift + chuột phải mở menu trình duyệt</small>
  </div>, document.body);
}
