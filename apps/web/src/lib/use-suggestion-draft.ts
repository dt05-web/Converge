"use client";

import { useEffect, useRef, useState } from 'react';
import {normalizeOfficeClipboard} from './office-clipboard';
import { useEditor } from '@tiptap/react';
import {Node as TiptapNode} from '@tiptap/core';
import {draftTrackingPlugin,draftTrackingKey} from './suggestion-draft-tracking';
import { makeEditorExtensions, validateContent } from '@converge/shared';
import { textFieldError } from '@/components/field-validation';
import { ApiError, api, errorMessage, type RichContent } from './api';

type Draft = { baseRevision: number; content: RichContent; title: string; clientRequestId?: string; historicalBase?:boolean; baseContent?:RichContent; submissionMode?:'whole'|'separate' };
import { makeAssetEditorExtensions } from './asset-node-view';

export function useSuggestionDraft({ documentId, branchId, userId, canEdit, saved }: { documentId: string; branchId: string; userId: string; canEdit: boolean; saved: boolean }) {
  const [mode, setMode] = useState<'editing' | 'suggesting' | 'viewing'>('editing');
  const [hasChanges, setHasChanges] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [titleError, setTitleError] = useState('');
  const [, redraw] = useState(0);
  const metadata = useRef<Draft | null>(null);
  const confirmed=useRef<{key:string;revision:number;content:RichContent}|null>(null);
  const alive = useRef(false);
  const operation = useRef(0);
  const operationKind = useRef<'loading' | 'publishing' | null>(null);
  const key = `converge:suggestion:${userId}:${documentId}:${branchId}`;
  const persist = (value: Draft) => { try { sessionStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } };
  const editor = useEditor({
    immediatelyRender: false,
    // Suggestions are disabled in tabbed documents. Seed a normal document so
    // the union root schema cannot auto-create a pane with an invalid null ID.
    content:{type:'doc',content:[{type:'paragraph'}]},
    extensions: makeAssetEditorExtensions(userId,documentId,true).map(extension=>extension.name==='doc'?(extension as TiptapNode).extend({content:'(block | sectionBoundary)+'}):extension),
    editorProps: { transformPastedHTML:normalizeOfficeClipboard, attributes: { class: 'document-prose suggestion-prose',role:'textbox','aria-multiline':'true',tabindex:'0','aria-label': 'Bản nháp đề xuất' } },
    onUpdate: ({ editor }) => {
      if (!metadata.current) return;
      const content = editor.getJSON() as RichContent;
      const changed = JSON.stringify(content) !== JSON.stringify(metadata.current.content);
      metadata.current = { ...metadata.current, content, ...(changed ? { clientRequestId: undefined } : {}) };
      const base = draftTrackingKey.getState(editor.state)?.base;
      setHasChanges(!base || !base.eq(editor.state.doc));
      persist(metadata.current); redraw(value => value + 1);
    },
  }, [key]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; operation.current++; operationKind.current = null; };
  }, [key]);
  useEffect(() => {
    if (!editor || !canEdit) return;
    try {
      const raw = sessionStorage.getItem(key);
      if (!raw || raw.length > 4_000_000) return;
      const value = JSON.parse(raw) as Draft;
      if (!Number.isSafeInteger(value.baseRevision) || value.baseRevision < 0 || typeof value.title !== 'string') return;
      value.content = validateContent(value.content) as RichContent;
      if(value.baseContent)value.baseContent=validateContent(value.baseContent) as RichContent;
      if (value.clientRequestId !== undefined && (typeof value.clientRequestId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value.clientRequestId))) delete value.clientRequestId;
      // Earlier versions submitted this default when a saved, pending title was blank.
      if (value.clientRequestId && !value.title.trim()) value.title = 'Góp ý chỉnh sửa';
      metadata.current = value; setDraft(value); editor.chain().setContent(value.content, { emitUpdate: false }).setMeta('addToHistory', false).run(); setMode('suggesting');
    } catch { /* An invalid local draft does not replace the collaborative document. */ }
  }, [editor, key, canEdit]);
  useEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    editor.registerPlugin(draftTrackingPlugin());
    return ()=>{if(!editor.isDestroyed)editor.unregisterPlugin(draftTrackingKey);};
  },[editor]);
  useEffect(()=>{
    if(!editor||editor.isDestroyed||!draftTrackingKey.getState(editor.state))return;
    const base=draft?.baseContent;
    editor.view.dispatch(editor.state.tr.setMeta(draftTrackingKey,base?editor.schema.nodeFromJSON(base):null).setMeta('addToHistory',false));
    const original = draftTrackingKey.getState(editor.state)?.base;
    setHasChanges(!original || !original.eq(editor.state.doc));
  },[editor,draft?.baseContent]);
  useEffect(() => { editor?.setEditable(canEdit && mode === 'suggesting' && !busy); }, [editor, canEdit, mode, busy]);
  useEffect(() => {
    if (!canEdit) { operation.current++; operationKind.current = null; setBusy(false); }
  }, [canEdit]);
  useEffect(()=>{
    if(!canEdit){confirmed.current=null;return;}
    if(!saved)return;
    let active=true;
    const fetchBase=async()=>{try{const state=await api<{revision:number;content:RichContent}>(`/documents/${documentId}/branches/${branchId}/content`);if(active)confirmed.current={key,...state,content:validateContent(state.content) as RichContent};}catch{/* Never substitute local unsent content for a server base. */}};
    void fetchBase();const interval=setInterval(()=>void fetchBase(),15000);
    return ()=>{active=false;clearInterval(interval);};
  },[key,saved,canEdit,documentId,branchId]);
  async function changeMode(next: typeof mode, region?: {from:number;to:number;content:RichContent}) {
    if (operationKind.current === 'publishing') return;
    const run = ++operation.current;
    operationKind.current = null;
    setBusy(false);
    setError('');
    if (next !== 'suggesting') { setMode(next); return; }
    if (!canEdit || !editor) return;
    if (metadata.current) { if(region) {setError('Bạn đang có bản nháp đề xuất. Hãy gửi hoặc hủy bản nháp trước khi đề xuất một vùng mới.');return;} setMode(next); return true; }
    if(!saved){
      const state=confirmed.current;
      if(!state||state.key!==key){setError('Chưa có bản gốc được máy chủ xác nhận. Hãy kết nối lại để bắt đầu đề xuất.');return;}
      if(region&&JSON.stringify(validateContent(region.content))!==JSON.stringify(state.content)){setError('Vùng chọn khác bản gốc đã lưu. Hãy mở đề xuất trên bản máy chủ gần nhất.');return;}
      const value:Draft={baseRevision:state.revision,content:state.content,baseContent:state.content,title:'Góp ý chỉnh sửa',historicalBase:true};
      if(!persist(value)){setError('Không thể lưu bản nháp ngoại tuyến.');return;}
      metadata.current=value;editor.chain().setContent(value.content, { emitUpdate: false }).setMeta('addToHistory', false).run();setDraft(value);setMode(next);
      if(region)editor.commands.setTextSelection({from:region.from,to:region.to});
      return true;
    }
    operationKind.current = 'loading'; setBusy(true);
    try {
      const state = await api<{ revision: number; content: RichContent }>(`/documents/${documentId}/branches/${branchId}/content`);
      if (!alive.current || run !== operation.current || editor.isDestroyed) return;
      if (region && JSON.stringify(validateContent(region.content)) !== JSON.stringify(validateContent(state.content))) {setError('Nội dung trên máy chủ đã thay đổi. Chọn lại vùng văn bản rồi thử lại.');return;}
      const value:Draft = { baseRevision: state.revision, content: state.content,baseContent:state.content, title: 'Góp ý chỉnh sửa' };
      metadata.current = value;
      editor.chain().setContent(state.content, { emitUpdate: false }).setMeta('addToHistory', false).run(); setDraft(value); persist(value); setMode(next);
      if(region) editor.commands.setTextSelection({from:region.from,to:region.to});
      return true;
    } catch (error) { if (alive.current && run === operation.current) setError(errorMessage(error)); }
    finally { if (alive.current && run === operation.current) { operationKind.current = null; setBusy(false); } }
  }
  function setTitle(title: string) { if (!metadata.current || operationKind.current || title === metadata.current.title) return; setTitleError(''); metadata.current = { ...metadata.current, title, clientRequestId: undefined }; setDraft(metadata.current); persist(metadata.current); }
  function clearDraft() { metadata.current = null; setDraft(null); setMode('editing'); setTitleError(''); setError(''); try { sessionStorage.removeItem(key); } catch { /* memory state cleared */ } }
  function discard() { if (operationKind.current === 'publishing') return; operation.current++; operationKind.current = null; setBusy(false); clearDraft(); }
  async function publish(separate=false) {
    if (!metadata.current || !editor || !canEdit || operationKind.current) return false;
    if(!saved){setError('Bản nháp được giữ trên thiết bị. Kết nối lại và chờ đồng bộ trước khi gửi.');return false;}
    const title = metadata.current.title.trim();
    const validation = textFieldError(title, { label: 'tên đề xuất', max: 180 });
    setTitleError(validation);
    if (validation) return false;
    const run = ++operation.current;
    const content = editor.getJSON() as RichContent;
    const submissionMode=separate?'separate':'whole';
    if(metadata.current.clientRequestId&&(metadata.current.submissionMode??'whole')!==submissionMode){setError('Lần gửi trước chưa xác nhận. Hãy gửi lại bằng cùng chế độ để tránh tạo đề xuất trùng.');return false;}
    const unchanged = JSON.stringify(content) === JSON.stringify(metadata.current.content);
    metadata.current = { ...metadata.current, content, submissionMode,clientRequestId: (unchanged ? metadata.current.clientRequestId : undefined) ?? crypto.randomUUID() };
    // A committed response may be lost during reload. Persist this submission
    // identity before sending so retrying cannot create another proposal.
    if (!persist(metadata.current)) { setError('Không lưu được mốc gửi đề xuất trên thiết bị. Kiểm tra bộ nhớ hoặc quyền lưu trữ của trình duyệt rồi thử lại.'); return false; }
    const submission = { title, baseRevision: metadata.current.baseRevision, content: metadata.current.content, clientRequestId: metadata.current.clientRequestId, historicalBase:metadata.current.historicalBase };
    operationKind.current = 'publishing'; editor.setEditable(false); setBusy(true); setError('');
    try {
      await api(`/documents/${documentId}/branches/${branchId}/suggestions${separate?'/separate':''}`, { method: 'POST', body: JSON.stringify(submission) });
      if (!alive.current || run !== operation.current) return false;
      clearDraft(); return true;
    } catch (error) {
      if (alive.current && run === operation.current) {
        if (error instanceof ApiError && error.fieldErrors.title) setTitleError(error.fieldErrors.title);
        else setError(errorMessage(error));
      }
      return false;
    }
    finally { if (alive.current && run === operation.current) { operationKind.current = null; setBusy(false); } }
  }
  return { mode, changeMode, editor, draft, hasChanges, setTitle, titleError, publish, discard, busy, error };
}
