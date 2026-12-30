"use client";

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { runEditorCommand, canRunEditorCommand, sectionAtSelection } from '@/lib/editor-commands';
import {currentColumns,canSetColumns,setColumns,canInsertColumnBreak,insertColumnBreak,type ColumnSettings} from '@/lib/editor-columns';
import type { Editor } from '@tiptap/react';
import {prepareContentFonts} from '@/lib/web-font-catalog';

import { Check, ListTree, MessageSquarePlus, ChevronRight, Image as ImageIcon, Download, Upload, Folder, Share2, Printer, Clipboard, ZoomIn, PenLine, Maximize, Pilcrow, Layers, Link2, Smile, FileText, Bookmark, PanelTop, Type, AlignLeft, List, Columns2, BookOpen, Languages, ListChecks, Table, ChartColumn, Sigma, Minus, Ruler, FilePlus, FolderOpen, Copy, Undo2, Redo2, Scissors, Search, Sparkles, SpellCheck, History } from 'lucide-react';
import { useFocusLayer } from '@/lib/use-focus-layer';
import { useMediaQuery } from '@/lib/use-media-query';
import {Modal} from './ui';
import {SupportReport} from './support-report';

import type { DocumentFileAction } from './document-file-dialog';
import type { ReferenceAction } from './document-references';
import { listBookmarks, EDITOR_FONTS } from '@converge/shared';

const zoomLevels = [50, 75, 90, 100, 125, 150, 200];

export type ReviewTab = 'comments' | 'suggestions' | 'history';
export async function printEditorDocument(editor:Editor|null,allowPrint:boolean,onCommandError:(message:string)=>void){
    if(!allowPrint||!editor||editor.isDestroyed)return;
    const snapshot=editor.state.doc;
    try{
      const missing=await prepareContentFonts(editor.getJSON());
      if(editor.isDestroyed||editor.state.doc!==snapshot){onCommandError('Tài liệu đã thay đổi khi chuẩn bị in. Vui lòng thử lại.');return;}
      if(missing.length){onCommandError('Chưa tải được phông '+missing.join(', ')+'. Kết nối mạng và thử lại để tránh in sai phông.');return;}
      window.print();
    }catch{onCommandError('Không thể chuẩn bị phông chữ để in.');}
}
export function DocumentMenus({ editor, allowDownload=true, allowPrint=true, allowCopy=true, canEdit, canSuggest=canEdit, canEditLayout, outline, ruler, paged, zoom, mode, onOutline, onRuler, onPaged, onZoom, onMode, onReview, onExport, onExportReview, onFind, onLink, onReferences, onWords, onSymbols, onPageSetup, onSectionSetup, onScopedGeometry, onParagraphSetup, onImage, onImageSource, imageOnline=true, onImportWord, onImportWordReview, onImportText, onHeaderFooter, onWatermark, onCitations, onSmartContent, onTasks, onToc, onEquation, onDrawing, onChart, onFormatPainter, onFormatPainterRepeated, onRegionSuggestion, spellcheck, onSpellcheck, onLanguage, onWritingPreferences, onVoiceTyping, onMarkdownInsert, onDictionary, onTranslation, onCommandError, onFileAction, onShare, onRename, viewTools, onTabs, onStyle, onAI, onOffline, onPublish, onCompare, onAttachments, onExtensions, onEmail, auxiliaryTools, children }: {
  editor: Editor | null; allowDownload?:boolean; allowPrint?:boolean; allowCopy?:boolean; canEdit: boolean; canSuggest?:boolean; canEditLayout: boolean; outline: boolean; ruler: boolean; paged: boolean; zoom: number; mode: 'editing' | 'suggesting' | 'viewing';
  onOutline: () => void; onRuler: () => void; onPaged: () => void; onZoom: (zoom: number) => void; onMode: (mode: 'editing' | 'suggesting' | 'viewing') => void;
  onReview: (tab: ReviewTab) => void; onExportReview?: (kind:'comments'|'revision')=>void; onExport: (format: 'txt' | 'html' | 'docx' | 'htmlzip' | 'md' | 'rtf' | 'epub' | 'odt') => void; onFind: () => void; onLink: () => void; onWords: () => void; onSymbols: () => void; onPageSetup: () => void; onParagraphSetup: () => void; onImage: () => void; onImageSource?:(source:'device'|'url'|'library')=>void; imageOnline?:boolean; onImportWord: () => void; onImportWordReview?:()=>void; onImportText: () => void; onHeaderFooter: () => void; onWatermark?:()=>void; onCitations?:()=>void; onSmartContent?:(kind:'date'|'dropdown'|'chips'|'blocks')=>void; onToc: () => void; onEquation: () => void; onDrawing: () => void; onChart: () => void; onFormatPainter: () => void; onFormatPainterRepeated: () => void; onRegionSuggestion: () => void; spellcheck: boolean; onSpellcheck: () => void; onLanguage?:()=>void; onWritingPreferences?:()=>void;onVoiceTyping?:()=>void;onMarkdownInsert?:()=>void;onDictionary?:()=>void;onTranslation?:()=>void;
  onCommandError: (error: string) => void;
  onReferences: (action: ReferenceAction) => void;
  onSectionSetup: () => void;
  onScopedGeometry: () => void;
  onFileAction: (action: DocumentFileAction) => void;
  onShare?: () => void;
  onRename?: () => void;
  viewTools?:{borders:boolean;paragraphMarks:boolean;nonprinting:boolean;fullscreen:boolean;toolbarHidden:boolean;focus:boolean;toggle:(kind:'borders'|'paragraphMarks'|'nonprinting'|'fullscreen'|'toolbarHidden'|'focus')=>void};
  onTabs?:()=>void;
  onStyle?:(kind:'title'|'subtitle'|'capture'|'update'|'reset')=>void;
  onAI?:()=>void;
  onTasks?:()=>void;
  onOffline?:()=>void;
  onCompare?:()=>void;
  onAttachments?:()=>void;
  onExtensions?:()=>void;
  onEmail?:()=>void;
  onPublish?:()=>void;
  auxiliaryTools?:{open:boolean;toggle:()=>void};
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [submenu,setSubmenu]=useState<string|null>(null);
  const submenuRef=useRef<HTMLDivElement>(null);
  const [searchOpen,setSearchOpen]=useState(false),[query,setQuery]=useState('');
  const [rangeHelp,setRangeHelp]=useState(false);
  const [help,setHelp]=useState<'shortcuts'|'guide'|'about'|'center'|'access'|'feedback'|null>(null);
  const [helpQuery,setHelpQuery]=useState('');
  const [columnOpen,setColumnOpen]=useState(false),[columns,setColumnSettings]=useState<ColumnSettings>({count:2,gap:12,separator:false});
  const columnSnapshot=useRef<{doc:import('@tiptap/pm/model').Node;from:number;to:number}|null>(null);
  const [formatOpen,setFormatOpen]=useState(false),[formatFont,setFormatFont]=useState(''),[formatSize,setFormatSize]=useState(''),[formatColor,setFormatColor]=useState('#000000'),[formatSetColor,setFormatSetColor]=useState(false);
  const formatSnapshot=useRef<{doc:import('@tiptap/pm/model').Node;from:number;to:number}|null>(null);

  const host = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    const trigger = host.current?.querySelector<HTMLButtonElement>(`[data-menu="${open}"]`);
    if (!open || !menu || !trigger) return;
    menu.showPopover();
    const position = () => {
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0) + 8, top = (viewport?.offsetTop ?? 0) + 8;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      const bounds = trigger.getBoundingClientRect();
      menu.style.maxWidth = `${Math.max(0, width - 16)}px`;
      menu.style.left = `${Math.max(left, Math.min(bounds.left, left + width - 16 - menu.offsetWidth))}px`;
      const bottom=top+height-16, below=bottom-bounds.bottom-4, above=bounds.top-top-4;
      const upward=below<Math.min(240,menu.scrollHeight)&&above>below;
      const available=Math.max(44,upward?above:below);
      menu.style.maxHeight=`${available}px`;
      menu.style.top=`${upward?Math.max(top,bounds.top-4-menu.offsetHeight):Math.max(top,bounds.bottom+4)}px`;
    };
    position();
    menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true});
    window.addEventListener('resize', position);
    window.visualViewport?.addEventListener('resize', position);
    window.visualViewport?.addEventListener('scroll', position);
    return () => { if (menu.matches(':popover-open')) menu.hidePopover(); window.removeEventListener('resize', position); window.visualViewport?.removeEventListener('resize', position); window.visualViewport?.removeEventListener('scroll', position); };
  }, [open]);
  useLayoutEffect(()=>{
    const child=submenuRef.current;
    const trigger=Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-submenu]')??[]).find(b=>b.dataset.submenu===submenu);
    if(!open||!submenu||!child||!trigger)return;
    child.showPopover();
    const position=()=>{
      const r=trigger.getBoundingClientRect(),parent=menuRef.current!.getBoundingClientRect(),v=window.visualViewport;
      const left=(v?.offsetLeft??0)+8,top=(v?.offsetTop??0)+8,right=left+(v?.width??window.innerWidth)-16,bottom=top+(v?.height??window.innerHeight)-16;
      child.style.maxWidth=Math.max(0,right-left)+'px';child.style.maxHeight=Math.max(44,bottom-top)+'px';
      const w=child.offsetWidth,h=child.offsetHeight;
      const x=parent.right+w+2<=right?parent.right-2:parent.left-w+2>=left?parent.left-w+2:Math.max(left,Math.min(r.left,right-w));
      child.style.left=x+'px';child.style.top=Math.max(top,Math.min(r.top,bottom-h))+'px';
    };
    position();window.addEventListener('resize',position);window.visualViewport?.addEventListener('resize',position);
    return()=>{if(child.matches(':popover-open'))child.hidePopover();window.removeEventListener('resize',position);window.visualViewport?.removeEventListener('resize',position);};
  },[open,submenu]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!host.current?.contains(event.target as Node)) {setSubmenu(null);setOpen(null);} };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const writable = mode==='suggesting'?canSuggest:canEdit && mode==='editing';
  const run = (action: () => void) => { if(open)host.current?.querySelector<HTMLButtonElement>(`[data-menu="${open}"]`)?.focus({preventScroll:true});setSubmenu(null);setOpen(null); action(); };
  const printDocument=()=>printEditorDocument(editor,allowPrint,onCommandError);
  const groups: Record<string, { label: string; action: () => void; disabled?: boolean; checked?: boolean; shortcut?: string }[]> = {
    'Tệp': [
      { label: 'Tạo tài liệu mới', action: () => onFileAction('new') },
      { label: 'Mở tài liệu', action: () => onFileAction('open'), shortcut: 'Ctrl+O' },
      { label: 'Tạo bản sao', action: () => onFileAction('copy'), disabled:!allowCopy },
      { label: 'Chia sẻ', action: () => onShare?.(), disabled: !onShare },
      { label: 'Đổi tên', action: () => onRename?.(), disabled: !onRename },
      { label: 'Chuyển vào thùng rác', action: () => onFileAction('trash') },
      { label: 'Di chuyển tài liệu', action:()=>onFileAction('move') },
      { label: 'Đánh dấu yêu thích', action:()=>onFileAction('favorite') },
      { label: 'Thông tin tài liệu', action:()=>onFileAction('info') },
      { label: 'Cài đặt ngôn ngữ', action:()=>onLanguage?.(),disabled:!onLanguage },
      { label: 'Làm việc ngoại tuyến', action:()=>onOffline?.(),disabled:!onOffline },
      { label: 'Xuất bản qua liên kết công khai', action:()=>onPublish?.(),disabled:!onPublish },
      {label:'Gửi tài liệu qua email',action:()=>onEmail?.(),disabled:!onEmail},
      { label: 'Lịch sử phiên bản', action: () => onReview('history') },
      { label: 'Tải xuống văn bản (.txt)', action: () => onExport('txt'), disabled:!allowDownload },
      { label: 'Tải xuống HTML', action: () => onExport('html'), disabled:!allowDownload },
      { label: 'Tải xuống Word (.docx)', action: () => onExport('docx'), disabled:!allowDownload },
      { label: 'Word kèm bình luận', action:()=>onExportReview?.('comments'), disabled:!allowDownload||!onExportReview||mode==='suggesting' },
      { label: 'Word Track Changes (bản nháp)', action:()=>onExportReview?.('revision'), disabled:!allowDownload||!onExportReview||mode!=='suggesting' },
      { label: 'Tải xuống ZIP HTML', action: () => onExport('htmlzip'), disabled:!allowDownload },
      { label: 'Tải xuống Markdown (.md)', action: () => onExport('md'), disabled:!allowDownload },
      { label: 'Tải xuống RTF (.rtf)', action: () => onExport('rtf'), disabled:!allowDownload },
      { label: 'Tải xuống EPUB (.epub)', action: () => onExport('epub'), disabled:!allowDownload },
      { label: 'Tải xuống ODT (.odt)', action: () => onExport('odt'), disabled:!allowDownload },
      { label: 'Nhập Word (.docx)', action: onImportWord, disabled: !writable },
      { label: 'Nhập rà soát Word thành tài liệu mới', action:()=>onImportWordReview?.(), disabled:!writable||!onImportWordReview||mode==='suggesting' },
      { label: 'Nhập TXT / HTML / Markdown / ODT / RTF', action: onImportText, disabled: !writable },
      { label: 'Thiết lập trang', action: onPageSetup, disabled: !canEditLayout },
      { label: 'Lưu PDF / In', action: () => void printDocument(), disabled:!allowPrint },
      { label: 'Chọn phạm vi trang PDF / In', action:()=>setRangeHelp(true), disabled:!allowPrint },
      { label: 'In tài liệu', action: () => void printDocument(), disabled:!allowPrint, shortcut: 'Ctrl+P' },
    ],
    'Chỉnh sửa': [
      { label: 'Hoàn tác', action: () => { runEditorCommand(editor, 'undo'); }, disabled: !writable || !editor?.can().undo(), shortcut: 'Ctrl+Z' },
      { label: 'Làm lại', action: () => { runEditorCommand(editor, 'redo'); }, disabled: !writable || !editor?.can().redo(), shortcut: 'Ctrl+Y' },
      { label: 'Cắt', action: () => { runEditorCommand(editor, 'cut', onCommandError); }, disabled: !allowCopy || !writable || !canRunEditorCommand(editor, 'cut'), shortcut: 'Ctrl+X' },
      { label: 'Sao chép', action: () => { runEditorCommand(editor, 'copy', onCommandError); }, disabled: !allowCopy || !canRunEditorCommand(editor, 'copy'), shortcut: 'Ctrl+C' },
      { label: 'Dán', action: () => { runEditorCommand(editor, 'paste', onCommandError); }, disabled: !writable, shortcut: 'Ctrl+V' },
      { label: 'Dán dưới dạng văn bản thuần', action: () => { runEditorCommand(editor, 'pastePlain', onCommandError); }, disabled: !writable, shortcut: 'Ctrl+Shift+V' },
      { label: 'Sao chép dưới dạng Markdown', action: () => { runEditorCommand(editor,'copyMarkdown',onCommandError); }, disabled:!allowCopy||!canRunEditorCommand(editor,'copyMarkdown') },
      { label: 'Dán từ Markdown', action: () => { runEditorCommand(editor,'pasteMarkdown',onCommandError); }, disabled: !writable||mode!=='editing'||!canEdit },
      { label: 'Dán dữ liệu TSV thành bảng', action: () => { runEditorCommand(editor, 'pasteTable', onCommandError); }, disabled: !writable },
      { label: 'Chọn tất cả', action: () => { runEditorCommand(editor, 'selectAll'); }, shortcut: 'Ctrl+A' },
      { label: 'Xóa vùng chọn', action: () => { runEditorCommand(editor, 'deleteSelection'); }, disabled: !writable || !canRunEditorCommand(editor, 'deleteSelection') },
      { label: 'Sao chép định dạng', action:onFormatPainter,disabled:!writable||!editor||editor.state.selection.empty },
      { label: 'Tìm trong tài liệu', action: onFind, shortcut: 'Ctrl+F', disabled: !editor },
      { label: 'Tìm và thay thế', action: onFind, shortcut: 'Ctrl+H', disabled: !editor },
    ],
    'Xem': [
      { label: 'Hiện mục lục tài liệu', action: onOutline, checked: outline },
      { label: 'Hiện thước', action: onRuler, checked: ruler },
      ...(auxiliaryTools?[{label:'Công cụ phụ trên màn hình thấp',checked:auxiliaryTools.open,action:auxiliaryTools.toggle}]:[]),
      ...(viewTools?([{label:'Hiện đường viền trang',kind:'borders'},{label:'Hiện ngắt đoạn',kind:'paragraphMarks'},{label:'Hiện ký tự không in',kind:'nonprinting'},{label:'Toàn màn hình',kind:'fullscreen'},{label:'Ẩn thanh công cụ',kind:'toolbarHidden'},{label:'Chế độ tập trung',kind:'focus'}] as const).map(({label,kind})=>({label,checked:viewTools[kind],action:()=>viewTools.toggle(kind)})):[]),
      {label:'Tab tài liệu',action:()=>onTabs?.(),disabled:!onTabs},
      { label: 'Hiển thị phân trang', action: onPaged, checked: paged },
      { label: 'Không phân trang (Pageless)', action: () => { if(paged)onPaged(); }, checked: !paged },
      ...zoomLevels.map(level=>({label:'Thu phóng '+level+'%',action:()=>onZoom(level),checked:zoom===level})),
      { label: 'Chế độ chỉnh sửa', action: () => onMode('editing'), checked: mode==='editing', disabled:!canEdit },
      { label: 'Chế độ đề xuất', action: () => onMode('suggesting'), checked: mode==='suggesting', disabled:!canSuggest },
      { label: 'Chế độ chỉ đọc', action: () => onMode('viewing'), checked: mode === 'viewing' },
    ],
    'Chèn': [
      { label: 'Bình luận vào vùng chọn', action: () => onReview('comments') },
      { label: 'Liên kết', action: onLink, disabled: !writable, shortcut: 'Ctrl+K' },
      { label: 'Bảng 3 × 3', action: () => { runEditorCommand(editor, 'table'); }, disabled: !writable },
      { label: 'Ảnh từ thiết bị / Chỉnh ảnh', action: onImage, disabled: !writable },
      { label: 'Đầu trang và chân trang', action: onHeaderFooter, disabled: !canEditLayout },
      { label: 'Đầu trang', action: onHeaderFooter, disabled: !canEditLayout },
      { label: 'Chân trang', action: onHeaderFooter, disabled: !canEditLayout },
      { label: 'Số trang', action: onHeaderFooter, disabled: !canEditLayout },
      { label: 'Hình mờ (PDF)', action:()=>onWatermark?.(), disabled:!canEditLayout||!onWatermark },
      { label: 'Chèn mục lục từ tiêu đề', action: onToc, disabled: !writable },
      { label: 'Phương trình LaTeX', action: onEquation, disabled: !writable },
      { label: 'Bản vẽ / Chỉnh bản vẽ', action: onDrawing, disabled: !writable },
      { label: 'Biểu đồ / Chỉnh biểu đồ', action: onChart, disabled: !writable },
      {label:'Ngắt cột',action:()=>{try{if(editor)insertColumnBreak(editor);}catch(e){onCommandError(e instanceof Error?e.message:'Không thể ngắt cột.');}},disabled:!writable||mode!=='editing'||!canInsertColumnBreak(editor)},
      { label: 'Ngắt trang', action: () => { runEditorCommand(editor, 'pageBreak'); }, disabled: !writable, shortcut: 'Ctrl+Enter' },
      { label: 'Chú thích chân trang', action: () => { runEditorCommand(editor, 'footnote'); }, disabled: !writable || !canRunEditorCommand(editor, 'footnote'), shortcut: 'Ctrl+Alt+F' },
      { label: 'Xóa chú thích chân trang', action: () => { runEditorCommand(editor, 'deleteFootnote'); }, disabled: !writable || !canRunEditorCommand(editor, 'deleteFootnote') },
      { label: 'Dấu trang', action: () => onReferences('bookmark'), disabled: !writable || !editor?.state.selection.$from.parent.isTextblock },
      { label: 'Quản lý dấu trang', action: () => onReferences('bookmarkManager'), disabled: !editor },
      { label: 'Liên kết đến dấu trang', action: () => onReferences('bookmarkLink'), disabled: !writable || !editor || !listBookmarks(editor.state.doc).length },
      { label: 'Liên kết đến tiêu đề', action: () => onReferences('headingLink'), disabled: !writable || !editor },
      { label: 'Ngắt phần liên tục', action: () => { runEditorCommand(editor, 'continuousSection'); }, disabled: !writable || !canRunEditorCommand(editor, 'continuousSection') },
      { label: 'Ngắt phần sang trang mới', action: () => { runEditorCommand(editor, 'nextPageSection'); }, disabled: !writable || !canRunEditorCommand(editor, 'nextPageSection') },
      { label: 'Ký tự đặc biệt', action: onSymbols, disabled: !writable },
      { label: 'Emoji', action: onSymbols, disabled: !writable },
      { label: 'Smart Chips', action:()=>onSmartContent?.('chips'),disabled:!writable||!onSmartContent },
      { label: 'Danh sách thả xuống', action:()=>onSmartContent?.('dropdown'),disabled:!writable||!onSmartContent },
      { label: 'Ngày tháng', action:()=>onSmartContent?.('date'),disabled:!writable||!onSmartContent },
      { label: 'Mẫu nội dung (Building Blocks)', action:()=>onSmartContent?.('blocks'),disabled:!writable||!onSmartContent },
      { label: 'Đường phân cách', action: () => { runEditorCommand(editor, 'rule'); }, disabled: !writable },
      { label: 'Danh sách kiểm tra', action: () => { runEditorCommand(editor, 'checklist'); }, disabled: !writable },
      {label:'Tệp đính kèm',action:()=>onAttachments?.(),disabled:!onAttachments},
      { label: 'Khối mã', action:()=>{runEditorCommand(editor,'codeBlock');},disabled:!writable||!canRunEditorCommand(editor,'codeBlock') },
    ],
    'Định dạng': [
      {label:'Bố cục nhiều cột…',action:()=>{if(!editor)return;columnSnapshot.current={doc:editor.state.doc,from:editor.state.selection.from,to:editor.state.selection.to};setColumnSettings(currentColumns(editor));setColumnOpen(true);},disabled:!writable||mode!=='editing'||!canSetColumns(editor)},
      { label: 'Thuộc tính bảng', action: () => { runEditorCommand(editor,'tableProperties'); }, disabled: !writable || !canRunEditorCommand(editor,'tableProperties') },
      { label: 'Thuộc tính ảnh', action: onImage, disabled: !writable || !(editor?.isActive('embeddedImage') || editor?.isActive('inlineImage')) },
      { label: 'Định dạng văn bản…',action:()=>{if(!editor)return;formatSnapshot.current={doc:editor.state.doc,from:editor.state.selection.from,to:editor.state.selection.to};setFormatFont('');setFormatSize('');setFormatSetColor(false);setFormatOpen(true);},disabled:!writable||!editor },
      { label: 'Văn bản thường', action:()=>{runEditorCommand(editor,'normalText');},disabled:!writable,shortcut:'Ctrl+Alt+0' },
      { label: 'Tiêu đề chính (Title)',action:()=>onStyle?.('title'),disabled:!writable||!onStyle },
      { label: 'Tiêu đề phụ (Subtitle)',action:()=>onStyle?.('subtitle'),disabled:!writable||!onStyle },
      { label: 'Lưu mẫu kiểu đoạn văn',action:()=>onStyle?.('capture'),disabled:!canEditLayout||!onStyle },
      { label: 'Cập nhật mọi đoạn cùng kiểu',action:()=>onStyle?.('update'),disabled:!canEditLayout||!onStyle },
      { label: 'Khôi phục kiểu đoạn văn',action:()=>onStyle?.('reset'),disabled:!canEditLayout||!onStyle },
      ...([1,2,3,4,5,6] as const).map(level=>({label:'Tiêu đề '+level,action:()=>{runEditorCommand(editor,`heading${level}`);},disabled:!writable,shortcut:'Ctrl+Alt+'+level})),
      { label: 'Chữ đậm', action: () => { runEditorCommand(editor, 'bold'); }, disabled: !writable },
      { label: 'Chữ nghiêng', action: () => { runEditorCommand(editor, 'italic'); }, disabled: !writable },
      { label: 'Gạch chân', action: () => { runEditorCommand(editor, 'underline'); }, disabled: !writable },
      { label: 'Gạch ngang', action: () => { runEditorCommand(editor, 'strike'); }, disabled: !writable },
      { label: 'Chỉ số trên', action: () => { runEditorCommand(editor, 'superscript'); }, disabled: !writable },
      { label: 'Chỉ số dưới', action: () => { runEditorCommand(editor, 'subscript'); }, disabled: !writable },
      { label: 'CHỮ HOA', action: () => { runEditorCommand(editor, 'uppercase'); }, disabled: !writable || !canRunEditorCommand(editor, 'uppercase') },
      { label: 'chữ thường', action: () => { runEditorCommand(editor, 'lowercase'); }, disabled: !writable || !canRunEditorCommand(editor, 'lowercase') },
      { label: 'Viết Hoa Đầu Từ', action: () => { runEditorCommand(editor, 'titlecase'); }, disabled: !writable || !canRunEditorCommand(editor, 'titlecase') },
      { label: 'Căn trái', action: () => { runEditorCommand(editor, 'alignLeft'); }, disabled: !writable },
      { label: 'Căn giữa', action: () => { runEditorCommand(editor, 'alignCenter'); }, disabled: !writable },
      { label: 'Căn phải', action: () => { runEditorCommand(editor, 'alignRight'); }, disabled: !writable },
      { label: 'Căn đều', action: () => { runEditorCommand(editor, 'justify'); }, disabled: !writable },
      { label: 'Sao chép định dạng', action: onFormatPainter, disabled: !writable },
      { label: 'Sao chép định dạng nhiều lần', action: onFormatPainterRepeated, disabled: !writable },
      { label: 'Giãn dòng và đoạn văn', action: onParagraphSetup, disabled: !writable },
      { label: 'Thụt lề đoạn văn', action: onParagraphSetup, disabled: !writable },
      { label: 'Viền và màu nền đoạn', action: onParagraphSetup, disabled: !writable },
      { label: 'Danh sách dấu đầu dòng', action:()=>{runEditorCommand(editor,'bullets');}, disabled:!writable },
      { label: 'Danh sách đánh số', action:()=>{runEditorCommand(editor,'numbers');}, disabled:!writable },
      { label: 'Tăng cấp danh sách', action:()=>{runEditorCommand(editor,'indentList');}, disabled:!writable||!canRunEditorCommand(editor,'indentList') },
      { label: 'Giảm cấp danh sách', action:()=>{runEditorCommand(editor,'outdentList');}, disabled:!writable||!canRunEditorCommand(editor,'outdentList') },
      { label: 'Thiết lập phần', action: onSectionSetup, disabled: !writable || !editor || !sectionAtSelection(editor) },
      { label: 'Bố cục nhiều phần', action: onScopedGeometry, disabled: !canEditLayout || !editor },
      { label: 'Xóa định dạng', action: () => { runEditorCommand(editor, 'clear'); }, disabled: !writable },
    ],
    'Công cụ': [
      { label: 'Chính tả và ngữ pháp', action:()=>onLanguage?.(), disabled:!onLanguage },
      { label: 'Trích dẫn', action:()=>onCitations?.(), disabled:!onCitations||!writable||mode!=='editing' },
      { label:'Công việc của tôi',action:()=>onTasks?.(),disabled:!onTasks },
      { label: 'Quản lý tài liệu tham khảo', action:()=>onCitations?.(), disabled:!onCitations||!writable||mode!=='editing' },
      { label: 'Tùy chọn soạn thảo', action:()=>onWritingPreferences?.(),disabled:!onWritingPreferences },
      { label: 'Nhập bằng giọng nói', action:()=>onVoiceTyping?.(),disabled:!writable||!onVoiceTyping },
      { label: 'Chèn Markdown', action:()=>onMarkdownInsert?.(),disabled:!writable||!onMarkdownInsert },
      { label: 'Tra từ điển', action:()=>onDictionary?.(),disabled:!onDictionary },
      {label:'So sánh tài liệu',action:()=>onCompare?.(),disabled:!onCompare||!allowCopy},
      { label: 'Dịch tài liệu', action:()=>onTranslation?.(),disabled:!allowCopy||!onTranslation },
      { label: 'Tìm kiếm lệnh',action:()=>{setQuery('');setSearchOpen(true);} },
      { label: 'Kiểm tra chính tả của trình duyệt', action: onSpellcheck, checked: spellcheck },
      { label: 'Số từ và ký tự', action: onWords, shortcut: 'Ctrl+Shift+C' },
      { label: 'Xem các đề xuất', action: () => onReview('suggestions') },
      { label: 'Đề xuất vùng đã chọn', action: onRegionSuggestion, disabled: !writable || mode !== 'editing' || !editor || editor.state.selection.empty },
      { label: 'Đề xuất chỉnh sửa', action: () => onMode('suggesting'), disabled: !canSuggest },
      { label: 'Theo dõi thay đổi (bản nháp đề xuất)',action:()=>onMode('suggesting'),disabled:!canSuggest },
      { label: 'Trợ lý AI hỗ trợ viết',action:()=>onAI?.(),disabled:!onAI },
      {label:'Khả năng tiếp cận',action:()=>setHelp('access')},
    ],
    'Tiện ích': [{label:'Quản lý tiện ích',action:()=>onExtensions?.(),disabled:!onExtensions}],
    'Trợ giúp': [
      {label:'Tìm kiếm lệnh',action:()=>{setQuery('');setSearchOpen(true);}},
      {label:'Danh sách phím tắt',action:()=>setHelp('shortcuts')},
      {label:'Hướng dẫn sử dụng',action:()=>setHelp('guide')},
      {label:'Trung tâm trợ giúp',action:()=>{setHelpQuery('');setHelp('center');}},
      {label:'Báo cáo lỗi',action:()=>setHelp('feedback')},
      {label:'Thông tin phiên bản',action:()=>setHelp('about')},
    ],
  };
  type Command=(typeof groups)[string][number];
  type MenuRow={label:string;icon?:typeof ImageIcon;item?:Command;children?:Command[];separator?:boolean};
  // All existing actions remain in the command registry. A compact menu only changes navigation.
  const buckets:Record<string,{label:string;labels:string[];icon:typeof ImageIcon}[]>={
    'Tệp':[
      {label:'Tải xuống',labels:groups['Tệp'].filter(i=>i.label.startsWith('Tải xuống')||i.label.startsWith('Word ')).map(i=>i.label),icon:Download},
      {label:'Nhập tài liệu',labels:groups['Tệp'].filter(i=>i.label.startsWith('Nhập')).map(i=>i.label),icon:Upload},
      {label:'Quản lý tài liệu',labels:['Đổi tên','Chuyển vào thùng rác','Di chuyển tài liệu','Đánh dấu yêu thích','Thông tin tài liệu'],icon:Folder},
      {label:'Chia sẻ và xuất bản',labels:['Chia sẻ','Xuất bản qua liên kết công khai','Gửi tài liệu qua email'],icon:Share2},
      {label:'In và PDF',labels:['Lưu PDF / In','Chọn phạm vi trang PDF / In'],icon:Printer},
    ],
    'Chỉnh sửa':[{label:'Dán và sao chép nâng cao',labels:['Dán dưới dạng văn bản thuần','Sao chép dưới dạng Markdown','Dán từ Markdown','Dán dữ liệu TSV thành bảng'],icon:Clipboard}],
    'Xem':[
      {label:'Thu phóng',labels:zoomLevels.map(level=>'Thu phóng '+level+'%'),icon:ZoomIn},
      {label:'Chế độ soạn thảo',labels:['Chế độ chỉnh sửa','Chế độ đề xuất','Chế độ chỉ đọc'],icon:PenLine},
      {label:'Không gian làm việc',labels:['Toàn màn hình','Ẩn thanh công cụ','Chế độ tập trung','Công cụ phụ trên màn hình thấp'],icon:Maximize},
      {label:'Dấu định dạng',labels:['Hiện ngắt đoạn','Hiện ký tự không in'],icon:Pilcrow},
    ],
    'Chèn':[
      {label:'Hình ảnh',labels:['Ảnh từ thiết bị / Chỉnh ảnh'],icon:ImageIcon},
      {label:'Thành phần',labels:['Mẫu nội dung (Building Blocks)','Danh sách kiểm tra','Khối mã','Tệp đính kèm'],icon:Layers},
      {label:'Khối thông minh',labels:['Smart Chips','Danh sách thả xuống','Ngày tháng'],icon:Link2},
      {label:'Biểu tượng',labels:['Ký tự đặc biệt','Emoji'],icon:Smile},
      {label:'Ngắt',labels:['Ngắt trang','Ngắt cột','Ngắt phần liên tục','Ngắt phần sang trang mới'],icon:FileText},
      {label:'Dấu trang và liên kết nội bộ',labels:['Dấu trang','Quản lý dấu trang','Liên kết đến dấu trang','Liên kết đến tiêu đề'],icon:Bookmark},
      {label:'Phần tử trang',labels:['Đầu trang và chân trang','Đầu trang','Chân trang','Số trang','Hình mờ (PDF)','Chèn mục lục từ tiêu đề','Chú thích chân trang','Xóa chú thích chân trang'],icon:PanelTop},
    ],
    'Định dạng':[
      {label:'Kiểu đoạn văn',labels:groups['Định dạng'].filter(i=>i.label==='Văn bản thường'||i.label.startsWith('Tiêu đề')||i.label.includes('kiểu đoạn văn')||i.label==='Cập nhật mọi đoạn cùng kiểu').map(i=>i.label),icon:Type},
      {label:'Văn bản',labels:['Định dạng văn bản…','Chữ đậm','Chữ nghiêng','Gạch chân','Gạch ngang','Chỉ số trên','Chỉ số dưới','CHỮ HOA','chữ thường','Viết Hoa Đầu Từ'],icon:Type},
      {label:'Căn chỉnh và thụt lề',labels:['Căn trái','Căn giữa','Căn phải','Căn đều','Thụt lề đoạn văn','Giãn dòng và đoạn văn','Viền và màu nền đoạn'],icon:AlignLeft},
      {label:'Danh sách',labels:['Danh sách dấu đầu dòng','Danh sách đánh số','Tăng cấp danh sách','Giảm cấp danh sách'],icon:List},
      {label:'Bố cục',labels:['Bố cục nhiều cột…','Thiết lập phần','Bố cục nhiều phần'],icon:Columns2},
    ],
    'Công cụ':[
      {label:'Trích dẫn và tài liệu tham khảo',labels:['Trích dẫn','Quản lý tài liệu tham khảo'],icon:BookOpen},
      {label:'Ngôn ngữ và hỗ trợ viết',labels:['Tùy chọn soạn thảo','Nhập bằng giọng nói','Chèn Markdown','Tra từ điển','Dịch tài liệu','Kiểm tra chính tả của trình duyệt'],icon:Languages},
      {label:'Rà soát và đề xuất',labels:['Xem các đề xuất','Đề xuất vùng đã chọn','Đề xuất chỉnh sửa','Theo dõi thay đổi (bản nháp đề xuất)'],icon:ListChecks},
    ]
  };
  const icons:Record<string,typeof ImageIcon>={'Bảng 3 × 3':Table,'Liên kết':Link2,'Bản vẽ / Chỉnh bản vẽ':PenLine,'Biểu đồ / Chỉnh biểu đồ':ChartColumn,'Phương trình LaTeX':Sigma,'Đường phân cách':Minus,'Bình luận vào vùng chọn':MessageSquarePlus,'Hiện mục lục tài liệu':ListTree,'Hiện thước':Ruler,'Hiện đường viền trang':FileText,'Tạo tài liệu mới':FilePlus,'Mở tài liệu':FolderOpen,'Tạo bản sao':Copy,'In tài liệu':Printer,'Hoàn tác':Undo2,'Làm lại':Redo2,'Cắt':Scissors,'Sao chép':Copy,'Dán':Clipboard,'Tìm trong tài liệu':Search,'Tìm và thay thế':Search,'Tìm kiếm lệnh':Search,'Số từ và ký tự':Type,'Công việc của tôi':ListChecks,'Trợ lý AI hỗ trợ viết':Sparkles,'Chính tả và ngữ pháp':SpellCheck,'Lịch sử phiên bản':History};
  function menuRows(title:string,items:Command[]):MenuRow[]{
    const definitions=buckets[title]??[];
    const consumed=new Set<string>();const rows:MenuRow[]=[];
    for(const item of items){
      if(consumed.has(item.label))continue;
      const bucket=definitions.find(b=>b.labels.includes(item.label));
      if(bucket){const children=bucket.labels.flatMap(label=>items.filter(i=>i.label===label));children.forEach(c=>consumed.add(c.label));if(bucket.label==='Hình ảnh'&&onImageSource){children.unshift({label:'Tải lên từ máy tính',action:()=>onImageSource('device'),disabled:!writable},{label:'Theo URL',action:()=>onImageSource('url'),disabled:!writable||!imageOnline},{label:'Thư viện ảnh tài liệu',action:()=>onImageSource('library'),disabled:!writable||!imageOnline});}if(children.length)rows.push({label:bucket.label,icon:bucket.icon,children});}
      else rows.push({label:item.label,item,icon:icons[item.label]});
    }
    if(title==='Chèn'){
      const order=['Hình ảnh','Bảng 3 × 3','Thành phần','Khối thông minh','Liên kết','Bản vẽ / Chỉnh bản vẽ','Biểu đồ / Chỉnh biểu đồ','Biểu tượng','Phương trình LaTeX','Đường phân cách','Ngắt','Dấu trang và liên kết nội bộ','Phần tử trang','Bình luận vào vùng chọn'];
      rows.sort((a,b)=>(order.indexOf(a.label)<0?99:order.indexOf(a.label))-(order.indexOf(b.label)<0?99:order.indexOf(b.label)));
      rows.forEach(row=>{row.separator=['Đường phân cách','Bình luận vào vùng chọn'].includes(row.label);});
    }
    return rows;
  }
  const rowTitles:Record<string,string>={'Bảng 3 × 3':'Bảng 3 × 3','Bản vẽ / Chỉnh bản vẽ':'Bản vẽ','Biểu đồ / Chỉnh biểu đồ':'Biểu đồ','Phương trình LaTeX':'Phương trình','Bình luận vào vùng chọn':'Nhận xét'};
  const normalize=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/đ/g,'d');
  const aliases:Record<string,string>={'Chữ đậm':'bold in đậm','Chữ nghiêng':'italic in nghiêng','Gạch chân':'underline','Tìm và thay thế':'find replace thay thế','Tải xuống Word (.docx)':'download export xuất word','Chèn mục lục từ tiêu đề':'table of contents toc','Chú thích chân trang':'footnote','Số từ và ký tự':'word count character count','Danh sách đánh số':'ordered list numbered list','Danh sách dấu đầu dòng':'bullet list','Chế độ chỉ đọc':'viewing readonly','Chế độ đề xuất':'suggesting review','Số trang':'page number','Trích dẫn':'citation'};
  const matches=Object.entries(groups).flatMap(([group,items])=>items.filter(i=>i.label!=='Tìm kiếm lệnh'&&normalize(group+' '+i.label+' '+(aliases[i.label]??'')).includes(normalize(query.trim()))).map(item=>({group,item}))).slice(0,50);
  function execute(item:typeof matches[number]['item']){if(item.disabled)return;setSearchOpen(false);run(item.action);}
  return <div ref={host} className="docs-menubar" onKeyDown={event => {
    if(open&&submenu&&['Escape','ArrowLeft'].includes(event.key)){event.preventDefault();event.stopPropagation();Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[data-submenu]')??[]).find(b=>b.dataset.submenu===submenu)?.focus();setSubmenu(null);return;}
    if(open&&event.key==='ArrowRight'&&document.activeElement instanceof HTMLButtonElement&&document.activeElement.dataset.submenu){event.preventDefault();setSubmenu(document.activeElement.dataset.submenu);requestAnimationFrame(()=>submenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus());return;}
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setSubmenu(null);setOpen(null); host.current?.querySelector<HTMLButtonElement>(`[data-menu="${open}"]`)?.focus(); }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) && open) {
      const inChild=submenuRef.current?.contains(document.activeElement);const buttons=Array.from((inChild?submenuRef.current:menuRef.current)?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]).filter(b=>inChild||!submenuRef.current?.contains(b));
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if(!buttons.length)return;
      event.preventDefault(); event.stopPropagation();
      const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:index<0?(event.key==='ArrowDown'?0:buttons.length-1):(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
      buttons[next]?.focus();
    }
  }}>
    {columnOpen&&<Modal title="Bố cục nhiều cột" onClose={()=>setColumnOpen(false)}><form onSubmit={e=>{e.preventDefault();const snapshot=columnSnapshot.current;try{if(!editor?.isEditable||!writable||!snapshot||editor.state.doc!==snapshot.doc)throw Error('Vùng chọn đã thay đổi. Hãy chọn lại.');editor.commands.setTextSelection({from:snapshot.from,to:snapshot.to});setColumns(editor,columns);setColumnOpen(false);}catch(err){onCommandError(err instanceof Error?err.message:'Không thể chia cột.');setColumnOpen(false);}}}><p>Áp dụng cho các đoạn văn và tiêu đề đã chọn. Nội dung chảy lần lượt qua các cột; ngắt cột được lưu cùng tài liệu. Bố cục vùng dài qua nhiều trang chưa được nghiệm thu.</p><label>Số cột<select aria-label="Số cột" value={columns.count} onChange={e=>setColumnSettings(c=>({...c,count:Number(e.target.value) as 1|2|3}))}><option value={1}>1 cột</option><option value={2}>2 cột</option><option value={3}>3 cột</option></select></label><label>Khoảng cách (mm)<input aria-label="Khoảng cách cột (mm)" type="number" min="4" max="30" step="1" value={columns.gap} onChange={e=>setColumnSettings(c=>({...c,gap:Number(e.target.value)}))}/></label><label><input type="checkbox" checked={columns.separator} onChange={e=>setColumnSettings(c=>({...c,separator:e.target.checked}))}/> Đường phân cách cột</label><button className="button primary">Áp dụng</button></form></Modal>}
    {formatOpen&&<Modal title="Định dạng văn bản" onClose={()=>setFormatOpen(false)}><form onSubmit={e=>{e.preventDefault();const snapshot=formatSnapshot.current;if(!editor?.isEditable||!writable||!snapshot||editor.state.doc!==snapshot.doc){onCommandError('Vùng chọn đã thay đổi, hãy chọn lại.');setFormatOpen(false);return;}const chain=editor.chain().focus().setTextSelection({from:snapshot.from,to:snapshot.to});if(formatFont)chain.setFontFamily(formatFont);if(formatSize)chain.setFontSize(Number(formatSize)+'pt');if(formatSetColor)chain.setColor(formatColor);chain.run();setFormatOpen(false);}}><label>Phông chữ<select aria-label="Phông chữ định dạng" value={formatFont} onChange={e=>setFormatFont(e.target.value)}><option value="">Giữ nguyên</option>{EDITOR_FONTS.map(f=><option key={f}>{f}</option>)}</select></label><label>Cỡ chữ (pt)<input aria-label="Cỡ chữ định dạng (pt)" type="number" min="1" max="400" step="0.1" value={formatSize} onChange={e=>setFormatSize(e.target.value)}/></label><label><input type="checkbox" checked={formatSetColor} onChange={e=>setFormatSetColor(e.target.checked)}/> Đổi màu chữ</label><input aria-label="Màu chữ định dạng" type="color" disabled={!formatSetColor} value={formatColor} onChange={e=>setFormatColor(e.target.value)}/><button className="button primary" disabled={!formatFont&&!formatSize&&!formatSetColor}>Áp dụng</button></form></Modal>}
    {help==='center'&&<Modal title="Trung tâm trợ giúp" onClose={()=>setHelp(null)}><label>Tìm chủ đề<input aria-label="Tìm chủ đề trợ giúp" value={helpQuery} onChange={e=>setHelpQuery(e.target.value)}/></label>{[['Ngoại tuyến và đồng bộ','Mở tài liệu trước khi mất mạng. Vào Tệp → Làm việc ngoại tuyến để xem trạng thái. Chờ Đã lưu trên thiết bị, sau khi kết nối lại chờ Đã lưu trên máy chủ.'],['Bình luận và đề xuất','Chọn nội dung, mở Chèn → Bình luận. Công cụ → Đề xuất chỉnh sửa giữ bản nháp riêng; chỉ thay đổi tài liệu chung khi người có quyền chấp nhận.'],['Xuất Word và PDF','Vào Tệp → Tải xuống Word hoặc Lưu PDF / In; kiểm tra phông và bố cục trước khi nộp.'],['Quyền chia sẻ','Chỉ cấp quyền cần thiết. Liên kết công khai cho phép người có liên kết xem không cần đăng nhập; thu hồi trong hộp thoại Chia sẻ.']].filter(([t,b])=>normalize(t+' '+b).includes(normalize(helpQuery))).map(([t,b])=><details key={t}><summary>{t}</summary><p>{b}</p></details>)}<button className="button secondary" onClick={()=>setHelp('shortcuts')}>Danh sách phím tắt</button></Modal>}
    {help==='access'&&<Modal title="Khả năng tiếp cận" onClose={()=>setHelp(null)}><p>Điều hướng menu bằng phím mũi tên, Home/End và Escape. Shift+F10 mở menu ngữ cảnh. Nội dung có nhãn cho trình đọc màn hình. Dùng chế độ xem thu phóng hoặc chỉ đọc nếu cần.</p><button className="button secondary" onClick={()=>{onZoom(150);setHelp(null);}}>Thu phóng 150%</button><button className="button secondary" onClick={()=>setHelp('shortcuts')}>Danh sách phím tắt</button></Modal>}
    {help==='feedback'&&<SupportReport onClose={()=>setHelp(null)}/>}
    {help&&['shortcuts','guide','about'].includes(help)&&<Modal title={help==='shortcuts'?'Danh sách phím tắt':help==='guide'?'Hướng dẫn sử dụng':'Thông tin phiên bản'} onClose={()=>setHelp(null)}>{help==='shortcuts'?<><p>Ctrl trên Windows/Linux; Cmd trên macOS nếu trình duyệt không giữ phím hệ thống.</p><table><thead><tr><th>Thao tác</th><th>Phím tắt</th></tr></thead><tbody>{[['Đậm / nghiêng / gạch chân','Ctrl+B / I / U'],['Hoàn tác / làm lại','Ctrl+Z / Ctrl+Y hoặc Ctrl+Shift+Z'],['Sao chép / cắt / dán','Ctrl+C / X / V'],['Dán văn bản thuần','Ctrl+Shift+V'],['Tìm / thay thế','Ctrl+F / H'],['Liên kết / in','Ctrl+K / P'],['Tiêu đề 1–6 / đoạn thường','Ctrl+Alt+1–6 / 0'],['Ngắt trang','Ctrl+Enter'],['Chú thích chân trang','Ctrl+Alt+F'],['Chỉ số trên / dưới','Ctrl+. / Ctrl+,'],['Căn lề','Ctrl+Shift+L/E/R/J'],['Danh sách','Ctrl+Shift+7/8/9'],['Bình luận','Ctrl+Alt+M'],['Chế độ chỉnh sửa / đề xuất / chỉ đọc','Ctrl+Alt+Shift+E/S/V'],['Menu ngữ cảnh','Shift+F10'],['Đếm từ','Ctrl+Shift+C']].map(([label,key])=><tr key={label}><td>{label}</td><td>{key}</td></tr>)}</tbody></table></>:help==='guide'?<><h3>Soạn thảo và cộng tác</h3><p>Dùng menu Định dạng để chọn tiêu đề, căn lề; menu Chèn để thêm bảng, ảnh, mục lục và chú thích. Chia sẻ chỉ với người được cấp quyền. Chọn chế độ Đề xuất để gửi bản nháp riêng cho người duyệt.</p><h3>Làm việc ngoại tuyến</h3><p>Mở tài liệu khi còn kết nối. Khi mất mạng, theo dõi trạng thái lưu trên thiết bị; khi kết nối lại, đợi xác nhận lưu trên máy chủ và xử lý yêu cầu rà soát nếu có.</p><h3>Xuất tài liệu</h3><p>Vào Tệp để tải Word hoặc chọn Lưu PDF / In. Kiểm tra bố cục và phông chữ trước khi nộp.</p></>:<p>Converge — phiên bản phát triển 0.1.0. Hệ thống cộng tác tài liệu CRDT, hỗ trợ ngoại tuyến và quản lý phiên bản. Chưa nghiệm thu production.</p>}</Modal>}
    {rangeHelp&&<Modal title="Chọn phạm vi trang PDF / In" onClose={()=>setRangeHelp(false)}><p>Trong hộp thoại in của trình duyệt, chọn Lưu dưới dạng PDF, tại mục Trang chọn Tùy chỉnh và nhập phạm vi như 2-4 hoặc 1,3,5. Số trang là số trang PDF thực tế, không phải nhãn số trang tùy chỉnh trong tài liệu. Tính năng này phụ thuộc trình duyệt.</p><button className="button primary" onClick={()=>{setRangeHelp(false);void printDocument();}} disabled={!allowPrint}>Mở hộp thoại in</button></Modal>}
    {searchOpen&&<Modal title="Tìm kiếm lệnh" onClose={()=>setSearchOpen(false)}><input autoFocus aria-label="Tìm lệnh" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&e.keyCode!==229){e.preventDefault();const first=matches.find(m=>!m.item.disabled);if(first)execute(first.item);}}}/><div className="language-command-results" aria-label="Kết quả tìm lệnh">{matches.map(({group,item})=><button className="button secondary small" key={group+item.label} disabled={item.disabled} onClick={()=>execute(item)}>{item.label} · {group}</button>)}{!matches.length&&<p>Không tìm thấy lệnh.</p>}</div></Modal>}
    <div className="docs-menu-items">{Object.entries(groups).map(([title, items]) => <div className="docs-menu" key={title}><button data-menu={title} type="button" aria-haspopup="menu" aria-expanded={open === title} onClick={() => {setSubmenu(null);setOpen(open === title ? null : title);}}>{title}</button>{open === title && <div ref={menuRef} popover="manual" className="docs-menu-dropdown docs-cascade-menu" role="menu" aria-label={title} onScroll={()=>{if(submenu)setSubmenu(null);}}>{menuRows(title,items).map(row=>{const Icon=row.icon;const item=row.item;const active=submenu===row.label;return <div key={row.label} className={row.separator?'docs-cascade-separator':undefined}>{row.children?<><button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={active} data-submenu={row.label} data-command-labels={JSON.stringify(row.children.map(c=>c.label))} className={active?'submenu-active':undefined} onPointerEnter={e=>{if(e.pointerType==='mouse')setSubmenu(row.label);}} onClick={()=>{setSubmenu(row.label);requestAnimationFrame(()=>submenuRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true}));}}><span>{Icon&&<Icon size={15}/>}</span><span>{row.label}</span><ChevronRight size={14}/></button>{active&&<div ref={submenuRef} popover="manual" className="docs-menu-dropdown docs-cascade-child" role="menu" aria-label={row.label}>{row.children.map(child=><button type="button" role={child.checked===undefined?'menuitem':'menuitemcheckbox'} aria-checked={child.checked} disabled={child.disabled} key={child.label} onClick={()=>run(child.action)}><span>{child.checked?<Check size={14}/>:child.label==='Tải lên từ máy tính'?<Upload size={15}/>:child.label==='Theo URL'?<Link2 size={15}/>:child.label==='Thư viện ảnh tài liệu'?<FolderOpen size={15}/>:null}</span><span>{child.label}</span>{child.shortcut&&<small aria-hidden="true">{child.shortcut}</small>}</button>)}</div>}</>:item&&<button type="button" role={item.checked===undefined?'menuitem':'menuitemcheckbox'} aria-checked={item.checked} disabled={item.disabled} onPointerEnter={()=>setSubmenu(null)} aria-label={item.label} onClick={()=>run(item.action)}><span>{item.checked?<Check size={14}/>:item.checked===undefined&&Icon?<Icon size={15}/>:null}</span><span>{rowTitles[item.label]??item.label}</span>{item.shortcut&&<small aria-hidden="true">{item.shortcut}</small>}</button>}</div>;})}</div>}</div>)}</div>
    <div className="docs-view-tools"><span className="docs-ruler-tools-slot"/><button className="icon-button" aria-label="Mở mục lục" aria-pressed={outline} onClick={onOutline}><ListTree size={18} /></button><label className="docs-zoom"><span className="sr-only">Thu phóng tài liệu</span><select aria-label="Thu phóng tài liệu" value={zoom} onChange={event => { const level = Number(event.target.value); if (zoomLevels.includes(level)) onZoom(level); }}>{zoomLevels.map(value => <option key={value} value={value}>{value}%</option>)}</select></label><select aria-label="Chế độ soạn thảo" value={mode} onChange={event => {
      const value = event.target.value;
      if (value === 'viewing' || (canEdit && value === 'editing') || (canSuggest && value === 'suggesting')) onMode(value);
    }}><option value="editing" disabled={!canEdit}>Chỉnh sửa</option><option value="suggesting" disabled={!canSuggest}>Đề xuất</option><option value="viewing">Chỉ đọc</option></select>{children}</div>
  </div>;
}

export function DocumentOutline({ editor, open, onClose }: { editor: Editor | null; open: boolean; onClose: () => void }) {
  const [, redraw] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const compact = useMediaQuery('(max-width: 1100px)');
  useFocusLayer(ref, open && compact, onClose, { priority: 60 });
  useEffect(() => { if (!editor) return; const update = () => redraw(value => value + 1); editor.on('update', update); return () => { editor.off('update', update); }; }, [editor]);
  const headings: { text: string; level: number; position: number }[] = [];
  editor?.state.doc.descendants((node, position) => { if (node.type.name === 'heading') headings.push({ text: node.textContent || 'Tiêu đề trống', level: Number(node.attrs.level), position }); });
  if (!open) return null;
  return <>{compact && <button className="outline-backdrop" tabIndex={-1} aria-label="Đóng mục lục" onClick={onClose} />}<nav ref={ref} tabIndex={-1} role={compact ? 'dialog' : undefined} aria-modal={compact || undefined} aria-label="Mục lục tài liệu" className="document-outline"><header><strong>Mục lục tài liệu</strong><button onClick={onClose} aria-label="Ẩn mục lục">×</button></header>{headings.length ? headings.map(heading => <button key={heading.position} style={{ paddingLeft: `${12 + (heading.level - 1) * 12}px` }} onClick={() => { editor?.chain().focus().setTextSelection(heading.position + 1).scrollIntoView().run(); if (compact) onClose(); }}>{heading.text}</button>) : <p>Áp dụng kiểu Tiêu đề cho các phần để điều hướng nhanh trong tài liệu.</p>}</nav></>;
}

export { DocumentRuler } from './document-ruler';
