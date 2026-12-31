"use client";
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {WatermarkDialog,WatermarkPreview} from './pdf-watermark';
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { createPortal } from "react-dom";
import { CollaboratorPresence } from "./collaborator-presence";
import { RtcRouteDiagnostic } from "./rtc-route-diagnostic";
import { readPageLayout, writePageLayout, decodeParagraphStyles, runningOffset, resolveRunningPage, applySectionLayout, makeEditorExtensions, readSectionOverrides, validateContent } from "@converge/shared";
import { ySyncPluginKey, yUndoPluginKey,absolutePositionToRelativePosition,relativePositionToAbsolutePosition } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import {Plugin,PluginKey} from '@tiptap/pm/state';
import {Decoration,DecorationSet} from '@tiptap/pm/view';
import type { AssistantSelection,AssistantEditPlan,AssistantCitation,AssistantTask } from '@converge/shared';
import { AssistantPanel } from './assistant/assistant-panel';
import Collaboration from "@tiptap/extension-collaboration";
import CollaborationCaret from "@tiptap/extension-collaboration-caret";
import { createCollaborationSession } from "@converge/collaboration";
import { Cloud, CloudOff, Download, Laptop, PanelRightOpen, RefreshCw, Sparkles, MessageSquare, History, Wifi, WifiOff, X } from "lucide-react";
import { api, downloadFile, type User, type Member, type DocumentPermissions } from "@/lib/api";
import { FieldError } from '@/components/field-validation';
import { normalizeOfficeClipboard } from "@/lib/office-clipboard";
import { CitationManager } from "./citation-manager";
import {useCitationProjection} from '@/lib/citation-projection';
import { EditorToolbar } from "./editor-toolbar";
import {DocumentComparison} from './document-comparison';
import {DocumentAttachments} from './document-attachments';
import {DocumentExtensions} from './document-extensions';
import {DocumentEmail} from './document-email';
import {SmartContentPanel} from "./smart-content-panel";
import {DocumentPaneControls} from "./document-pane-controls";
import {usePaneWorkspace,updateDocumentTabs,allPaneContent} from "@/lib/document-panes";
import {editorSchema,contentToText,readContent,orderedPanes,experimentalExportSnapshot} from "@converge/shared";
import {DOMSerializer} from "@tiptap/pm/model";
import {LanguageTools} from './language-tools';
import {WritingPreferences} from './writing-preferences';
import {useWritingPreferences,useLocalReplacements,customShortcut} from '@/lib/writing-preferences';
import {VoiceTyping} from './voice-typing';
import {MarkdownInsert} from './markdown-insert';
import {DictionaryLookup} from './dictionary-lookup';
import {TranslationDialog} from './translation-dialog';
import './language-tools.css';
import { FloatingChat, type FloatingChatHandle } from "./floating-chat";
import { RemotePointers, collaboratorColor } from "./collaborators";
import { Loading, Modal, Notice } from "./ui";
import { DocumentMenus, DocumentOutline, DocumentRuler, printEditorDocument, type ReviewTab } from "./document-tools";
import { currentEditorRange, editorCommandForKey, runEditorCommand, sectionAtSelection } from '@/lib/editor-commands';
import { isIMEKey } from '@/lib/ime-keyboard';
import {createEditorWordCounter} from '@/lib/editor-word-count';
import { DocumentReviewPanel,resolveAnchor,type CommentThread } from "./document-review";
import { DocumentFileDialog, type DocumentFileAction } from './document-file-dialog';
import { DocumentReferences, type ReferenceAction } from './document-references';
import { BookmarkManager, useBookmarkDeepLink } from './bookmark-manager';
import { RecoveryReview } from "./recovery-review";
import { useFollowCollaborator } from '@/lib/use-follow-collaborator';
import { useSuggestionDraft } from "@/lib/use-suggestion-draft";
import { useFocusLayer } from "@/lib/use-focus-layer";
import { useMediaQuery } from "@/lib/use-media-query";
import { VisualObjectEditor } from "./visual-object-editor";
import { DocumentExtras, EditorContextMenu, useFormatPainter } from "./document-extras";
import { PageSetup, SectionSetup, ScopedGeometrySetup, ParagraphSetup, ImageSetup, usePageLayout, pageDimensions, pagePrintCSS } from "./page-layout";
import { printLayoutsCSS, readPagePreference, savePagePreference } from '@/lib/page-settings';
import {useFixedImagePlacement} from '@/lib/fixed-image-placement';
import { useEditorPagination, readPrintProjection } from "@/lib/editor-pagination";
import { RunningRegionView } from './running-region-view';
import { FootnoteLayer } from './footnote-layer';
import { RunningPageEditor } from './running-page-editor';
import { usePrintableEditor } from '@/lib/editor-print';
import { useEditorImageInput } from "@/lib/editor-image";
import {preparePendingAssets} from '@/lib/asset-outbox';
import { blobDataUrl, loadImageBytes } from '@/lib/asset-client';
import { renderImageBlob } from '@/lib/image-render';
import { makeAssetEditorExtensions } from '@/lib/asset-node-view';

type Session = ReturnType<typeof createCollaborationSession>;

type PresencePlacement = { reviewRef?: React.Ref<() => void>; branchTools?: React.ReactNode; permissions?:DocumentPermissions; presenceHost?: HTMLElement | null; onShare?: () => void; onRename?: () => void; onMembersRefresh?: () => void };

function LiveEditor({ tabs, session, branchId, user, title, documentRole, members, permissions, onSyncReadyChange, reviewRef, branchTools, presenceHost, onShare, onRename, onMembersRefresh }: { tabs:ReturnType<typeof usePaneWorkspace>;session: Session; branchId: string; user: User; title: string; documentRole: string; members: Member[]; onSyncReadyChange?: (ready: boolean) => void } & PresencePlacement) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const synced = status.connection === 'online' && status.server === 'saved' && status.pendingUpdates === 0;
  useEffect(() => { onSyncReadyChange?.(synced); return () => onSyncReadyChange?.(false); }, [onSyncReadyChange, synced]);
  const [, redraw] = useState(0);
  const [exportMenu, setExportMenu] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [countEditorWords]=useState(createEditorWordCounter);
  const [panel, setPanel] = useState<"sync" | "review" | "assistant">("sync");
  const [assistantSelection,setAssistantSelection]=useState<AssistantSelection>();
  const [assistantRequest,setAssistantRequest]=useState<{text?:string;task?:AssistantTask;key:number}>({key:0});
  const [assistantHistory,setAssistantHistory]=useState<{receiptId:string;canUndo:boolean;canRedo:boolean}|null>(null);
  const [showCitations,setShowCitations]=useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [presenceOpen, setPresenceOpen] = useState(false);
  const [showBranchTools, setShowBranchTools] = useState(false);
  const [reviewTab, setReviewTab] = useState<ReviewTab>('comments');
  const [outline, setOutline] = useState(false);
  const [ruler, setRuler] = useState(true);
  const [borders,setBorders]=useState(true),[paragraphMarks,setParagraphMarks]=useState(false),[nonprinting,setNonprinting]=useState(false),[fullscreen,setFullscreen]=useState(false),[toolbarHidden,setToolbarHidden]=useState(false),[focus,setFocus]=useState(false);
  const [auxOpen,setAuxOpen]=useState(false);
  const workspaceRef=useRef<HTMLDivElement>(null);
  useEffect(()=>{const update=()=>setFullscreen(document.fullscreenElement===workspaceRef.current);document.addEventListener('fullscreenchange',update);return()=>document.removeEventListener('fullscreenchange',update);},[]);
  function toggleView(kind:'borders'|'paragraphMarks'|'nonprinting'|'fullscreen'|'toolbarHidden'|'focus'){
    if(kind==='fullscreen'){const node=workspaceRef.current;if(!node)return;void (document.fullscreenElement===node?document.exitFullscreen():node.requestFullscreen()).catch(()=>setFileError('Trình duyệt không cho phép toàn màn hình.'));return;}
    if(kind==='borders')setBorders(v=>!v);else if(kind==='paragraphMarks')setParagraphMarks(v=>!v);else if(kind==='nonprinting')setNonprinting(v=>!v);else if(kind==='toolbarHidden')setToolbarHidden(v=>!v);else setFocus(v=>!v);
  }
  const [pageView, setPageView] = useState<boolean | null>(null);
  const [textWidth, setTextWidth] = useState('medium');
  const [zoom, setZoom] = useState(100);
  const [showWords, setShowWords] = useState(false);
  const [showSymbols, setShowSymbols] = useState(false);
  const [showPageSetup, setShowPageSetup] = useState(false);
  const [showScopedGeometry, setShowScopedGeometry] = useState(false);
  const [sectionTarget, setSectionTarget] = useState<ReturnType<typeof sectionAtSelection>>();
  const [referenceAction, setReferenceAction] = useState<ReferenceAction | null>(null);
  const [showParagraphSetup, setShowParagraphSetup] = useState(false);
  const [showImageSetup, setShowImageSetup] = useState(false);
  const [imageSourceMode,setImageSourceMode]=useState<'device'|'url'|'library'|undefined>();
  const [visualKind,setVisualKind]=useState<"drawing"|"chart"|null>(null);
  const [extra, setExtra] = useState<"word" | "wordReview" | "textFile" | "header" | "toc" | "equation" | null>(null);
  const [fileError, setFileError] = useState("");
  const [fileCompatibility, setFileCompatibility] = useState("");
  const [fileAction, setFileAction] = useState<DocumentFileAction | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [spellcheck, setSpellcheck] = useState(true);
  const [showLanguage,setShowLanguage]=useState(false);
  const [showComparison,setShowComparison]=useState(false);
  const [showAttachments,setShowAttachments]=useState(false),[showExtensions,setShowExtensions]=useState(false),[showEmail,setShowEmail]=useState(false);
  const [showWriting,setShowWriting]=useState(false),[showVoice,setShowVoice]=useState(false),[showMarkdown,setShowMarkdown]=useState(false),[showDictionary,setShowDictionary]=useState(false),[showTranslation,setShowTranslation]=useState(false);
  const writing=useWritingPreferences(user.id);
  const [pageLayout, changePageLayout] = usePageLayout(session.doc);
  const [watermarkDraft,setWatermarkDraft]=useState<{base:typeof pageLayout;text:string}|null>(null);
  const viewKey = `converge:page-view:${user.id}:${session.documentId}:${branchId}`;
  const widthKey = `converge:pageless-width:${user.id}`;
  const paged = pageView ?? pageLayout.paged;
  useEffect(() => {
    const mode = readPagePreference(viewKey), width = readPagePreference(widthKey);
    setPageView(typeof mode === 'boolean' ? mode : null);
    setTextWidth(width === 'narrow' || width === 'wide' ? width : 'medium');
  }, [viewKey, widthKey]);
  function changePageView(value: boolean | null) {
    setPageView(value);
    savePagePreference(viewKey, value);
  }
  const dimensions = pageDimensions(pageLayout);
  const [statistics, setStatistics] = useState<{ selected: boolean; words: number; characters: number; withoutSpaces: number; tabs:{id:string;title:string;words:number;characters:number}[] }>({ selected: false, words: 0, characters: 0, withoutSpaces: 0,tabs:[] });
  const controlsRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const floatingChatRef = useRef<FloatingChatHandle>(null);
  const [chatLauncherHost,setChatLauncherHost]=useState<HTMLSpanElement|null>(null);

  const panelReturnRef = useRef<HTMLElement | null>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const exportTriggerRef = useRef<HTMLButtonElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const compactPanel = useMediaQuery("(max-width: 1100px)");
  useLayoutEffect(() => {
    const menu = exportRef.current, trigger = exportTriggerRef.current;
    if (!exportMenu || !menu || !trigger) return;
    menu.showPopover();
    const position = () => {
      const viewport = window.visualViewport, bounds = trigger.getBoundingClientRect();
      const top = (viewport?.offsetTop ?? 0) + 8, left = (viewport?.offsetLeft ?? 0) + 8;
      const width = viewport?.width ?? window.innerWidth, height = viewport?.height ?? window.innerHeight;
      menu.style.maxWidth = `${Math.max(0, width - 16)}px`;
      menu.style.left = `${Math.max(left, Math.min(bounds.right - menu.offsetWidth, left + width - menu.offsetWidth - 16))}px`;
      menu.style.top = `${Math.max(top, Math.min(bounds.bottom + 4, top + height - menu.offsetHeight - 16))}px`;
      menu.style.maxHeight = `${height - 24}px`;
    };
    const outside = (event: PointerEvent) => { if (!menu.contains(event.target as Node) && !trigger.contains(event.target as Node)) setExportMenu(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setExportMenu(false); trigger.focus(); } };
    position(); document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', escape, true); window.addEventListener('resize', position); window.visualViewport?.addEventListener('resize', position); window.visualViewport?.addEventListener('scroll', position);
    return () => { if (menu.matches(':popover-open')) menu.hidePopover(); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', escape, true); window.removeEventListener('resize', position); window.visualViewport?.removeEventListener('resize', position); window.visualViewport?.removeEventListener('scroll', position); };
  }, [exportMenu]);
  function closePanel() { setPanelOpen(false); }
  function changePresenceOpen(next: boolean) {
    if (next) { if (compactPanel) closePanel(); floatingChatRef.current?.minimize(); if (status.connection === 'online') onMembersRefresh?.(); }
    setPresenceOpen(next);
  }
  function openPanel(next: 'sync', trigger?: HTMLElement) {
    setPresenceOpen(false);
    panelReturnRef.current = trigger ?? workspaceRef.current?.querySelector<HTMLButtonElement>('[data-menu="Tệp"]') ?? null;
    floatingChatRef.current?.minimize();
    setPanelOpen(current => panel === next ? !current : true); setPanel(next);
  }
  function openReview(tab: ReviewTab, includeBranchTools = tab === 'suggestions') {
    if(tabbed&&tab!=='history'){setFileError('Bình luận theo vùng và đề xuất chưa hỗ trợ tài liệu nhiều tab.');return;}
    setPresenceOpen(false);
    panelReturnRef.current = workspaceRef.current?.querySelector<HTMLButtonElement>(`[data-menu="${tab==="history"?"Tệp":tab==="comments"?"Chèn":"Công cụ"}"]`) ?? null;
    floatingChatRef.current?.minimize(); setShowBranchTools(includeBranchTools); setReviewTab(tab); setPanel('review'); setPanelOpen(true);
  }
  useImperativeHandle(reviewRef, () => () => {
    openReview(tabbed ? 'history' : 'suggestions', true);
    panelReturnRef.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
  });
  useFocusLayer(inspectorRef, panelOpen && compactPanel, closePanel, { priority: 55, returnFocus: panelReturnRef });
  const effectiveRole = status.role ?? documentRole;
  const [grantExpired,setGrantExpired]=useState(false);
  useEffect(()=>{const deadline=permissions?.expiresAt?Date.parse(permissions.expiresAt):Infinity;const check=()=>setGrantExpired(Date.now()>=deadline);check();if(!Number.isFinite(deadline))return;const interval=window.setInterval(check,500);return()=>window.clearInterval(interval);},[permissions?.expiresAt]);
  const canEdit = !grantExpired && (effectiveRole === "owner" || effectiveRole === "editor");
  useEffect(()=>{let active=true;setAssistantHistory(null);if(status.connection==='online'&&canEdit)void api<{receipts:{receiptId:string;canUndo:boolean;canRedo:boolean}[]}>(`/documents/${session.documentId}/branches/${branchId}/assistant/receipts`).then(result=>{if(active)setAssistantHistory(result.receipts[0]??null);}).catch(()=>{});return()=>{active=false;};},[session.documentId,branchId,status.connection,canEdit]);
  const tabbed=!!tabs.active;
  const canDestructTabs=effectiveRole==='owner'&&canEdit&&members.every(m=>m.userId===user.id||!['owner','editor'].includes(m.role))&&status.peers.every(p=>!['owner','editor'].includes(p.role));
  const canSuggest=!tabbed&&!grantExpired&&(canEdit||effectiveRole==='commenter');
  const editor = useEditor({
    extensions: [
      ...makeAssetEditorExtensions(user.id,session.documentId),
      Collaboration.configure({fragment:tabs.fragment}),
      ...(!tabbed?[CollaborationCaret.configure({ provider: { awareness: session.awareness }, user: { id: user.id, name: user.name, color: collaboratorColor(user.id) } })]:[]),
    ],
    immediatelyRender: false,
    editable: canEdit,
    editorProps: { transformPastedHTML:normalizeOfficeClipboard, attributes: { class: "document-prose", tabindex:"0", role:"textbox", "aria-multiline":"true", "aria-label": "Nội dung tài liệu", "data-placeholder": "Bắt đầu viết ý tưởng của bạn…" } },
    onUpdate: ({ editor }) => { setWordCount(countEditorWords(editor.state.doc,()=>editor.getText())); redraw(value => value + 1); },
    onCreate: ({ editor }) => setWordCount(countEditorWords(editor.state.doc,()=>editor.getText())),
    onSelectionUpdate: () => redraw(value => value + 1),
  }, [session]);
  const suggestion = useSuggestionDraft({ documentId: session.documentId, branchId: branchId, userId: user.id, canEdit:canSuggest, saved: status.connection === 'online' && status.server === 'saved' && status.pendingUpdates === 0 });
  const [showSuggestionOptions, setShowSuggestionOptions] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const suggestionTitle = useRef<HTMLInputElement>(null);
  const [suggestionRefresh,setSuggestionRefresh]=useState(0);
  async function startSuggestionFromPanel(){
    if(!canSuggest||suggestion.busy)return;
    if(await suggestion.changeMode('suggesting')) closePanel();
  }
  async function sendSuggestion(separate=false){
    if(await suggestion.publish(separate)){setSuggestionRefresh(n=>n+1);openReview('suggestions');}
  }
  useEffect(() => {
    if (suggestion.mode !== 'suggesting') {
      setShowSuggestionOptions(false);
      setConfirmDiscard(false);
    }
  }, [suggestion.mode]);
  useEffect(() => {
    if (suggestion.titleError && !suggestion.busy) {
      setShowSuggestionOptions(true);
      suggestionTitle.current?.focus();
    }
  }, [suggestion.titleError, suggestion.busy, showSuggestionOptions]);
  const canSendSuggestion = synced && canSuggest && suggestion.hasChanges && !suggestion.busy;
  const activeEditor = suggestion.mode === 'suggesting' ? suggestion.editor : editor;
  useEffect(()=>{
    if(!nonprinting||!activeEditor||activeEditor.isDestroyed)return;
    const key=new PluginKey('converge-view-whitespace');
    const build=(doc:import('@tiptap/pm/model').Node)=>{const decorations:Decoration[]=[];doc.descendants((node,pos)=>{if(!node.isText||!node.text||decorations.length>=10000)return;for(let i=0;i<node.text.length&&decorations.length<10000;i++){if(node.text[i]===' '||node.text[i]==='\t')decorations.push(Decoration.inline(pos+i,pos+i+1,{class:'converge-visible-space'+(node.text[i]==='\t'?' converge-visible-tab':'')}));}});return DecorationSet.create(doc,decorations);};
    activeEditor.registerPlugin(new Plugin({key,state:{init:(_,state)=>build(state.doc),apply:(tr,value)=>tr.docChanged?build(tr.doc):value},props:{decorations:state=>key.getState(state)}}));
    return()=>{if(!activeEditor.isDestroyed)activeEditor.unregisterPlugin(key);};
  },[activeEditor,nonprinting]);
  const following=useFollowCollaborator(tabbed||suggestion.mode==='suggesting'?null:editor,session);
  const fragmentReady=!!editor&&!editor.isDestroyed&&ySyncPluginKey.getState(editor.state)?.type===tabs.fragment;
  const editable = (suggestion.mode==='suggesting'?canSuggest:canEdit&&suggestion.mode==='editing'&&fragmentReady) && !suggestion.busy;
  useEffect(()=>{if(activeEditor&&!activeEditor.isDestroyed)activeEditor.view.dom.setAttribute('aria-readonly',String(!editable));},[activeEditor,editable]);
  async function tabAction(body:Record<string,unknown>){if(!canEdit||!synced||suggestion.mode!=='editing')throw Error('Cần quyền sửa và bản đã lưu.');if(['enable','delete'].includes(String(body.action))&&!canDestructTabs)throw Error('Thao tác cần chủ sở hữu và không có người sửa khác.');const result=await updateDocumentTabs(session.doc,session.documentId,branchId,body);tabs.select(result.selectedId);}
  useLocalReplacements(activeEditor,writing.value,editable);
  useCitationProjection(editor,editable&&suggestion.mode==='editing'&&fragmentReady);
  function captureAssistantSelection():AssistantSelection|undefined{
    if(!editor)return;const doc=editor.state.doc,$from=doc.resolve(editor.state.selection.from);let{from,to}=editor.state.selection;
    if(from===to&&$from.parent.isTextblock){from=$from.start($from.depth);to=$from.end($from.depth);}if(to<=from)return;
    const selected:AssistantSelection={from,to,text:doc.textBetween(from,to,'\n'),blockIndex:$from.index(0)},sync=ySyncPluginKey.getState(editor.state);
    if(sync?.binding)try{selected.relativeFrom=JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(from,sync.type,sync.binding.mapping)));selected.relativeTo=JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(to,sync.type,sync.binding.mapping)));}catch{/* Backend still requires exact revision/text. */}
    return selected;
  }
  function openAssistant(text?:string,task?:AssistantTask){panelReturnRef.current=workspaceRef.current?.querySelector<HTMLButtonElement>('.editor-ai-launch')??null;setAssistantSelection(tabbed?undefined:captureAssistantSelection());setAssistantRequest(old=>({text,task,key:old.key+1}));setPresenceOpen(false);floatingChatRef.current?.minimize();setPanel('assistant');setPanelOpen(true);}
  async function assistantContext(kind: 'general'|'document'|'selection'|'read-document' = 'selection'){
    const readOnly=kind==='read-document';
    if(tabbed&&kind==='selection')throw Error('Chỉnh sửa trực tiếp bằng AI chưa hỗ trợ tài liệu nhiều tab.');
    if(kind!=='general'&&!readOnly&&(!editor||!synced))throw Error('Hãy chờ tài liệu được lưu trên máy chủ trước khi dùng AI.');
    const state=await api<{revision:number;content:unknown}>(`/documents/${session.documentId}/branches/${branchId}/content`);
    if(kind==='general')return {revision:state.revision,selection:undefined};
    if(tabbed&&readOnly)return {revision:state.revision,selection:undefined,savedSnapshot:!synced};
    if(readOnly){
      // Broad reading uses the authorized committed snapshot. No local unsaved content is uploaded.
      let same=false;try{same=Boolean(editor&&editorSchema.nodeFromJSON(validateContent(editor.getJSON())).eq(editorSchema.nodeFromJSON(validateContent(state.content))));}catch{/* Read can still use the saved snapshot. */}
      return {revision:state.revision,selection:undefined,savedSnapshot:!synced||(!tabbed&&!same)};
    }
    if(!editor)throw Error('Tài liệu chưa sẵn sàng.');
    if(kind==='document')return {revision:state.revision,selection:undefined};
    let selection=assistantSelection;const sync=ySyncPluginKey.getState(editor.state);if(selection?.relativeFrom&&selection.relativeTo&&sync?.binding){const from=relativePositionToAbsolutePosition(sync.binding.doc,sync.type,Y.createRelativePositionFromJSON(JSON.parse(selection.relativeFrom)),sync.binding.mapping),to=relativePositionToAbsolutePosition(sync.binding.doc,sync.type,Y.createRelativePositionFromJSON(JSON.parse(selection.relativeTo)),sync.binding.mapping);if(from===null||to===null||editor.state.doc.textBetween(from,to,'\n')!==selection.text){throw Error('Vùng đã chọn thay đổi. Hãy chọn lại và phân tích lại.');}selection={...selection,from,to,blockIndex:editor.state.doc.resolve(from).index(0)};}
    return{revision:state.revision,selection};
  }
  async function applyAssistant(plan:AssistantEditPlan,mode:'replace'|'insert',proposedText?:string){
    if(tabbed||!canEdit||suggestion.mode!=='editing'||plan.documentId!==session.documentId||plan.branchId!==branchId)throw Error('Không có quyền chỉnh sửa hoặc nhánh đã đổi.');
    const context=await assistantContext('document');if(context.revision!==plan.expectedRevision)throw Error('Đề xuất đã lỗi thời. Hãy phân tích lại.');
    if(!editor||editor.state.doc.textBetween(plan.selection.from,plan.selection.to,'\n')!==plan.originalText)throw Error('Vùng gốc đã thay đổi.');
    const result=await api<{receiptId:string;canUndo:boolean;canRedo:boolean}>(`/documents/${session.documentId}/branches/${branchId}/assistant/apply`,{method:'POST',body:JSON.stringify({planId:plan.id,mode,proposedText,confirm:true})});setAssistantHistory(result);
  }
  async function assistantUndo(action:'undo'|'redo'){if(tabbed||!assistantHistory||!canEdit||!synced)throw Error('Cần kết nối và quyền chỉnh sửa để hoàn tác AI.');const result=await api<{receiptId:string;canUndo:boolean;canRedo:boolean}>(`/documents/${session.documentId}/branches/${branchId}/assistant/history`,{method:'POST',body:JSON.stringify({receiptId:assistantHistory.receiptId,action,confirm:true})});setAssistantHistory(result);}
  async function navigateAssistant(citation:AssistantCitation){const state=await assistantContext('document');if(citation.documentId!==session.documentId||citation.branchId!==branchId||citation.revision!==state.revision)throw Error('Nguồn đã đổi phiên bản. Hãy phân tích lại.');if(editor){editor.chain().focus().setTextSelection({from:citation.from,to:citation.to}).scrollIntoView().run();setAssistantSelection(captureAssistantSelection());}}
  const canEditLayout = editable && suggestion.mode === 'editing';
  const { count: pageCount, last: lastPage, pages: runningPages, frames, presentation } = useEditorPagination(activeEditor, pageLayout, zoom, paged);
  useFixedImagePlacement(activeEditor,frames,zoom,paged);
  const firstRunning = runningPages[0];
  const finalRunning = runningPages.at(-1);
  const firstDisplay = resolveRunningPage(firstRunning?.running ?? pageLayout, 1, firstRunning?.number ?? pageLayout.numberStart, true, pageCount);
  const lastDisplay = resolveRunningPage(finalRunning?.running ?? lastPage, pageCount, finalRunning?.number ?? pageCount, finalRunning?.first ?? pageCount === 1, pageCount);
  const allowed = grantExpired?{download:false,print:false,copy:false,share:false,expiresAt:permissions?.expiresAt??null}:permissions??{download:true,print:true,copy:true,share:false,expiresAt:null};
  const experimentalExportDoc=process.env.NEXT_PUBLIC_TEST_TABLE_ORDER==='1'&&!tabbed&&suggestion.mode!=='suggesting'?session.doc:undefined;
  const printContent = usePrintableEditor(activeEditor,allowed.print,pageLayout.pdfWatermark??'',experimentalExportDoc);
  useEffect(()=>{if(!allowed.copy&&fileAction==='copy')setFileAction(null);if(!allowed.download)setExportMenu(false);},[allowed.copy,allowed.download,fileAction]);
  let previousSectionLayout = pageLayout;
  if (sectionTarget && activeEditor) activeEditor.state.doc.forEach((node, pos) => {
    if (pos < sectionTarget.pos && node.type.name === 'sectionBreak') previousSectionLayout = applySectionLayout(previousSectionLayout, readSectionOverrides(node.attrs));
  });
  useEditorImageInput(activeEditor, setFileError,session.documentId,status.connection==='online',suggestion.mode==='suggesting'?undefined:user.id);
  useEffect(()=>{if(status.connection==='online')window.dispatchEvent(new Event('converge:asset-refresh'));},[status.connection]);
  function setPageLayout(...args: Parameters<typeof changePageLayout>) {
    if (!canEditLayout) return false;
    const manager = editor && yUndoPluginKey.getState(editor.state)?.undoManager;
    if (!manager) return changePageLayout(...args);
    manager.addToScope(session.doc.getMap('pageLayout'));
    manager.stopCapturing();
    let result = false;
    session.doc.transact(() => { result = changePageLayout(...args); }, ySyncPluginKey);
    manager.stopCapturing();
    return result;
  }
  function setDocumentStyles(styles:string,change?:()=>boolean){
    if(!canEditLayout||!editor?.isEditable||!decodeParagraphStyles(styles))return false;
    const current=readPageLayout(session.doc);
    if((current.paragraphStyles??'')!==(pageLayout.paragraphStyles??''))return false;
    const manager=yUndoPluginKey.getState(editor.state)?.undoManager;
    manager?.addToScope(session.doc.getMap('pageLayout'));manager?.stopCapturing();
    let applied=false;
    session.doc.transact(()=>{if(change&&!change())return;writePageLayout(session.doc,{...current,paragraphStyles:styles});applied=true;},ySyncPluginKey);
    manager?.stopCapturing();return applied;
  }
  useEffect(() => { if(editor&&!editor.isDestroyed)editor.setEditable(canEdit && suggestion.mode === 'editing' && fragmentReady); }, [editor, canEdit, suggestion.mode,fragmentReady]);
  useEffect(() => {
    if (activeEditor && !activeEditor.isDestroyed) {
      activeEditor.view.dom.setAttribute('spellcheck', String(spellcheck));
      activeEditor.view.dom.setAttribute('aria-readonly', String(!editable));
    }
  }, [activeEditor, spellcheck, editable]);
  useBookmarkDeepLink(editor, branchId, synced, setFileError);
  const painter = useFormatPainter(activeEditor, editable, setFileError);
  function suggestRegion() {
    if (!canSuggest || suggestion.mode==='suggesting' || !editor || editor.state.selection.empty) return;
    const {from,to}=editor.state.selection;
    void suggestion.changeMode('suggesting',{from,to,content:editor.getJSON() as import('@/lib/api').RichContent});
  }
  function toolbarAction(label: string) {
    if(toolbarHidden||focus){setToolbarHidden(false);setFocus(false);}
    const inputLabel = label === 'Tìm và thay thế' ? 'Tìm trong tài liệu' : 'Đường dẫn liên kết';
    const input = controlsRef.current?.querySelector<HTMLInputElement>(`input[aria-label="${inputLabel}"]`);
    if (input) input.focus(); else controlsRef.current?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.click();
  }
  function openWords() {
    const selection = activeEditor ? currentEditorRange(activeEditor) : null;
    const selected = Boolean(selection && selection.from !== selection.to);
    let text = activeEditor && selection && selected
      ? activeEditor.state.doc.textBetween(selection.from, selection.to, '\n')
      : activeEditor?.getText() ?? '';
    const tabStats:{id:string;title:string;words:number;characters:number}[]=[];
    if(!selected&&tabbed){
      const parts:string[]=[];
      for(const pane of orderedPanes(readContent(session.doc).content??[])){
        if(pane.type!=='documentPane'||!pane.content?.[0])continue;
        const node=editorSchema.nodeFromJSON(pane.content[0]),body=node.textBetween(0,node.content.size,'\n');
        parts.push(body);tabStats.push({id:String(pane.attrs?.id),title:String(pane.attrs?.title),words:body.trim().split(/\s+/).filter(Boolean).length,characters:Array.from(body).length});
      }
      text=parts.join('\n');
    }
    const characters = Array.from(text);
    setStatistics({ selected, words: text.trim().split(/\s+/).filter(Boolean).length, characters: characters.length, withoutSpaces: characters.filter(char => !/\s/.test(char)).length,tabs:tabStats });
    setShowWords(true);
  }
  function insertSymbol(symbol: string) {
    if (!editable || !activeEditor?.isEditable) return;
    activeEditor.chain().focus().insertContent(symbol).run();
    setShowSymbols(false);
  }
  async function exportReviewWord(kind:'comments'|'revision') {
    const current=activeEditor;
    if(!current||current.isDestroyed||fileBusy||!allowed.download)return;
    if(tabbed){setFileError('Word rà soát chưa hỗ trợ tab tài liệu.');return;}
    if(kind==='comments'&&(!synced||suggestion.mode==='suggesting')){setFileError('Cần kết nối và lưu nhánh trước khi xuất bình luận.');return;}
    if(kind==='revision'&&(suggestion.mode!=='suggesting'||!suggestion.draft?.baseContent)){setFileError('Hãy mở bản nháp đề xuất có phiên bản gốc.');return;}
    setFileBusy(true);setFileError('');
    try{
      const original=current.state.doc,content=validateContent(current.getJSON());
      const check=()=>{if(current.isDestroyed||current.state.doc!==original||kind==='comments'&&(session.getSnapshot().connection!=='online'||session.getSnapshot().pendingUpdates!==0))throw Error('Nội dung hoặc kết nối vừa thay đổi. Hãy xuất lại.');};
      // Review exports contain private branch metadata; always confirm download ACL online.
      const permission=await api<{permissions:DocumentPermissions}>(`/documents/${session.documentId}/permissions`);
      if(!permission.permissions.download)throw Error('Chủ tài liệu không cho phép tải xuống.');
      check();
      const {exportWord}=await import('@/lib/word-file');
      let review:import('@/lib/word-review').WordReview;
      if(kind==='comments'){
        const base=`/documents/${session.documentId}/branches/${branchId}`;
        const snapshot=await api<{content:unknown;revision:number}>(base+'/content');
        const result=await api<{comments:CommentThread[]}>(base+'/comments');
        const latest=await api<{content:unknown;revision:number}>(base+'/content');
        check();
        if(snapshot.revision!==latest.revision||!current.schema.nodeFromJSON(validateContent(snapshot.content)).eq(original))throw Error('Nhánh chưa khớp với bản đã lưu trên máy chủ.');
        const comments=result.comments.filter(c=>!c.anchor?.suggestionId).map(c=>{
          const a=c.anchor;
          if(!a||a.objectRef||a.objectType)throw Error('Có bình luận không neo chữ hoặc neo đối tượng. Chưa thể xuất chính xác.');
          const range=a.relativeFrom&&a.relativeTo?resolveAnchor(current,a):a.from>=1&&a.to<=original.content.size&&a.from<a.to&&original.textBetween(a.from,a.to,'\n')===a.quote?{from:a.from,to:a.to}:null;
          if(!range)throw Error('Có bình luận mất neo. Không xuất bằng cách đoán vị trí.');
          return {...range,body:c.body,author:c.author.name,date:c.createdAt,resolved:c.resolved,replies:c.replies.map(r=>({body:r.body,author:r.author.name,date:r.createdAt}))};
        });
        if(!comments.length)throw Error('Nhánh không có bình luận tài liệu để xuất.');
        review={comments};
      }else review={revision:{base:validateContent(suggestion.draft!.baseContent),author:user.name,date:new Date().toISOString()}};
      const blob=await exportWord(content,pageLayout,user.id,undefined,review);check();
      const finalPermission=await api<{permissions:DocumentPermissions}>(`/documents/${session.documentId}/permissions`);check();
      if(!finalPermission.permissions.download)throw Error('Quyền tải xuống vừa bị thay đổi.');
      downloadFile((title.replace(/[<>:"/\\|?*]/g,'-').slice(0,100)||'tai-lieu')+(kind==='comments'?'-comments':'-track-changes')+'.docx',blob,blob.type);
      setFileCompatibility(kind==='comments'?'Đã xuất Word kèm bình luận chữ. Bình luận gắn với đề xuất không nằm trong tệp; thân bình luận là văn bản thuần.':'Đã xuất Word Track Changes cho bản nháp hiện tại. Không bao gồm lịch sử các đề xuất khác hoặc bình luận.');
    }catch(error){setFileError(error instanceof Error?error.message:'Không xuất được Word rà soát.');}finally{setFileBusy(false);}
  }
  async function exportFile(format: "txt" | "html" | "docx" | "htmlzip" | "md" | "rtf" | "epub" | "odt",scope:"current"|"all"="current") {
    const current = activeEditor;
    if (!current||!allowed.download||tabbed&&!fragmentReady) return;
    if((status.role??documentRole)!=='owner'){try{const result=await api<{permissions:DocumentPermissions}>(`/documents/${session.documentId}/permissions`);if(!result.permissions.download)throw new Error('Chủ tài liệu không cho phép tải xuống.');}catch(error){setFileError(error instanceof Error?error.message:'Không xác minh được quyền tải xuống.');return;}}
    setFileCompatibility("");
    let logical:ReturnType<typeof experimentalExportSnapshot>=null;
    let exportContent;
    try{
      if(current.isDestroyed||current!==activeEditor)throw Error('Tài liệu đã thay đổi.');
      logical=experimentalExportDoc?experimentalExportSnapshot(experimentalExportDoc,validateContent(current.getJSON())):null;
      exportContent=validateContent(logical??(scope==="all"&&tabbed?allPaneContent(session.doc):current.getJSON()));
      if(logical&&JSON.stringify(logical).includes('"imageLayout":"fixed"'))throw Error('Xuất thử nghiệm thứ tự logic chưa hỗ trợ ảnh neo trang cố định.');
    }catch(error){setFileError(error instanceof Error?error.message:'Không xác minh được bản xuất.');return;}
    const safeName = (title+(tabbed?(scope==="all"?" - tat-ca-tab":" - "+tabs.active!.attrs.title):"")).replace(/[<>:"/\\|?*]/g, "-").slice(0, 100) || "tai-lieu";
    if (format === "docx") {
      if (fileBusy) return;
      setFileBusy(true); setFileError("");
      try { const { exportWord } = await import("@/lib/word-file"); const projection=logical||scope==='all'&&tabbed?undefined:readPrintProjection(current); const blob = await exportWord(exportContent, pageLayout,user.id,projection?{breaks:projection.plan.breaks.map(b=>b.pos),frames:projection.frames}:undefined); downloadFile(safeName + ".docx", blob, blob.type); }
      catch (error) { setFileError(error instanceof Error ? error.message : "Không xuất được Word."); }
      finally { setFileBusy(false); }
    } else if(format==="rtf"){
      if(fileBusy)return;setFileBusy(true);setFileError("");
      try{const {exportRtfWithAssets}=await import("@/lib/rtf-file");downloadFile(safeName+".rtf",await exportRtfWithAssets(exportContent,pageLayout,user.id),"application/rtf");setFileCompatibility("Đã xuất RTF. Không giữ bình luận, lịch sử, văn bản thay thế ảnh (alt) hoặc toàn bộ định dạng nâng cao. Giữ tài liệu gốc để đối chiếu.");}
      catch(error){setFileError(error instanceof Error?error.message:"Không xuất được RTF.");}finally{setFileBusy(false);}
    } else if(format==="odt"){
      if(fileBusy)return;setFileBusy(true);setFileError("");
      try{const {exportOdt}=await import("@/lib/odt-file");const blob=await exportOdt(exportContent,pageLayout,user.id);downloadFile(safeName+".odt",blob,blob.type);setFileCompatibility("Đã xuất ODT. Không giữ bình luận, lịch sử hoặc toàn bộ style nâng cao và bố cục nhiều master page. Giữ tài liệu gốc để đối chiếu.");}
      catch(error){setFileError(error instanceof Error?error.message:"Không xuất được ODT.");}finally{setFileBusy(false);}
    } else if(format==="md"){
      if(fileBusy)return;setFileBusy(true);setFileError("");
      try{const {exportMarkdown}=await import("@/lib/interchange-files");downloadFile(safeName+".md",exportMarkdown(exportContent),"text/markdown;charset=utf-8");}
      catch(error){setFileError(error instanceof Error?error.message:"Không xuất được Markdown.");}finally{setFileBusy(false);}
    } else if (format === "txt") downloadFile(`${safeName}.txt`, logical?editorSchema.nodeFromJSON(exportContent).textBetween(0,editorSchema.nodeFromJSON(exportContent).content.size,'\n'):scope==="all"&&tabbed?contentToText(exportContent):current.getText({ blockSeparator: "\n" }), "text/plain;charset=utf-8");
    else {
      if(fileBusy)return;
      setFileBusy(true);setFileError('');
      try{
        const template=document.createElement('template');if(logical||scope==='all'&&tabbed)template.content.append(DOMSerializer.fromSchema(editorSchema).serializeFragment(editorSchema.nodeFromJSON(exportContent).content));else template.innerHTML=current.getHTML();
        let total=0;
        if(format==='epub'){const {checkEpubContent}=await import('@/lib/epub-file');checkEpubContent(exportContent);}
        for(const img of template.content.querySelectorAll<HTMLImageElement>('img[data-image-edit]')){
          const attrs={...JSON.parse(img.dataset.imageEdit??'{}'),src:img.dataset.assetId?null:img.getAttribute('src'),assetId:img.dataset.assetId,assetDocumentId:img.dataset.assetDocumentId,assetPending:img.dataset.assetPending==='true'?true:null};
          const blob=await renderImageBlob(await loadImageBytes(attrs,user.id),attrs);
          total+=blob.size;if(total>32*1024*1024)throw new Error('Tổng ảnh xuất HTML vượt 32 MB.');
          img.src=await blobDataUrl(blob);img.removeAttribute('data-asset-id');img.removeAttribute('data-asset-document-id');img.removeAttribute('data-image-edit');img.removeAttribute('data-asset-pending');
          if(img.dataset.caption){const figure=document.createElement('figure'),caption=document.createElement('figcaption');figure.style.margin='0';caption.textContent=img.dataset.caption;caption.style.textAlign=img.dataset.alignment==='left'?'left':img.dataset.alignment==='right'?'right':'center';img.replaceWith(figure);figure.append(img,caption);img.removeAttribute('data-caption');}
        }
        const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${title.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</title><style>:is(p,h1,h2,h3,h4,h5,h6):has(>img[data-image-layout="wrap"]){display:flow-root}:is(p,h1,h2,h3,h4,h5,h6):has(>img:is([data-image-layout="front"],[data-image-layout="behind"])){position:relative;isolation:isolate}.document-column-region>[data-column-break]+*{break-before:column}</style></head><body>${template.innerHTML}</body></html>`;
        if(format==="htmlzip"){const {zipHtml}=await import("@/lib/interchange-files");const blob=await zipHtml(html);downloadFile(safeName+".zip",blob,blob.type);}
        else if(format==="epub"){const {exportEpub}=await import("@/lib/epub-file");const blob=await exportEpub(template.innerHTML,title);downloadFile(safeName+".epub",blob,blob.type);}
        else downloadFile(safeName+".html",html,"text/html;charset=utf-8");
      }catch(error){setFileError(error instanceof Error?error.message:'Không xuất được HTML.');}
      finally{setFileBusy(false);}
    }
    setExportMenu(false);
  }
  const connectionLabel = status.connection === "online" ? "Đã kết nối máy chủ" : status.connection === "connecting" ? "Đang kết nối lại…" : status.connection === "error" ? "Kết nối gặp lỗi" : status.transport === "peer" ? "Cộng tác qua P2P" : "Ngoại tuyến";
  const serverLabel = synced ? "Đã lưu trên máy chủ" : status.connection === "online" ? "Đang lưu trên máy chủ…" : "Chưa xác nhận lưu trên máy chủ";
  return <div ref={workspaceRef} data-page-borders={borders} data-paragraph-marks={paragraphMarks||nonprinting} data-nonprinting={nonprinting} data-focus-mode={focus} data-aux-open={auxOpen} data-print-restricted={!allowed.print?'true':undefined} onCopyCapture={event=>{if(!allowed.copy&&event.target instanceof HTMLElement&&event.target.closest('.document-prose,.document-print-projection,.footnote-page-layer')){event.preventDefault();event.stopPropagation();}}} onCutCapture={event=>{if(!allowed.copy&&event.target instanceof HTMLElement&&event.target.closest('.document-prose')){event.preventDefault();event.stopPropagation();}}} className={`editor-layout docs-editor ${panelOpen ? 'has-inspector' : ''} ${panelOpen&&panel==='assistant'?'assistant-open':''} ${panelOpen && panel === 'review' ? 'with-review' : ''}`} onKeyDownCapture={event => {
    if((event.ctrlKey||event.metaKey)&&((!allowed.copy&&['c','x'].includes(event.key.toLowerCase())&&event.target instanceof HTMLElement&&event.target.closest('.document-prose'))||(!allowed.print&&event.key.toLowerCase()==='p'))){event.preventDefault();event.stopPropagation();return;}
    if(isIMEKey(event.nativeEvent,Boolean(activeEditor?.view.composing)))return;
    const command = customShortcut(event.nativeEvent,writing.value)??editorCommandForKey(event.nativeEvent);
    if (command && editable && event.target instanceof HTMLElement && event.target.closest('.document-prose') && !event.target.closest('.footnote-editor') && runEditorCommand(activeEditor, command)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }} onKeyDown={event => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented || isIMEKey(event.nativeEvent,Boolean(activeEditor?.view.composing))) return;
    if (!(event.target instanceof HTMLElement) || !event.target.closest('.document-prose') || event.target.closest('.footnote-editor')) return;
    const key = event.key.toLowerCase();
    if (key==='p'&&!event.altKey&&!event.shiftKey){event.preventDefault();void printEditorDocument(activeEditor,allowed.print,setFileError);return;}
    if(event.altKey&&event.shiftKey&&['e','s','v'].includes(key)){
      event.preventDefault();
      if(suggestion.busy)return;
      if(key==='v'||(key==='e'&&canEdit)||(key==='s'&&canSuggest))void suggestion.changeMode(key==='v'?'viewing':key==='e'?'editing':'suggesting');
      return;
    }
    if (key === 'o' && !event.altKey && !event.shiftKey) { event.preventDefault(); setFileAction('open'); }
    if (key === 'h' && !event.altKey && !event.shiftKey) { event.preventDefault(); toolbarAction('Tìm và thay thế'); }
    if (key === 'f' && !event.altKey && !event.shiftKey) { event.preventDefault(); toolbarAction('Tìm và thay thế'); }
    if (key === 'k' && !event.altKey && !event.shiftKey && editable) { event.preventDefault(); toolbarAction('Chèn liên kết'); }
    if (key === 'c' && event.shiftKey && !event.altKey) { event.preventDefault(); openWords(); }
    if (key === 'm' && event.altKey && !event.shiftKey) { event.preventDefault(); openReview('comments'); }
  }}>
    <section className={`editor-main ${outline ? 'outline-visible' : ''}`}>
      <DocumentMenus auxiliaryTools={{open:auxOpen,toggle:()=>setAuxOpen(v=>!v)}} viewTools={{borders,paragraphMarks,nonprinting,fullscreen,toolbarHidden,focus,toggle:toggleView}} onTabs={tabbed?()=>{setAuxOpen(true);requestAnimationFrame(()=>workspaceRef.current?.querySelector<HTMLElement>('.document-pane-controls')?.scrollIntoView({block:'nearest'}));}:canDestructTabs&&synced&&suggestion.mode==='editing'?()=>void tabAction({action:'enable'}).catch(e=>setFileError(e instanceof Error?e.message:'Không bật được tab.')):undefined} onStyle={kind=>{if(editable&&activeEditor?.isEditable)activeEditor.view.dom.dispatchEvent(new CustomEvent('converge-named-style',{detail:kind}));}} onAI={suggestion.mode!=='suggesting'?()=>openAssistant():undefined} onOffline={()=>openPanel('sync')} onPublish={effectiveRole==='owner'?onShare:undefined} onCompare={allowed.copy&&!tabbed&&suggestion.mode==='editing'?()=>setShowComparison(true):undefined} onAttachments={()=>setShowAttachments(true)} onExtensions={()=>setShowExtensions(true)} onEmail={effectiveRole==='owner'&&!grantExpired&&suggestion.mode==='editing'?()=>setShowEmail(true):undefined} editor={activeEditor} allowDownload={allowed.download} allowPrint={allowed.print} allowCopy={allowed.copy} onCommandError={setFileError} onFileAction={action=>{if(action!=='copy'||allowed.copy)setFileAction(action);}} onShare={onShare} onRename={onRename} canEdit={canEdit && !suggestion.busy} canSuggest={canSuggest&&!suggestion.busy} canEditLayout={canEditLayout} outline={outline} ruler={ruler} paged={paged} zoom={zoom} mode={suggestion.mode==='suggesting'&&canSuggest?'suggesting':canEdit?suggestion.mode:'viewing'} onOutline={() => setOutline(value => !value)} onRuler={() => setRuler(value => !value)} onPaged={() => changePageView(!paged)} onZoom={setZoom} onMode={mode => { if(tabbed&&mode==='suggesting'){setFileError('Chưa hỗ trợ đề xuất trong tab.');return;}void suggestion.changeMode(mode); }} onReview={openReview} onExport={exportFile} onExportReview={kind=>void exportReviewWord(kind)} onFind={() => toolbarAction('Tìm và thay thế')} onLink={() => toolbarAction('Chèn liên kết')} onReferences={setReferenceAction} onWords={openWords} onSymbols={() => { if (editable) setShowSymbols(true); }} onPageSetup={() => setShowPageSetup(true)} onSectionSetup={() => { if (editable && activeEditor) setSectionTarget(sectionAtSelection(activeEditor)); }} onScopedGeometry={() => { if (canEditLayout && activeEditor) setShowScopedGeometry(true); }} onParagraphSetup={() => { if (editable) setShowParagraphSetup(true); }} onImage={() => { if (editable) setShowImageSetup(true); }} imageOnline={status.connection==='online'} onImageSource={source=>{if(editable){setImageSourceMode(source);setShowImageSetup(true);}}} onImportWord={() => { if (editable) setExtra("word"); }} onImportWordReview={()=>{if(editable&&suggestion.mode==="editing")setExtra("wordReview");}} onImportText={() => {if(editable)setExtra("textFile");}} onHeaderFooter={() => setExtra("header")} onWatermark={()=>{if(canEditLayout)setWatermarkDraft({base:pageLayout,text:pageLayout.pdfWatermark??''});}} onCitations={()=>{if(editable&&suggestion.mode==='editing')setShowCitations(true);}} onTasks={()=>activeEditor?.view.dom.dispatchEvent(new CustomEvent('converge-smart-content',{detail:'tasks'}))} onSmartContent={kind=>{if(editable&&activeEditor?.isEditable)activeEditor.view.dom.dispatchEvent(new CustomEvent('converge-smart-content',{detail:kind}));}} onToc={() => { if (editable) setExtra("toc"); }} onEquation={() => { if (editable) setExtra("equation"); }} onDrawing={() => { if(editable)setVisualKind("drawing"); }} onChart={() => { if(editable)setVisualKind("chart"); }} onFormatPainter={painter.capture} onFormatPainterRepeated={painter.captureRepeated} onRegionSuggestion={suggestRegion} spellcheck={spellcheck} onSpellcheck={() => setSpellcheck(v => !v)} onLanguage={()=>setShowLanguage(v=>!v)} onWritingPreferences={()=>setShowWriting(true)} onVoiceTyping={()=>setShowVoice(true)} onMarkdownInsert={()=>setShowMarkdown(true)} onDictionary={()=>setShowDictionary(true)} onTranslation={()=>setShowTranslation(true)}>
        <div className="editor-controls-right">
          <div className="editor-review-shortcuts" role="group" aria-label="Công cụ cộng tác">
            <button type="button" className="icon-button" aria-label="Mở bình luận" title={tabbed?"Bình luận theo vùng chưa hỗ trợ nhiều tab":"Bình luận"} aria-pressed={panelOpen&&panel==='review'&&reviewTab==='comments'} onClick={()=>openReview('comments')}><MessageSquare size={17}/></button>
            <button type="button" className="icon-button" aria-label="Mở lịch sử phiên bản" title="Lịch sử phiên bản" aria-pressed={panelOpen&&panel==='review'&&reviewTab==='history'} onClick={()=>openReview('history')}><History size={17}/></button>
            <button type="button" className="icon-button" aria-label="Mở bảng đồng bộ" title="Trạng thái đồng bộ" aria-pressed={panelOpen&&panel==='sync'} onClick={event=>openPanel('sync',event.currentTarget)}><PanelRightOpen size={17}/></button>
          </div>
          <button type="button" className="button ghost small editor-ai-launch" aria-label="Mở trợ lý AI" title="Converge AI" aria-expanded={panelOpen&&panel==="assistant"} disabled={suggestion.mode==="suggesting"} onMouseDown={event=>event.preventDefault()} onClick={()=>panelOpen&&panel==="assistant"?closePanel():openAssistant()}><Sparkles size={16}/><span>AI</span></button>
          {!canEdit && <span className="badge">Chỉ xem</span>}
          <div className="export-wrapper"><button disabled={!allowed.download} ref={exportTriggerRef} className="button ghost small" onClick={() => setExportMenu(value => !value)} aria-expanded={exportMenu}><Download size={15} />Xuất</button>{exportMenu && <div ref={exportRef} popover="manual" className="export-menu"><button onClick={() => exportFile('txt')}>Văn bản thuần (.txt)</button><button onClick={() => exportFile('html')}>Trang HTML (.html)</button><button disabled={fileBusy} onClick={() => void exportFile("docx")}>Microsoft Word (.docx)</button><button disabled={fileBusy} onClick={()=>void exportFile("htmlzip")}>ZIP HTML (.zip)</button><button disabled={fileBusy} onClick={()=>void exportFile("md")}>Markdown (.md)</button><button disabled={fileBusy} onClick={()=>void exportFile("rtf")}>Rich Text (.rtf)</button><button disabled={fileBusy} onClick={()=>void exportFile("epub")}>EPUB (.epub)</button><button disabled={fileBusy} onClick={()=>void exportFile("odt")}>OpenDocument (.odt)</button></div>}</div>
        </div>
      </DocumentMenus>
      <div className="editor-controls" ref={controlsRef} style={toolbarHidden||focus?{display:'none'}:undefined}>

        <EditorToolbar editor={activeEditor} userId={user.id} documentStyles={pageLayout.paragraphStyles??''} onDocumentStyles={canEditLayout?setDocumentStyles:undefined} disabled={!editable} reorderAllowed={process.env.NEXT_PUBLIC_TEST_TABLE_ORDER!=='1' && synced && suggestion.mode==='editing' && members.every(member=>member.userId===user.id||(member.role==='viewer'||member.role==='commenter'))} experimentalOrderDoc={process.env.NEXT_PUBLIC_TEST_TABLE_ORDER==='1' && !tabbed && editable && suggestion.mode==='editing' ? session.doc : undefined} />

      </div>
      <div className="editor-secondary-tools">
      <DocumentPaneControls panes={tabs.panes.map(p=>p.attrs)} active={tabs.active?.attrs} onSelect={id=>{tabs.select(id);setSectionTarget(undefined);setReferenceAction(null);setExtra(null);}} onAction={tabAction} canEdit={canEdit&&suggestion.mode==='editing'} canDestruct={canDestructTabs} synced={synced} onExport={format=>void exportFile(format,'all')} allowDownload={allowed.download}/>
      <SmartContentPanel editor={activeEditor} members={members} editable={editable} userId={user.id} documentId={session.documentId} branchId={branchId} allowCopy={allowed.copy}/>
      <LanguageTools editor={activeEditor} userId={user.id} documentId={session.documentId} editable={editable} canChangeLanguage={canEdit&&suggestion.mode==='editing'} online={status.connection==='online'} open={showLanguage} onClose={()=>setShowLanguage(false)}/>
      </div>
      <div className="editor-feedback" role="region" aria-label="Thông báo và bản nháp" tabIndex={0}>
      {grantExpired && <div className="editor-notice"><Notice>Quyền truy cập đã hết hạn. Bản cục bộ chưa gửi vẫn được giữ trên thiết bị.</Notice></div>}
      {following.target&&<div className="editor-notice" role="status">Đang theo dõi {members.find(m=>m.userId===following.target)?.name??'người cộng tác'}{following.waiting?' · Chờ vị trí con trỏ':''} <button type="button" className="button secondary small" onClick={following.stop}>Dừng theo dõi</button></div>}
      {fileError && <div className="editor-notice"><Notice>{fileError}</Notice><button className="text-button" onClick={() => setFileError("")}>Đóng</button></div>}
      {fileCompatibility && <div className="editor-notice" role="status" aria-label="Giới hạn tương thích tệp">{fileCompatibility} <button className="text-button" onClick={()=>setFileCompatibility("")}>Đóng</button></div>}
      {painter.armed && <div className="editor-notice" role="status">Đã sao chép định dạng. Bôi đen vùng đích để áp dụng. <button className="text-button" onClick={painter.cancel}>Hủy</button></div>}
      {(status.error || suggestion.error) && <div className="editor-notice"><Notice>{suggestion.error || status.error}</Notice></div>}
      <RecoveryReview session={session} branchId={branchId} editor={tabbed?null:editor} canEdit={canEdit} saved={status.connection === 'online' && status.server === 'saved' && status.pendingUpdates === 0} />
      {suggestion.mode === 'suggesting' && <div className="suggestion-banner">
        <div role="status">
          <strong>Đề xuất chỉnh sửa</strong>
          <small>{suggestion.busy ? 'Đang gửi…' : !synced ? 'Bản nháp trên thiết bị. Chờ đồng bộ để gửi.'
            : suggestion.hasChanges ? 'Có thay đổi chưa gửi. Bản gốc chỉ cập nhật sau khi duyệt.'
            : 'Sửa trực tiếp trên tài liệu để tạo đề xuất.'}</small>
        </div>
        <button className="button secondary small" disabled={suggestion.busy}
          onClick={() => suggestion.hasChanges ? setConfirmDiscard(true) : suggestion.discard()}>Hủy bản nháp</button>
        <button className="button secondary small" aria-expanded={showSuggestionOptions} disabled={suggestion.busy}
          onClick={() => setShowSuggestionOptions(value => !value)}>Tùy chọn</button>
        <button className="button primary small" disabled={!canSendSuggestion}
          onClick={() => void sendSuggestion()}>Gửi đề xuất</button>
        {showSuggestionOptions && <section className="suggestion-options">
          <label>Tên đề xuất
            <input ref={suggestionTitle} name="title" aria-invalid={!!suggestion.titleError}
              aria-describedby={suggestion.titleError ? `suggestion-title-error-${branchId}` : undefined}
              value={suggestion.draft?.title ?? ''} disabled={suggestion.busy}
              onChange={event => suggestion.setTitle(event.target.value)} />
            <FieldError id={`suggestion-title-error-${branchId}`} message={suggestion.titleError} />
          </label>
          <button className="button secondary small" disabled={!canSendSuggestion}
            onClick={() => void sendSuggestion(true)}>Gửi riêng từng vùng</button>
          <span>Mỗi vùng thay đổi sẽ được duyệt riêng.</span>
        </section>}
      </div>}
      </div>
      <div className="editor-canvas-row">
        <DocumentOutline editor={activeEditor} open={outline&&!focus} onClose={() => setOutline(false)} />
        <div className="editor-canvas-column">
          {ruler && paged && !focus && <DocumentRuler zoom={zoom} layout={pageLayout} editor={activeEditor} writable={editable} canEditLayout={canEditLayout} ydoc={session.doc} paperRef={paperRef} frames={frames} />}
          <div className="document-paper-wrap" role="region" aria-label="Vùng cuộn tài liệu" tabIndex={0} style={{ '--document-zoom': zoom / 100, '--page-color': pageLayout.color, '--preview-stage-width': presentation.width + 'px', '--pageless-width': textWidth === 'narrow' ? '620px' : textWidth === 'wide' ? 'none' : '880px', '--paper-width': dimensions.width + 'mm', '--paper-height': dimensions.height + 'mm', '--paper-top': pageLayout.top + 'mm', '--paper-bottom': pageLayout.bottom + 'mm', '--paper-left': pageLayout.left + 'mm', '--paper-right': pageLayout.right + 'mm' } as React.CSSProperties}>
            <div className={`document-paper ${suggestion.mode === 'suggesting' ? 'suggestion-paper' : ''}`} data-paged={paged} data-page-count={paged ? pageCount : undefined} ref={paperRef}>

              {paged && <div className="document-sheet-layer" aria-hidden="true">{frames.map((frame, index) =>
                <div className="document-sheet" data-page-number={index + 1} key={index} style={{ top: frame.top, height: frame.height, width: frame.width }}>{pageLayout.pdfWatermark&&<WatermarkPreview raw={pageLayout.pdfWatermark} frame={frame}/>}</div>
              )}</div>}
              {!tabbed&&suggestion.mode !== 'suggesting' && <RemotePointers editor={editor} session={session} host={paperRef} />}
              {paged && (firstDisplay.header || firstDisplay.headerDesign?.runs.some(r=>r.field) || firstDisplay.headerDesign?.logo || firstDisplay.position === 'header' && firstDisplay.label) && <div className="document-header-preview" style={{justifyContent:firstDisplay.position==='header'&&firstDisplay.label?firstDisplay.align:firstDisplay.headerDesign?.align??'center',alignItems:'start',alignContent:'start',paddingTop:runningOffset(firstDisplay.headerDistance,pageLayout.top)+'mm'}}><RunningRegionView plain={firstDisplay.header} design={firstDisplay.headerDesign} label={firstDisplay.position==='header'?firstDisplay.label:''} number={firstRunning?.number??1} total={pageCount}/></div>}
              <EditorContent editor={activeEditor} />
              {paged && <FootnoteLayer editor={activeEditor} frames={frames} pages={runningPages}/>}
              <div className="document-print-projection" ref={printContent} />
              {paged && (lastDisplay.footer || lastDisplay.footerDesign?.runs.some(r=>r.field) || lastDisplay.footerDesign?.logo || lastDisplay.position==='footer'&&lastDisplay.label) && <div className="document-footer-preview" style={{justifyContent:lastDisplay.position==='footer'&&lastDisplay.label?lastDisplay.align:lastDisplay.footerDesign?.align??'center',alignItems:'end',paddingBottom:runningOffset(lastDisplay.footerDistance,(frames.at(-1)?.paddingBottom??pageLayout.bottom*96/25.4)*25.4/96)+'mm'}}><RunningRegionView plain={lastDisplay.footer} design={lastDisplay.footerDesign} label={lastDisplay.position==='footer'?lastDisplay.label:''} number={finalRunning?.number??pageCount} total={pageCount}/></div>}
              {paged && <RunningPageEditor editor={activeEditor} layout={pageLayout} frames={frames} pages={runningPages} writable={canEditLayout} onLayout={setPageLayout} onError={setFileError}/>}
              <EditorContextMenu onAI={tabbed||suggestion.mode==='suggesting'?undefined:openAssistant} editor={activeEditor} allowCopy={allowed.copy} onCommandError={setFileError} writable={editable} onComment={() => openReview("comments")} onImage={() => setShowImageSetup(true)} onEquation={() => setExtra("equation")} onDrawing={() => setVisualKind("drawing")} onChart={() => setVisualKind("chart")} onLink={() => toolbarAction('Chèn liên kết')} onPaint={painter.capture} onSuggest={suggestRegion} canSuggest={suggestion.mode !== 'suggesting' && canSuggest} />
            </div>
          </div>
        </div>
      </div>
      <div className="editor-footer"><span>{(suggestion.mode === 'suggesting' ? activeEditor?.getText().trim().split(/\s+/).filter(Boolean).length ?? 0 : wordCount).toLocaleString('vi-VN')} từ</span>{paged && <span aria-label="Tổng số trang">{pageCount} trang</span>}{!paged && <label className="pageless-width">Chiều rộng nội dung <select aria-label="Chiều rộng nội dung" value={textWidth} onChange={event => { setTextWidth(event.target.value); savePagePreference(widthKey, event.target.value); }}><option value="narrow">Hẹp</option><option value="medium">Vừa</option><option value="wide">Rộng</option></select></label>}<span className="footer-local-status" data-healthy={status.local==="saved"&&suggestion.mode!=="suggesting"}><i className={`status-dot ${status.local === 'saved' ? 'green' : 'orange'}`} />{suggestion.mode === 'suggesting' ? 'Bản nháp đề xuất trên thiết bị' : status.local === 'saved' ? 'Đã lưu trên thiết bị' : status.local === 'error' ? 'Lưu trên thiết bị gặp lỗi' : 'Đang lưu trên thiết bị…'}</span><span className={`footer-network-status ${status.connection === 'online' ? 'connected' : 'interrupted'}`} title={connectionLabel}>{status.connection === 'online' ? <Wifi size={13} /> : <WifiOff size={13} />}{connectionLabel}</span><span className="footer-server-status" role="status" aria-live="polite" aria-atomic="true" title={connectionLabel}>{synced ? <Cloud size={13} /> : <CloudOff size={13} />}{serverLabel}{status.pendingUpdates > 0 && <small> · {status.pendingUpdates} đang chờ</small>}</span><span className="editor-chat-slot" ref={setChatLauncherHost}/></div>
    </section>
    {panelOpen && compactPanel && <button className="chat-backdrop" aria-label="Đóng bảng cộng tác" tabIndex={-1} onClick={closePanel} />}
    {panelOpen && <aside id="collaboration-panel" ref={inspectorRef} tabIndex={-1} role={compactPanel ? 'dialog' : undefined} aria-modal={compactPanel || undefined} aria-label={panel === 'assistant' ? 'Bảng trợ lý AI' : panel === 'review' ? 'Công cụ tài liệu' : 'Bảng đồng bộ'} className={`inspector collaboration-inspector panel-open ${panel === 'review' ? 'review-active' : ''}`}>
      {panel === 'assistant' ? <AssistantPanel readOnlyTabs={tabbed} userId={user.id} documentId={session.documentId} branchId={branchId} online={status.connection==='online'} canEdit={!tabbed&&canEdit&&suggestion.mode==='editing'} getContext={assistantContext} onNavigateCitation={navigateAssistant} onApply={applyAssistant} onUndo={()=>assistantUndo('undo')} onRedo={()=>assistantUndo('redo')} canUndo={!tabbed&&assistantHistory?.canUndo} canRedo={!tabbed&&assistantHistory?.canRedo} onClose={closePanel} initialRequest={assistantRequest.text} initialTask={assistantRequest.task} requestKey={assistantRequest.key}/> : panel === 'review' ? <DocumentReviewPanel branchTools={showBranchTools && branchTools} documentId={session.documentId} branchId={branchId} user={user} members={members} role={status.role ?? documentRole} editor={tabbed||suggestion.mode === 'suggesting' ? null : editor} saved={synced} defaultTab={reviewTab} subscribeComments={session.subscribeComments} suggestionDraft={{canStart:canSuggest,active:suggestion.mode==='suggesting',hasDraft:!!suggestion.draft,busy:suggestion.busy,onStart:()=>void startSuggestionFromPanel(),refreshKey:suggestionRefresh}} onClose={closePanel} /> : <>
        <header className="inspector-tabs compact-inspector-heading"><div><PanelRightOpen size={18} /><h2>Đồng bộ tài liệu</h2></div><button className="icon-button" aria-label="Đóng bảng cộng tác" onClick={closePanel}><X size={18} /></button></header>
        <><section className="inspector-section"><h4>Trạng thái đồng bộ</h4><div className="sync-detail"><span className={status.connection === "online" ? "sync-icon online" : "sync-icon"}>{status.connection === "online" ? <Wifi size={16} /> : <WifiOff size={16} />}</span><div><strong>{connectionLabel}</strong><small>{status.transport === "websocket" ? "Trao đổi qua máy chủ" : status.transport === "peer" ? "Trao đổi với máy cộng tác" : "Chỉnh sửa trên thiết bị này"}</small></div></div><div className="sync-detail"><span className="sync-icon"><Laptop size={16} /></span><div><strong>{status.local === "saved" ? "Đã lưu cục bộ" : status.local === "error" ? "Lưu cục bộ gặp lỗi" : "Đang lưu cục bộ"}</strong><small>Bản sao trong trình duyệt này</small></div></div><div className="sync-detail"><span className={`sync-icon ${status.server === "saved" ? "online" : ""}`}>{status.server === "saved" ? <Cloud size={16} /> : <CloudOff size={16} />}</span><div><strong>{serverLabel}</strong><small>{status.pendingUpdates ? `${status.pendingUpdates} cập nhật đang chờ xác nhận` : "Xác nhận sau khi lưu bền vững"}</small></div></div><button className="text-button connection-toggle" onClick={() => status.connection === "online" || status.connection === "connecting" ? session.disconnect() : session.connect()}>{status.connection === "online" || status.connection === "connecting" ? <><WifiOff size={14} />Tạm ngắt đồng bộ</> : <><RefreshCw size={14} />Kết nối lại</>}</button></section><section className="inspector-section"><h4>Chế độ gửi cập nhật</h4><select className="mode-select" aria-label="Chế độ gửi cập nhật" value={status.mode} onChange={event => {
          const mode = event.target.value;
          if (mode === "immediate" || mode === "fixed" || mode === "adaptive") session.setMode(mode);
        }}><option value="adaptive">Thích ứng</option><option value="immediate">Gửi ngay</option><option value="fixed">Gom theo khoảng cố định</option></select><p className="inspector-description">Nội dung được chỉnh sửa tại thiết bị ngay. Chế độ này điều chỉnh thời điểm gửi qua mạng.</p>{status.rtt !== null && <div className="metric-line"><span>Thời gian phản hồi</span><strong>{Math.round(status.rtt)} ms</strong></div>}<div className="metric-line"><span>Kết nối ngang hàng</span><strong>{status.peerConnections}</strong></div>{status.transport==="websocket" && status.peers.length>0 && status.peerConnections===0 && <p className="inspector-description">{status.peerConnectionFailed ? "Không thiết lập được WebRTC. " : ""}Bạn đang đồng bộ qua máy chủ. Nếu mất kết nối, các chỉnh sửa mới sẽ được lưu trên thiết bị và gửi khi kết nối lại.</p>}<div className="metric-line"><span>Đã gửi trong phiên</span><strong>{(status.bytesSent / 1024).toFixed(1)} KB</strong></div><div className="metric-line"><span>Đã nhận trong phiên</span><strong>{(status.bytesReceived / 1024).toFixed(1)} KB</strong></div></section></>
        <RtcRouteDiagnostic key={branchId} session={session}/>
      </>}
    </aside>}
    <FloatingChat launcherHost={chatLauncherHost} ref={floatingChatRef} documentId={session.documentId} session={session} user={user} onOpenChange={open => { if (open) { setPresenceOpen(false); if (compactPanel||panel==="assistant") closePanel(); } }} />
    {presenceHost && createPortal(<CollaboratorPresence session={session} branchId={branchId} user={user} members={members} open={presenceOpen} onOpenChange={changePresenceOpen} onFollow={id=>following.follow(id)} onMessage={peerId => { setPresenceOpen(false); if (compactPanel) closePanel(); floatingChatRef.current?.openConversation(peerId); }} onShare={() => { setPresenceOpen(false); onShare?.(); }} />, presenceHost)}
    <style media="screen">{presentation.screen}</style>
    <style media="print">{printLayoutsCSS(presentation.printLayouts)}{presentation.print}{!allowed.print?"html body .document-workspace .editor-layout[data-print-restricted=true],html body .document-workspace .editor-layout[data-print-restricted=true] *{display:none!important;visibility:hidden!important}":""}</style>
    {fileAction && <DocumentFileDialog key={fileAction} action={fileAction} documentId={session.documentId} branchId={branchId} title={title} userId={user.id} saved={synced} onClose={() => setFileAction(null)} />}
    {visualKind && activeEditor && editable && <VisualObjectEditor key={visualKind} kind={visualKind} editor={activeEditor} onClose={()=>setVisualKind(null)}/>}
    {showCitations&&activeEditor&&<CitationManager editor={activeEditor} canExport={allowed.download} writable={editable&&suggestion.mode==="editing"} onClose={()=>setShowCitations(false)}/>}
    {extra && <DocumentExtras kind={extra} editor={activeEditor} writable={extra === 'header' ? canEditLayout : editable} layoutWritable={canEditLayout} layout={pageLayout} onLayout={setPageLayout} onClose={() => setExtra(null)} />}
    {watermarkDraft&&canEditLayout&&<WatermarkDialog base={watermarkDraft.base} onApply={setPageLayout} onClose={()=>setWatermarkDraft(null)}/>}
    {showPageSetup && canEditLayout && <PageSetup userId={user.id} layout={pageLayout} legacyKey={`converge:page:${user.id}:${session.documentId}:${branchId}`} onApply={(next, base) => { const applied = setPageLayout(next, base); if (applied && (next.paged !== base.paged || pageView !== null)) changePageView(null); return applied; }} onClose={() => setShowPageSetup(false)} />}
    {showScopedGeometry && activeEditor && canEditLayout && <ScopedGeometrySetup editor={activeEditor} doc={session.doc} onClose={() => setShowScopedGeometry(false)} />}
    {sectionTarget && activeEditor && editable && <SectionSetup editor={activeEditor} target={sectionTarget} layout={previousSectionLayout} onClose={() => setSectionTarget(undefined)} />}
    {referenceAction === 'bookmarkManager' && activeEditor && <BookmarkManager editor={activeEditor} branchId={branchId} writable={editable} onClose={() => setReferenceAction(null)} />}
    {referenceAction && referenceAction !== 'bookmarkManager' && activeEditor && editable && <DocumentReferences action={referenceAction} editor={activeEditor} onClose={() => setReferenceAction(null)} />}
    {showParagraphSetup && activeEditor && editable && <ParagraphSetup editor={activeEditor} onClose={() => setShowParagraphSetup(false)} />}
    {showImageSetup && activeEditor && editable && <ImageSetup initialSource={imageSourceMode} editor={activeEditor} documentId={session.documentId} userId={user.id} allowPending={suggestion.mode!=='suggesting'} paged={paged} pageCount={pageCount} online={status.connection==='online'} onClose={() => {setShowImageSetup(false);setImageSourceMode(undefined);}} />}
    {showWriting&&<WritingPreferences value={writing.value} onSave={writing.save} onClose={()=>setShowWriting(false)}/>}
    {showVoice&&<VoiceTyping documentId={session.documentId} branchId={branchId} editor={activeEditor} editable={editable} onClose={()=>setShowVoice(false)}/>}
    {showAttachments&&<DocumentAttachments documentId={session.documentId} writable={editable&&suggestion.mode==='editing'} allowDownload={allowed.download} onClose={()=>setShowAttachments(false)}/>}
    {showEmail&&<DocumentEmail documentId={session.documentId} branchId={branchId} saved={synced&&suggestion.mode==='editing'} allowed={effectiveRole==='owner'&&!grantExpired} onClose={()=>setShowEmail(false)}/>}
    {showExtensions&&<DocumentExtensions editor={activeEditor} writable={editable&&!tabbed&&suggestion.mode==='editing'} onClose={()=>setShowExtensions(false)}/>}
    {showComparison&&<DocumentComparison documentId={session.documentId} branchId={branchId} saved={synced&&suggestion.mode==='editing'} allowed={allowed.copy} onClose={()=>setShowComparison(false)}/>}
    {showTranslation&&<TranslationDialog documentId={session.documentId} branchId={branchId} saved={synced&&suggestion.mode!=='suggesting'} allowed={allowed.copy} onClose={()=>setShowTranslation(false)}/>}
    {showDictionary&&<DictionaryLookup editor={activeEditor} onClose={()=>setShowDictionary(false)}/>}
    {showMarkdown&&<MarkdownInsert editor={activeEditor} editable={editable} onClose={()=>setShowMarkdown(false)}/>}
    {confirmDiscard && <Modal title="Hủy bản nháp đề xuất?" onClose={() => setConfirmDiscard(false)}>
      <p>Các thay đổi chưa gửi trong bản nháp sẽ bị xóa.</p>
      <div className="suggestion-discard-actions">
        <button className="button secondary" onClick={() => setConfirmDiscard(false)}>Tiếp tục sửa</button>
        <button className="button primary" onClick={suggestion.discard}>Hủy bản nháp</button>
      </div>
    </Modal>}
    {showWords && <Modal title="Số từ và ký tự" subtitle={statistics.selected ? 'Vùng văn bản đã chọn' : 'Toàn bộ tài liệu'} onClose={() => setShowWords(false)}><dl className="word-statistics"><div><dt>Số từ</dt><dd>{statistics.words}</dd></div><div><dt>Ký tự (có khoảng trắng)</dt><dd>{statistics.characters}</dd></div><div><dt>Ký tự (không khoảng trắng)</dt><dd>{statistics.withoutSpaces}</dd></div>{!statistics.selected&&<div><dt>{tabbed?'Số trang tab hiện tại':'Số trang'}</dt><dd>{paged?pageCount:'Không phân trang'}</dd></div>}</dl>{statistics.tabs.length>0&&<section aria-label="Thống kê theo tab"><h3>Thống kê theo tab</h3>{statistics.tabs.map(t=><p key={t.id}><strong>{t.title}</strong> · {t.words} từ · {t.characters} ký tự</p>)}</section>}</Modal>}
    {showSymbols && <Modal title="Ký tự đặc biệt" subtitle="Chọn ký tự để chèn tại vị trí con trỏ" onClose={() => setShowSymbols(false)}><div className="special-character-grid">{['©', '®', '™', '°', '±', '×', '÷', '≠', '≤', '≥', '∞', '√', 'π', '∑', 'µ', 'α', 'β', 'Ω', '→', '←', '↑', '↓', '✓', '★', '•', '…', '–', '—', '₫', '€', '£', '¥', '😀', '👍', '🎓', '📚', '✅', '⚠️', '💡', '📌'].map(symbol => <button type="button" key={symbol} disabled={!editable} aria-label={`Chèn ${symbol}`} onClick={() => insertSymbol(symbol)}>{symbol}</button>)}</div></Modal>}
  </div>;
}

function SessionGate({ session, branchId, user, title, documentRole, members, permissions, onSyncReadyChange, reviewRef, branchTools, presenceHost, onShare, onRename, onMembersRefresh }: { session: Session; branchId: string; user: User; title: string; documentRole: string; members: Member[]; onSyncReadyChange?: (ready: boolean) => void } & PresencePlacement) {
  const status = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const tabs=usePaneWorkspace(session.doc);
  const tabInstance=useRef({fragment:tabs.fragment,key:0});if(tabInstance.current.fragment!==tabs.fragment)tabInstance.current={fragment:tabs.fragment,key:tabInstance.current.key+1};
  const [ready, setReady] = useState(false);
  const [startupError, setStartupError] = useState("");
  useEffect(() => {
    let active = true;
    session.ready.then(() => { if (active) setReady(true); }).catch((error: unknown) => { if (active) setStartupError(error instanceof Error ? error.message : "Không mở được bản sao tài liệu."); });
    return () => { active = false; };
  }, [session]);
  if (ready) return <LiveEditor key={tabInstance.current.key} tabs={tabs} session={session} branchId={branchId} user={user} title={title} documentRole={documentRole} members={members} permissions={permissions} onSyncReadyChange={onSyncReadyChange} reviewRef={reviewRef} branchTools={branchTools} presenceHost={presenceHost} onShare={onShare} onRename={onRename} onMembersRefresh={onMembersRefresh} />;
  return <div className="editor-bootstrap">{(startupError || status.error) && <div className="editor-notice"><Notice>{startupError || status.error}</Notice></div>}<Loading label={status.connection === "offline" ? "Chưa có bản sao để mở khi ngoại tuyến." : "Đang mở bản sao tài liệu…"} />{(status.connection === "offline" || status.connection === "error") && <div className="bootstrap-retry"><button className="button secondary" onClick={() => session.connect()}><RefreshCw size={16} />Kết nối lại</button></div>}</div>;
}

export function CollaborativeEditor({ documentId, branchId, user, title, documentRole, members = [], permissions, onSyncReadyChange, reviewRef, branchTools, presenceHost, onShare, onRename, onMembersRefresh }: { documentId: string; branchId: string; user: User; title: string; documentRole: string; members?: Member[]; onSyncReadyChange?: (ready: boolean) => void } & PresencePlacement) {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let cancelled = false;
    const current = createCollaborationSession({ documentId, branchId, user, prepareAssets:(doc,signal)=>preparePendingAssets(doc,user.id,documentId,signal), mode: "adaptive", ...(process.env.NEXT_PUBLIC_TEST_TABLE_ORDER==='1'?{testOnlyExperimentalTableOrder:true as const}:{}), ...(process.env.NEXT_PUBLIC_SYNC_URL ? { syncUrl: process.env.NEXT_PUBLIC_SYNC_URL } : {}) });
    if (!cancelled) setSession(current);
    return () => { cancelled = true; setSession(null); void current.destroy(); };
  }, [documentId, branchId, user.id, user.name]);
  if (error) return <div className="editor-notice"><Notice>{error}</Notice></div>;
  if (!session) return <Loading label="Đang mở bản sao tài liệu…" />;
  return <SessionGate key={`${documentId}-${branchId}`} session={session} branchId={branchId} user={user} title={title} documentRole={documentRole} members={members} permissions={permissions} onSyncReadyChange={onSyncReadyChange} reviewRef={reviewRef} branchTools={branchTools} presenceHost={presenceHost} onShare={onShare} onRename={onRename} onMembersRefresh={onMembersRefresh} />;
}
