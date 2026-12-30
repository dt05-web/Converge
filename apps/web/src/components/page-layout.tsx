"use client";
import { useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { NodeSelection } from '@tiptap/pm/state';
import type { Doc } from 'yjs';
import { IMAGE_EDIT_DEFAULTS, readImageEdit, writeImageEdit, readImageLayout, imageMargins, isInlineImageLayout, readFixedImageAnchor, type ImageEdit, paragraphBorderSides, PARAGRAPH_BORDER_SIDES, applySectionLayout, PAPER_SIZES, isSafeEmbeddedImage, isSectionBreakKind, isValidPageGeometry, mergePageLayout, observePageLayout, pageGeometry, readPageLayout, readSectionOverrides, validateContent, writePageLayout, type PageGeometry, type SectionBreakKind } from '@converge/shared';
import { Modal } from './ui';
import { RunningDesignControl } from './running-design-control';
import { RunningPageOptions } from './running-page-options';
import {stageAsset} from '../lib/asset-outbox-store';
import { loadImageBytes, compressImage, imageSource, librarySource, listAssets, uploadImageAsset, importImageUrl, type AssetMetadata, type ImageSource } from '../lib/asset-client';
import { renderImageBlob } from '../lib/image-render';
import { currentEditorRange, type sectionAtSelection } from '../lib/editor-commands';
import { applyScopedGeometry, geometryFields, sectionIndex, sectionLayouts, type GeometryField, type GeometryScope } from '../lib/section-geometry';

import { DEFAULT_PAGE, normalizePage, saveDefaultPage, type PageLayout } from '../lib/page-settings';
export { DEFAULT_PAGE, normalizePage, pageDimensions, pagePrintCSS, type PageLayout } from '../lib/page-settings';
export function usePageLayout(doc: Doc) {
  const [layout, setLayout] = useState(() => readPageLayout(doc));
  useEffect(() => {
    const update = () => setLayout(readPageLayout(doc));
    const unsubscribe = observePageLayout(doc, update);
    update();
    return unsubscribe;
  }, [doc]);
  function change(value: PageLayout, base = layout): boolean {
    const next = mergePageLayout(base, normalizePage(value), readPageLayout(doc));
    if (!next) return false;
    writePageLayout(doc, next);
    return true;
  }
  return [layout, change] as const;
}

const unitFactors = { mm: 1, cm: 10, in: 25.4 } as const;
type PageUnit = keyof typeof unitFactors;
function GeometryFields<T extends PageGeometry>({ value, onChange }: { value: T; onChange: (value: T) => void }) {
  const [unit, setUnit] = useState<PageUnit>('mm');
  const factor = unitFactors[unit];
  const update = (key: keyof PageGeometry, amount: string) => onChange({ ...value, [key]: amount === '' ? NaN : Number(amount) * factor });
  const display = (key: 'customWidth' | 'customHeight' | 'top' | 'bottom' | 'left' | 'right') => Number.isFinite(value[key]) ? Number((value[key] / factor).toFixed(4)) : '';
  return <>
    <label>Khổ giấy<select aria-label="Khổ giấy" value={value.size} onChange={event => onChange({ ...value, size: event.target.value as PageGeometry['size'] })}>{[...Object.keys(PAPER_SIZES), 'Custom'].map(size => <option key={size} value={size}>{size === 'Custom' ? 'Tùy chỉnh' : size}</option>)}</select></label>
    <label>Hướng giấy<select aria-label="Hướng giấy" value={value.landscape ? 'landscape' : 'portrait'} onChange={event => onChange({ ...value, landscape: event.target.value === 'landscape' })}><option value="portrait">Dọc</option><option value="landscape">Ngang</option></select></label>
    <label>Đơn vị đo<select aria-label="Đơn vị đo" value={unit} onChange={event => setUnit(event.target.value as PageUnit)}><option value="mm">mm</option><option value="cm">cm</option><option value="in">inch</option></select></label>
    {value.size === 'Custom' && <>{(['customWidth', 'customHeight'] as const).map((key, index) => <label key={key}>{index === 0 ? 'Rộng khổ dọc' : 'Cao khổ dọc'} ({unit})
      <input type="number" step="any" value={display(key)} onChange={event => update(key, event.target.value)} required />
    </label>)}</>}
    {(['top', 'bottom', 'left', 'right'] as const).map((key, index) => <label key={key}>Lề {['trên', 'dưới', 'trái', 'phải'][index]} ({unit})
      <input type="number" step="any" value={display(key)} onChange={event => update(key, event.target.value)} required />
    </label>)}
  </>;
}

export function PageSetup({ layout, legacyKey, userId, onApply, onClose }: { layout: PageLayout; legacyKey: string; userId: string; onApply: (layout: PageLayout, base: PageLayout) => boolean; onClose: () => void }) {
  const [base] = useState(layout);
  const [draft, setDraft] = useState(layout);
  const [message, setMessage] = useState('');
  const [legacy] = useState(() => {
    try {
      const stored = localStorage.getItem(legacyKey);
      return stored ? normalizePage(JSON.parse(stored)) : null;
    } catch { return null; }
  });
  return <Modal title="Thiết lập trang" subtitle="Khổ giấy và lề được đồng bộ theo nhánh tài liệu." onClose={onClose}>
    <form className="page-setup-form" onSubmit={event => {
      event.preventDefault();
      if (!isValidPageGeometry(draft)) { setMessage(geometryError); return; }
      if (onApply(draft, base)) onClose();
      else setMessage('Thiết lập vừa thay đổi. Hãy mở lại hộp thoại để xem giá trị mới.');
    }}>
      <label>Chế độ tài liệu<select aria-label="Chế độ tài liệu" value={draft.paged ? 'pages' : 'pageless'} onChange={event => setDraft({ ...draft, paged: event.target.value === 'pages' })}><option value="pages">Có trang</option><option value="pageless">Không có trang</option></select></label>
      <label>Màu nền trang<input type="color" value={draft.color} onChange={event => setDraft({ ...draft, color: event.target.value })} /></label>
      <GeometryFields value={draft} onChange={setDraft} />
      <label className="page-setup-check"><input type="checkbox" checked={draft.numbers} onChange={e => setDraft({ ...draft, numbers: e.target.checked })} />Hiển thị số trang</label>
      {message && <p role="status" className="page-setup-full">{message}</p>}
      <div className="page-setup-actions">
        {legacy && <button type="button" className="button secondary" onClick={() => setDraft(legacy)}>Dùng thiết lập cũ</button>}
        <button type="button" className="button secondary" onClick={() => setDraft({ ...DEFAULT_PAGE, header: draft.header, footer: draft.footer, pdfWatermark:draft.pdfWatermark })}>Mặc định</button>
        <button type="button" className="button secondary" onClick={() => {
          if (!isValidPageGeometry(draft)) { setMessage(geometryError); return; }
          setMessage(saveDefaultPage(userId, { ...draft, header: '', footer: '' }) ? 'Đã đặt mặc định cho tài liệu mới trên trình duyệt này.' : 'Không lưu được mặc định trên trình duyệt.');
        }}>Đặt làm mặc định</button>
        <button className="button primary" type="submit">Áp dụng</button>
      </div>
    </form>
  </Modal>;
}

const geometryError = 'Khổ dọc phải rộng 70–560 mm, cao từ chiều rộng đến 560 mm. Lề 8–45 mm và vùng nội dung tối thiểu 20 mm ở mỗi chiều.';

export function ScopedGeometrySetup({ editor, doc, onClose }: { editor: Editor; doc: Doc; onClose: () => void }) {
  const [snapshot] = useState(() => ({ doc: editor.state.doc, base: readPageLayout(doc), range: currentEditorRange(editor) }));
  const [sections] = useState(() => sectionLayouts(snapshot.doc, snapshot.base));
  const current = sectionIndex(sections, snapshot.range.from);
  const [scope, setScope] = useState<GeometryScope>(snapshot.range.from === snapshot.range.to ? 'current' : 'selection');
  const [draft, setDraft] = useState(() => pageGeometry(sections[current]!.layout));
  const [fields, setFields] = useState<GeometryField[]>([]);
  const [error, setError] = useState('');
  const labels: Record<GeometryField, string> = { size: 'Khổ giấy', customWidth: 'Rộng tùy chỉnh', customHeight: 'Cao tùy chỉnh', landscape: 'Hướng giấy', top: 'Lề trên', bottom: 'Lề dưới', left: 'Lề trái', right: 'Lề phải' };
  return <Modal title="Bố cục nhiều phần" subtitle="Chỉ ghi đè những thuộc tính được chọn; các phần ngoài phạm vi giữ nguyên bố cục." onClose={onClose}>
    <form className="page-setup-form" onSubmit={event => {
      event.preventDefault();
      try {
        const patch = Object.fromEntries(fields.map(key => [key, draft[key]])) as Partial<PageGeometry>;
        if (!applyScopedGeometry(editor, doc, snapshot, scope, patch)) { setError('Tài liệu vừa thay đổi. Hãy mở lại hộp thoại.'); return; }
        onClose();
        editor.commands.focus();
      } catch { setError(geometryError); }
    }}>
      <label>Phạm vi áp dụng<select aria-label="Phạm vi áp dụng" value={scope} onChange={event => {
        const next = event.target.value as GeometryScope;
        setScope(next);
        if (!fields.length) setDraft(pageGeometry(sections[next === 'first' ? 0 : current]!.layout));
      }}>
        <option value="current">Phần hiện tại ({current + 1})</option>
        <option value="selection" disabled={snapshot.range.from === snapshot.range.to}>Các phần trong vùng chọn</option>
        <option value="first">Phần đầu tiên</option>
        <option value="all">Toàn bộ tài liệu</option>
      </select></label>
      <GeometryFields value={draft} onChange={next => {
        setFields(old => [...new Set([...old, ...geometryFields.filter(key => next[key] !== draft[key])])]);
        setDraft(next);
      }} />
      <div className="page-setup-full"><strong>Thuộc tính ghi đè</strong>
        {geometryFields.map(key => <label className="page-setup-check" key={key}><input type="checkbox" checked={fields.includes(key)} onChange={event => setFields(old => event.target.checked ? [...new Set([...old, key])] : old.filter(field => field !== key))} />{labels[key]}</label>)}
      </div>
      {error && <p role="alert" className="page-setup-full">{error}</p>}
      <div className="page-setup-actions"><button className="button primary" type="submit" disabled={!fields.length}>Áp dụng</button></div>
    </form>
  </Modal>;
}

export function SectionSetup({ editor, target, layout, onClose }: { editor: Editor; target: NonNullable<ReturnType<typeof sectionAtSelection>>; layout: PageLayout; onClose: () => void }) {
  const [kind, setKind] = useState<SectionBreakKind>(target.node.attrs.kind);
  const [draft, setDraft] = useState(() => readSectionOverrides(target.node.attrs));
  const [error, setError] = useState('');
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (editor.isDestroyed || !editor.isEditable || editor.state.doc.nodeAt(target.pos) !== target.node) {
      setError('Điểm ngắt vừa thay đổi. Hãy mở lại thiết lập phần.');
      return;
    }
    if (draft.geometry && !isValidPageGeometry(draft.geometry)) { setError(geometryError); return; }
    const tr = editor.state.tr.setNodeMarkup(target.pos, undefined, { kind, ...draft });
    validateContent(tr.doc.toJSON());
    editor.view.dispatch(tr);
    onClose();
  }
  return <Modal title="Thiết lập phần" subtitle="Ngắt phần liên tục dùng đầu trang và chân trang mới từ trang kế tiếp." onClose={onClose}>
    <form className="page-setup-form" onSubmit={submit}>
      <label>Kiểu ngắt phần<select aria-label="Kiểu ngắt phần" value={kind} onChange={event => { if (isSectionBreakKind(event.target.value)) setKind(event.target.value); }}>
        <option value="continuous">Liên tục</option><option value="nextPage">Sang trang mới</option>
      </select></label>
      <label>Số trang<select aria-label="Số trang" value={draft.numbers === null ? 'inherit' : String(draft.numbers)} onChange={event => setDraft({ ...draft, numbers: event.target.value === 'inherit' ? null : event.target.value === 'true' })}>
        <option value="inherit">Theo phần trước</option><option value="true">Hiển thị</option><option value="false">Ẩn</option>
      </select></label>
      {(['header', 'footer'] as const).map(field => {
        const label = field === 'header' ? 'Đầu trang' : 'Chân trang';
        return <div key={field}>
          <label className="page-setup-check"><input type="checkbox" checked={draft[field] === null} onChange={event => setDraft({ ...draft, [field]: event.target.checked ? null : layout[field], [field+'Design']:event.target.checked?null:layout[field==='header'?'headerDesign':'footerDesign'] })} />{label} theo phần trước</label>
          <label>{label} của phần<input maxLength={180} value={draft[field] ?? ''} disabled={draft[field] === null} onChange={event => setDraft({ ...draft, [field]: event.target.value, [field+'Design']:'' })} /></label>
          {draft[field]!==null&&<RunningDesignControl label={label+' của phần'} text={draft[field]??''} value={draft[field==='header'?'headerDesign':'footerDesign']??''} onChange={(text,design)=>setDraft(old=>({...old,[field]:text,[field+'Design']:design}))}/>}
        </div>;
      })}
      <label className="page-setup-check"><input type="checkbox" checked={!!draft.geometry} onChange={event => setDraft({ ...draft, geometry: event.target.checked ? pageGeometry(layout) : null })} />Dùng khổ giấy, hướng và lề riêng cho phần này</label>
      <RunningPageOptions value={applySectionLayout(layout,draft)} onChange={patch=>setDraft(old=>({...old,...patch}))} restart={draft.numberStart != null} onRestart={restart=>setDraft(old=>({...old,numberStart:restart ? 1 : null}))}/>
      {draft.geometry && <GeometryFields value={draft.geometry} onChange={geometry => setDraft({ ...draft, geometry })} />}
      {error && <p role="alert" className="page-setup-full">{error}</p>}
      <div className="page-setup-actions"><button className="button primary" type="submit">Áp dụng</button></div>
    </form>
  </Modal>;
}

export function setParagraphLayout(editor: Editor, attrs: Record<string, number | boolean | string | null>) {
  if (!editor.isEditable) return;
  const { from, to, $from } = editor.state.selection;
  const tr = editor.state.tr;
  const apply = (pos: number) => {
    const node = tr.doc.nodeAt(pos);
    if (node && (node.type.name === 'paragraph' || node.type.name === 'heading')) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs });
  };
  if (from === to) {
    for (let depth = $from.depth; depth > 0; depth--) {
      if (['paragraph', 'heading'].includes($from.node(depth).type.name)) { apply($from.before(depth)); break; }
    }
  } else editor.state.doc.nodesBetween(from, to, (node, pos) => { if (['paragraph', 'heading'].includes(node.type.name)) apply(pos); });
  if (tr.docChanged) { validateContent(tr.doc.toJSON()); editor.view.dispatch(tr); }
}
export function ParagraphSetup({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [initial] = useState(() => {
    const heading = editor.isActive('heading');
    return { heading, attrs: editor.getAttributes(heading ? 'heading' : 'paragraph'), doc: editor.state.doc, selection: editor.state.selection };
  });
  const current = initial.attrs;
  const [lineHeight, setLineHeight] = useState<number>(current.paragraphLineHeight ?? 1.5);
  const [before, setBefore] = useState<number>(current.spaceBefore ?? 0);
  const [after, setAfter] = useState<number>(current.spaceAfter ?? 8);
  const [indent, setIndent] = useState<number>(current.indentFirst ?? 0);
  const [leftIndent, setLeftIndent] = useState<number>(current.indentLeft ?? 0);
  const [rightIndent, setRightIndent] = useState<number>(current.indentRight ?? 0);
  const [flow, setFlow] = useState<Partial<Record<'pageBreakBefore' | 'keepWithNext' | 'keepLinesTogether' | 'widowControl', boolean>>>({});
  const [background,setBackground]=useState<string>(current.paragraphBackground??'');
  const [borderColor,setBorderColor]=useState<string>(current.paragraphBorderColor??'#000000');
  const [borderWidth,setBorderWidth]=useState<number>(current.paragraphBorderWidth??0);
  const [borderStyle,setBorderStyle]=useState<string>(current.paragraphBorderStyle??'solid');
  const [borderSides,setBorderSides]=useState<string>(current.paragraphBorderSides??'all');
  const [padding,setPadding]=useState<number>(current.paragraphPadding??0);
  const [error, setError] = useState('');
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (editor.isDestroyed || !editor.isEditable) return;
    if (editor.state.doc !== initial.doc || !editor.state.selection.eq(initial.selection)) {
      setError('Tài liệu hoặc vùng chọn vừa thay đổi. Hãy mở lại hộp thoại.');
      return;
    }
    try {
      setParagraphLayout(editor, { paragraphLineHeight: lineHeight, spaceBefore: before, spaceAfter: after, indentFirst: indent, indentLeft: leftIndent, indentRight: rightIndent, paragraphBackground:background||null, paragraphBorderColor:borderWidth?borderColor:null,paragraphBorderWidth:borderWidth&&borderSides?borderWidth:null,paragraphBorderStyle:borderWidth&&borderSides?borderStyle:null,paragraphBorderSides:borderWidth&&borderSides?borderSides:null,paragraphPadding:padding||null, ...flow });
      onClose();
      editor.commands.focus();
    } catch { setError('Không thể áp dụng định dạng cho tài liệu này.'); }
  }
  return <Modal title="Giãn dòng và đoạn văn" onClose={onClose}>
    <form className="page-setup-form" onSubmit={submit}>
      <label>Giãn dòng<select aria-label="Giãn dòng" value={lineHeight} onChange={e => setLineHeight(Number(e.target.value))}>{Array.from(new Set([lineHeight, 1, 1.15, 1.5, 2, 2.5, 3])).sort((a,b)=>a-b).map(v => <option key={v}>{v}</option>)}</select></label>
      <label>Giãn dòng tùy chỉnh<input aria-label="Giãn dòng tùy chỉnh" type="number" min={1} max={3} step={0.01} value={lineHeight} onChange={e=>setLineHeight(Number(e.target.value))} required /></label>
      <label>Trước đoạn (px)<input type="number" min={0} max={96} value={before} onChange={e => setBefore(Number(e.target.value))} required /></label>
      <label>Sau đoạn (px)<input type="number" min={0} max={96} value={after} onChange={e => setAfter(Number(e.target.value))} required /></label>
      <label>Thụt lề trái (px)<input type="number" min={0} max={384} value={leftIndent} onChange={e=>setLeftIndent(Number(e.target.value))} required /></label>
      <label>Thụt lề phải (px)<input type="number" min={0} max={384} value={rightIndent} onChange={e=>setRightIndent(Number(e.target.value))} required /></label>
      <label>Thụt đầu dòng (px)<input type="number" min={-192} max={192} value={indent} onChange={e => setIndent(Number(e.target.value))} required /></label>
      <label>Màu nền đoạn<input aria-label="Màu nền đoạn" type="color" value={background||'#ffffff'} onChange={e=>setBackground(e.target.value)}/></label>
      <button type="button" className="button" onClick={()=>setBackground('')}>Bỏ màu nền đoạn</button>
      <label>Màu viền đoạn<input aria-label="Màu viền đoạn" type="color" value={borderColor} onChange={e=>setBorderColor(e.target.value)}/></label>
      <label>Độ dày viền (px)<input type="number" min={0} max={8} step={0.5} value={borderWidth} onChange={e=>setBorderWidth(Number(e.target.value))}/></label>
      <label>Kiểu viền<select aria-label="Kiểu viền" value={borderStyle} onChange={e=>setBorderStyle(e.target.value)}>{['solid','dashed','dotted','double'].map(v=><option key={v}>{v}</option>)}</select></label>
      <label>Vị trí viền<select aria-label="Vị trí viền" value={borderSides} onChange={e=>setBorderSides(e.target.value)}>{['all','top','right','bottom','left',...(!['all','top','right','bottom','left'].includes(borderSides)?[borderSides]:[])].map(v=><option key={v}>{v||'none'}</option>)}</select></label>
      <fieldset><legend>Chọn từng cạnh viền</legend>{PARAGRAPH_BORDER_SIDES.map(side=><label key={side}><input type="checkbox" aria-label={'Viền '+side} checked={paragraphBorderSides(borderSides).includes(side)} onChange={e=>{const next=PARAGRAPH_BORDER_SIDES.filter(v=>v===side?e.target.checked:paragraphBorderSides(borderSides).includes(v));setBorderSides(next.length===4?'all':next.join(','));}}/>{side}</label>)}</fieldset>
      <label>Đệm đoạn (px)<input type="number" min={0} max={48} value={padding} onChange={e=>setPadding(Number(e.target.value))}/></label>
      {([
        { key: 'pageBreakBefore', label: 'Bắt đầu trên trang mới', fallback: false },
        { key: 'keepWithNext', label: 'Giữ cùng đoạn tiếp theo', fallback: initial.heading },
        { key: 'keepLinesTogether', label: 'Giữ các dòng cùng một trang', fallback: true },
        { key: 'widowControl', label: 'Tránh một dòng đứng riêng ở đầu hoặc cuối trang', fallback: true },
      ] as const).map(({ key, label, fallback }) => <label key={key} className="page-setup-check">
        <input type="checkbox" checked={flow[key] ?? current[key] ?? fallback}
          onChange={event => setFlow(value => ({ ...value, [key]: event.target.checked }))} />{label}
      </label>)}
      {error && <p role="alert">{error}</p>}
      <div className="page-setup-actions"><button className="button primary" type="submit" disabled={!editor.isEditable}>Áp dụng</button></div>
    </form>
  </Modal>;
}

export function ImageSetup({ initialSource,editor, documentId, userId, online, allowPending=true, paged=true, pageCount=1, onClose }: { initialSource?:'device'|'url'|'library';editor: Editor; documentId:string; userId:string; online:boolean; allowPending?:boolean; paged?:boolean; pageCount?:number; onClose: () => void }) {
  const [original] = useState(() => editor.state.selection instanceof NodeSelection && ['embeddedImage','inlineImage'].includes(editor.state.selection.node.type.name) ? editor.state.selection.node : null);
  const [initial] = useState(()=>({doc:editor.state.doc,selection:editor.state.selection}));
  const editing = !!original;
  const attrs = original?.attrs ?? {};
  const [source,setSource]=useState<ImageSource|null>(()=>attrs.assetId&&attrs.assetDocumentId?{src:null,assetId:attrs.assetId,assetDocumentId:attrs.assetDocumentId,assetPending:attrs.assetPending===true?true:null}:isSafeEmbeddedImage(attrs.src)?{src:attrs.src,assetId:null,assetDocumentId:null,assetPending:null}:null);
  const sourceUrl=imageSource(source??undefined);
  const [edit,setEdit]=useState<ImageEdit>(()=>readImageEdit(attrs));
  const [preview,setPreview]=useState<string|null>(null);
  const src=source?.assetPending===true?preview:sourceUrl;
  const [previewError,setPreviewError]=useState('');
  const setField=<K extends keyof ImageEdit>(key:K,value:ImageEdit[K])=>setEdit(old=>({...old,[key]:value}));
  useEffect(()=>{
    if(!source)return;
    let live=true,url='';
    setPreviewError('');setPreview(null);
    void loadImageBytes(source,userId).then(blob=>renderImageBlob(blob,edit)).then(blob=>{
      if(live){url=URL.createObjectURL(blob);setPreview(url);}
    }).catch(error=>{if(live){setPreview(null);setPreviewError(error instanceof Error?error.message:'Không xem trước được ảnh.');}});
    return()=>{live=false;if(url)URL.revokeObjectURL(url);};
  },[source,edit,userId]);
  const [alt, setAlt] = useState<string>(attrs.alt ?? '');
  const [caption,setCaption]=useState(()=>readImageLayout(attrs).caption);
  const [imageMargin,setImageMargin]=useState(()=>readImageLayout(attrs).margin);
  const [margins,setMargins]=useState(()=>imageMargins(attrs));
  const [customMargins,setCustomMargins]=useState(()=>Array.isArray(attrs.imageMargins));
  const [imageLayout,setImageLayout]=useState(()=>readImageLayout(attrs).layout);
  const [fixed,setFixed]=useState<[number,number,number]>(()=>{
    if(attrs.imageLayout==='fixed')return readFixedImageAnchor(attrs);
    const position=editor.view.coordsAtPos(editor.state.selection.from);
    const sheets=Array.from(editor.view.dom.closest('.document-paper')?.querySelectorAll<HTMLElement>('.document-sheet')??[]);
    const index=sheets.findIndex(sheet=>{const rect=sheet.getBoundingClientRect();return position.top>=rect.top&&position.top<rect.bottom;});
    return [Math.max(1,index+1),25,25];
  });
  const [width, setWidth] = useState<number>(attrs.width ?? 100);
  const [alignment, setAlignment] = useState<string>(attrs.alignment ?? 'center');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [compress,setCompress]=useState(false);
  const [progress,setProgress]=useState<number|null>(null);
  const [lastFile,setLastFile]=useState<File|null>(null);
  const [remoteUrl,setRemoteUrl]=useState('');
  const [library,setLibrary]=useState<AssetMetadata[]|null>(null);
  const [nextOffset,setNextOffset]=useState<number|null>(null);
  const [libraryBusy,setLibraryBusy]=useState(false);
  const upload=useRef<AbortController|null>(null);
  const libraryRequest=useRef<AbortController|null>(null);
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;upload.current?.abort();libraryRequest.current?.abort();};},[]);
  async function read(file: File | undefined) {
    if (!file) return;
    upload.current?.abort();
    const controller=new AbortController();
    upload.current=controller;
    setLastFile(file);setError('');setLoading(true);setProgress(null);
    try {
      if(!online&&!allowPending)throw new Error('Ảnh trong bản đề xuất cần kết nối máy chủ.');
      const input=compress?await compressImage(file):file;
      if(controller.signal.aborted)return;
      const next:ImageSource=online?librarySource(documentId,await uploadImageAsset(documentId,input,{signal:controller.signal,onProgress:value=>{if(alive.current&&upload.current===controller)setProgress(value);}})):await stageAsset(userId,documentId,input);
      if(alive.current&&upload.current===controller&&!controller.signal.aborted)setSource(next);
    } catch(error){
      if(alive.current&&upload.current===controller)setError(error instanceof Error?error.message:'Không đọc được ảnh.');
    } finally {
      if(alive.current&&upload.current===controller){setLoading(false);setProgress(null);}
    }
  }
  async function importUrl(){
    upload.current?.abort();const controller=new AbortController();upload.current=controller;
    setLastFile(null);setError('');setLoading(true);setProgress(null);
    try{
      const asset=await importImageUrl(documentId,remoteUrl.trim(),controller.signal);
      if(alive.current&&upload.current===controller&&!controller.signal.aborted)setSource(librarySource(documentId,asset));
    }catch(error){if(alive.current&&upload.current===controller&&!controller.signal.aborted)setError(error instanceof Error?error.message:'Không tải được ảnh từ URL.');}
    finally{if(alive.current&&upload.current===controller){setLoading(false);setProgress(null);}}
  }
  async function loadLibrary(offset=0){
    libraryRequest.current?.abort();
    const controller=new AbortController();libraryRequest.current=controller;
    setLibraryBusy(true);setError('');
    try{
      const result=await listAssets(documentId,offset,controller.signal);
      if(alive.current&&libraryRequest.current===controller){setLibrary(old=>offset?[...(old??[]),...result.assets]:result.assets);setNextOffset(result.nextOffset);}
    }catch(error){if(alive.current&&!controller.signal.aborted)setError(error instanceof Error?error.message:'Không mở được kho ảnh.');}
    finally{if(alive.current&&libraryRequest.current===controller)setLibraryBusy(false);}
  }
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (editor.isDestroyed || !editor.isEditable || !src || !source || loading) return;
    try {
      const next = { ...attrs, ...source, ...writeImageEdit(edit), alt, width, alignment, caption, imageMargin, imageLayout, imageMargins:customMargins?margins:null, imageFixed:imageLayout==='fixed'?fixed:null };
      if(isInlineImageLayout(imageLayout)&&caption){setError('Ảnh cùng dòng không có caption dạng khối. Xóa caption trước khi chuyển chế độ.');return;}
      if(imageLayout==='fixed'&&!paged&&!original){setError('Bật chế độ Trang trước khi cố định vị trí ảnh.');return;}
      readImageLayout(next);
      readImageEdit(next);
      const tr = editor.state.tr;
      if (editing) {
        const selected = editor.state.selection;
        if (!(selected instanceof NodeSelection) || !selected.node.eq(original!)) { setError('Vùng ảnh đã thay đổi, hãy chọn lại ảnh.'); return; }
        const kind=isInlineImageLayout(imageLayout)?'inlineImage':'embeddedImage';
        if(selected.node.type.name===kind)tr.setNodeMarkup(selected.from,undefined,next);else tr.replaceSelectionWith(editor.schema.nodes[kind]!.createChecked(next),false);
      } else {
        if(editor.state.doc!==initial.doc || !editor.state.selection.eq(initial.selection)){setError('Tài liệu hoặc vùng chọn đã thay đổi. Hãy chọn lại vị trí ảnh.');return;}
        tr.replaceSelectionWith(editor.schema.nodes[isInlineImageLayout(imageLayout)?'inlineImage':'embeddedImage']!.createChecked(next), false);
      }
      validateContent(tr.doc.toJSON());
      if (tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
      onClose();
      editor.commands.focus();
    } catch { setError('Không thể chèn ảnh ở vị trí hiện tại hoặc tài liệu vượt giới hạn dung lượng.'); }
  }
  return <Modal title={editing ? 'Chỉnh ảnh' : 'Chèn ảnh'} subtitle={online?'PNG, JPEG, WebP tối đa 8 MB. Ảnh lưu trong kho riêng của tài liệu.':'Ngoại tuyến: PNG, JPEG, WebP tối đa 8 MB. Lưu ảnh trên thiết bị, đồng bộ sau khi kết nối.'} onClose={onClose}>
    <form className="page-setup-form" onSubmit={submit}>
      <label className="page-setup-full">Ảnh từ thiết bị<input type="file" autoFocus={initialSource==="device"} accept="image/png,image/jpeg,image/webp" disabled={loading} onChange={e => void read(e.target.files?.[0])} /></label>
      <label className="page-setup-full page-setup-check"><input type="checkbox" checked={compress} disabled={loading} onChange={e=>setCompress(e.target.checked)}/>Nén ảnh trước khi tải (tối đa 2048 px)</label>
      {loading&&<div className="page-setup-full"><progress aria-label="Tiến trình tải ảnh" max={100} value={progress??undefined}/><span>{progress===null?'Đang đọc ảnh':progress===100?'Đang xử lý ảnh trên máy chủ':progress+'%'}</span> <button type="button" onClick={()=>{upload.current?.abort();setLoading(false);setProgress(null);setError('Đã hủy tải ảnh.');}}>Hủy tải</button></div>}
      {!loading&&lastFile&&error&&<button className="page-setup-full" type="button" onClick={()=>void read(lastFile)}>Thử tải lại</button>}
      {online&&<div className="page-setup-full"><label>URL ảnh HTTPS công khai<input type="url" autoFocus={initialSource==="url"} maxLength={2048} value={remoteUrl} onChange={e=>setRemoteUrl(e.target.value)} disabled={loading} placeholder="https://example.com/image.png"/></label><button type="button" disabled={loading||!remoteUrl.trim()} onClick={()=>void importUrl()}>Tải ảnh từ URL</button><small>Chỉ PNG/JPEG/WebP, tối đa 8 MB, không chuyển hướng.</small></div>}
      {online&&<div className="page-setup-full"><button type="button" autoFocus={initialSource==="library"} disabled={libraryBusy||loading} onClick={()=>void loadLibrary()}>Thư viện ảnh tài liệu</button>
      {library&&<div className="asset-library-list" role="list" aria-label="Ảnh trong kho">{library.length===0?<p>Chưa có ảnh.</p>:library.map(asset=><button type="button" key={asset.id} disabled={loading} onClick={()=>{setSource(librarySource(documentId,asset));setError('');}}><img src={imageSource(librarySource(documentId,asset))!} alt="" width={64} height={48} style={{objectFit:'contain'}}/>{asset.filename} ({asset.width}×{asset.height})</button>)}{nextOffset!==null&&<button type="button" disabled={libraryBusy} onClick={()=>void loadLibrary(nextOffset)}>Xem thêm</button>}</div>}</div>}
      {src && <img className="page-image-preview" src={src} alt={alt || 'Xem trước ảnh'} />}
      {preview&&<div className="page-setup-full"><small>Kết quả chỉnh sửa</small><img className="image-edit-preview" src={preview} alt="Xem trước chỉnh sửa" /></div>}
      {previewError&&<p className="page-setup-full" role="status">{previewError}</p>}
      <label className="page-setup-full">Mô tả ảnh<input value={alt} maxLength={300} onChange={e => setAlt(e.target.value)} /></label>
      <label className="page-setup-full">Chú thích dưới ảnh<input value={caption} maxLength={500} onChange={e=>setCaption(e.target.value)}/></label>
      <label>Kiểu bố trí<select value={imageLayout} onChange={e=>setImageLayout(e.target.value as ReturnType<typeof readImageLayout>['layout'])}><option value="block">Ảnh dạng khối</option><option value="break">Ngắt văn bản</option><option value="inline">Cùng dòng văn bản</option><option value="wrap">Chữ bao quanh (theo đoạn)</option><option value="behind">Phía sau chữ (theo đoạn)</option><option value="front">Phía trước chữ (theo đoạn)</option><option value="fixed" disabled={!paged&&imageLayout!=='fixed'}>Cố định trên trang</option></select></label>
      <label>Khoảng cách với văn bản (px)<input type="number" min={0} max={64} value={imageMargin} onChange={e=>setImageMargin(Number(e.target.value))} required/></label>
      {imageLayout==='fixed'&&<fieldset className="page-setup-full"><legend>Vị trí cố định trên trang</legend><div className="image-edit-grid"><label>Trang vật lý<input type="number" min={1} max={Math.min(500,Math.max(pageCount,fixed[0]))} value={fixed[0]} onChange={e=>setFixed(old=>[Number(e.target.value),old[1],old[2]])} required/></label><label>Từ mép trái (mm)<input type="number" min={0} max={1000} step={0.1} value={fixed[1]} onChange={e=>setFixed(old=>[old[0],Number(e.target.value),old[2]])} required/></label><label>Từ mép trên (mm)<input type="number" min={0} max={1000} step={0.1} value={fixed[2]} onChange={e=>setFixed(old=>[old[0],old[1],Number(e.target.value)])} required/></label></div><small>Giữ tọa độ theo mép giấy, không theo đoạn văn. Nếu trang bị xóa, hiển thị trên trang cuối còn lại; trong chế độ không phân trang ảnh trở về vị trí neo.</small></fieldset>}
      {isInlineImageLayout(imageLayout)&&imageLayout!=='fixed'&&<fieldset className="page-setup-full"><legend>Khoảng cách bốn phía</legend><label><input type="checkbox" checked={customMargins} onChange={e=>{setCustomMargins(e.target.checked);if(e.target.checked)setMargins([imageMargin,imageMargin,imageMargin,imageMargin]);}}/>Tùy chỉnh từng cạnh</label>{customMargins&&<div className="image-edit-grid">{['Trên','Phải','Dưới','Trái'].map((label,i)=><label key={label}>Khoảng cách {label.toLowerCase()} (px)<input type="number" min={0} max={64} value={margins[i]} onChange={e=>setMargins(old=>old.map((n,k)=>k===i?Number(e.target.value):n) as typeof old)} required/></label>)}</div>}</fieldset>}
      <label>Chiều rộng (%)<input type="number" min={10} max={100} value={width} onChange={e => setWidth(Number(e.target.value))} required /></label>
      <label>Vị trí<select aria-label="Vị trí ảnh" value={alignment} onChange={e => setAlignment(e.target.value)}><option value="left">Trái</option><option value="center">Giữa</option><option value="right">Phải</option></select></label>
      <label className="page-setup-full page-setup-check"><input type="checkbox" checked={edit.lockRatio} onChange={e=>setEdit(old=>({...old,lockRatio:e.target.checked,heightPx:e.target.checked?null:old.heightPx??200}))}/>Khóa tỷ lệ ảnh</label>
      {!edit.lockRatio&&<label>Chiều cao (px)<input type="number" min={10} max={2000} value={edit.heightPx??200} onChange={e=>setField('heightPx',Number(e.target.value))}/></label>}
      <fieldset className="page-setup-full"><legend>Cắt ảnh (% cạnh gốc)</legend><div className="image-edit-grid">
      {([['cropLeft','Cắt trái'],['cropTop','Cắt trên'],['cropRight','Cắt phải'],['cropBottom','Cắt dưới']] as const).map(([key,label])=><label key={key}>{label}<input type="number" min={0} max={90} value={edit[key]} onChange={e=>setField(key,Number(e.target.value))}/></label>)}
      </div></fieldset>
      <label>Góc xoay<select value={edit.rotation} onChange={e=>setField('rotation',Number(e.target.value))}>{[0,90,180,270].map(n=><option key={n} value={n}>{n}°</option>)}</select></label>
      <div><label><input type="checkbox" checked={edit.flipX} onChange={e=>setField('flipX',e.target.checked)}/>Lật ngang</label><label><input type="checkbox" checked={edit.flipY} onChange={e=>setField('flipY',e.target.checked)}/>Lật dọc</label></div>
      {([['opacity','Độ đục (%)',100],['brightness','Độ sáng (%)',200],['contrast','Độ tương phản (%)',200],['borderWidth','Độ rộng viền (px)',32]] as const).map(([key,label,max])=><label key={key}>{label}<input type="number" min={0} max={max} value={edit[key]} onChange={e=>setField(key,Number(e.target.value))}/></label>)}
      <label>Màu viền<input type="color" value={edit.borderColor} onChange={e=>setField('borderColor',e.target.value)}/></label>
      <button type="button" className="page-setup-full" onClick={()=>{setEdit({...IMAGE_EDIT_DEFAULTS});setWidth(100);}}>Khôi phục ảnh gốc</button>
      {error && <p role="alert" className="page-setup-full">{error}</p>}
      <div className="page-setup-actions"><button type="submit" className="button primary" disabled={!src || loading || !editor.isEditable}>{loading ? 'Đang tải ảnh' : 'Áp dụng'}</button></div>
    </form>
  </Modal>;
}
