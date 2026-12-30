"use client";

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { decodeBase64, contentToText, type PageLayout } from '@converge/shared';
import { Plugin, PluginKey, TextSelection, NodeSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { absolutePositionToRelativePosition, relativePositionToAbsolutePosition, ySyncPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { Check, CheckCheck, ChevronLeft, Clock3, FileClock, GitCompareArrows, LoaderCircle, MessageSquare, Pencil, Plus, RefreshCw, Reply, RotateCcw, Save, TextQuote, Trash2, X } from 'lucide-react';
import { FieldError, textFieldError } from '@/components/field-validation';
import { ApiError, api, errorMessage, formatDate, type RichContent, type User, type Member } from '@/lib/api';
import { Notice } from './ui';
import { RichPreview } from './rich-preview';
import {VersionHistoryList,VersionHistoryActions,type HistoryVersion} from './version-history';
import './document-review.css';

export type ReviewTab = 'comments' | 'suggestions' | 'history';
type RelativeAnchor = string;
type CommentAnchor = { quote: string; from: number; to: number; relativeFrom?: RelativeAnchor; relativeTo?: RelativeAnchor; suggestionId?:string; objectRef?:string; objectType?:string };
type Author = { id: string; name: string };
type CommentReply = { id: string; body: string; author: Author; createdAt: string; editedAt: string | null };
export type CommentThread = { id: string; body: string; author: Author; createdAt: string; editedAt: string | null; resolved: boolean; assignedTo:string|null;taskDone:boolean; anchor: CommentAnchor | null; replies: CommentReply[] };
type ReviewNotice={id:string;kind:string;commentId:string;actorName:string;createdAt:string;readAt:string|null};
type CommentEvent={id:string;kind:string;actorId:string;actorName:string;createdAt:string;detail:Record<string,unknown>};
const activityLabel:Record<string,string>={created:'Tạo bình luận',edited:'Sửa bình luận',deleted:'Xóa bình luận','reply-created':'Trả lời','reply-edited':'Sửa phản hồi','reply-deleted':'Xóa phản hồi',reply:'Trả lời bình luận',mention:'Nhắc đến bạn',assigned:'Giao nhiệm vụ',resolved:'Giải quyết bình luận',reopened:'Mở lại bình luận','task-done':'Hoàn thành nhiệm vụ','task-reopened':'Mở lại nhiệm vụ'};
type SuggestionRegion = {anchor:string;baseIndex:number;currentIndex:number|null;before:RichContent;after:RichContent;stale:boolean;rebased?:boolean;current?:RichContent;resolvable?:boolean;conflict?:'missing-anchor'|'text'|'format'|'image'|'table'|'structure';kind:'insert'|'delete'|'replace'|'format'|'structure'};
type Suggestion = { structuralReview?:{before:RichContent[];current:RichContent[];after:RichContent[];safe:boolean;reason:'changed-span'|'missing-boundary'};regions?:SuggestionRegion[];applicable?:boolean;id: string; title: string; author: Author; status: 'open' | 'accepted' | 'rejected'; baseRevision: number; createdAt: string; base?: RichContent; proposed?: RichContent };
type Version = { id: string; name: string; revision: number; author: Author; createdAt: string; kind?: string; content?: RichContent; pageLayout?: PageLayout; experimentalOrder?:'ready'|'blocked' };
type BranchState = { revision: number };
const anchorKey = new PluginKey<DecorationSet>('converge-review-anchors');
const suggestionKey = new PluginKey<DecorationSet>('converge-suggestion-anchors');

function selectedAnchor(editor: Editor): CommentAnchor | null {
  const { doc, selection } = editor.state;
  if (selection.empty) return null;
  if(selection instanceof NodeSelection){
    const kind=selection.node.type.name;
    const names:Record<string,string>={embeddedImage:'Hình ảnh',inlineImage:'Hình ảnh cùng dòng',equationBlock:'Phương trình',equationInline:'Phương trình',drawingBlock:'Bản vẽ',chartBlock:'Biểu đồ',table:'Bảng'};
    const sync=ySyncPluginKey.getState(editor.state);
    if(names[kind]&&sync?.binding){
      for(const [type,node] of sync.binding.mapping){
        if(type instanceof Y.XmlElement&&node===selection.node){
          return {from:selection.from,to:selection.to,quote:names[kind],objectType:kind,objectRef:JSON.stringify(Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(type,0)))};
        }
      }
      return null; // Never attach an object comment by approximate index.
    }
  }
  const { from, to, empty } = TextSelection.between(doc.resolve(selection.from), doc.resolve(selection.to));
  if (empty) return null;
  const quote = editor.state.doc.textBetween(from, to, '\n').slice(0, 2000);
  if (!quote.trim()) return null;
  const anchor: CommentAnchor = { from, to, quote };
  const sync = ySyncPluginKey.getState(editor.state);
  if (sync?.binding) {
    try {
      anchor.relativeFrom = JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(from, sync.type, sync.binding.mapping)));
      anchor.relativeTo = JSON.stringify(Y.relativePositionToJSON(absolutePositionToRelativePosition(to, sync.type, sync.binding.mapping)));
    } catch { /* A detached selection still retains its readable quotation. */ }
  }
  return anchor;
}

export function resolveAnchor(editor: Editor, anchor: CommentAnchor): { from: number; to: number } | null {
  const sync = ySyncPluginKey.getState(editor.state);
  if(anchor.objectRef){
    if(!sync?.binding)return null;
    try{
      const absolute=Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(anchor.objectRef)),sync.binding.doc);
      if(!(absolute?.type instanceof Y.XmlElement)||absolute.type.nodeName!==anchor.objectType)return null;
      const node=sync.binding.mapping.get(absolute.type);
      if(!node||Array.isArray(node))return null;
      let result:{from:number;to:number}|null=null;
      editor.state.doc.descendants((current,pos)=>{if(current===node){result={from:pos,to:pos+current.nodeSize};return false;}});
      return result;
    }catch{return null;}
  }
  if (sync?.binding && anchor.relativeFrom && anchor.relativeTo) {
    try {
      const from = relativePositionToAbsolutePosition(sync.binding.doc, sync.type, Y.createRelativePositionFromJSON(JSON.parse(anchor.relativeFrom)), sync.binding.mapping);
      const to = relativePositionToAbsolutePosition(sync.binding.doc, sync.type, Y.createRelativePositionFromJSON(JSON.parse(anchor.relativeTo)), sync.binding.mapping);
      if (from != null && to != null && from < to && from >= 0 && to <= editor.state.doc.content.size) return { from, to };
      // A collapsed relative range was deleted. Do not attach its quote to a
      // similar paragraph elsewhere in the document.
      return null;
    } catch { return null; }
  }
  if (anchor.from >= 0 && anchor.to <= editor.state.doc.content.size && anchor.from < anchor.to && editor.state.doc.textBetween(anchor.from, anchor.to, '\n') === anchor.quote) return { from: anchor.from, to: anchor.to };
  const matches: Array<{ from: number; to: number }> = [];
  editor.state.doc.descendants((node, position) => {
    if (!node.isText || !node.text) return;
    let at = node.text.indexOf(anchor.quote);
    while (at >= 0 && matches.length < 2) {
      matches.push({ from: position + at, to: position + at + anchor.quote.length });
      at = node.text.indexOf(anchor.quote, at + anchor.quote.length);
    }
  });
  return matches.length === 1 ? matches[0] : null;
}

function ReviewerAvatar({ author }: { author: Author }) {
  return <span className="review-avatar" aria-hidden="true">{author.name.trim().split(/\s+/).slice(-2).map(part => part.charAt(0)).join('')}</span>;
}

function EmptyReview({ icon: Icon, title, children }: { icon: typeof MessageSquare; title: string; children: React.ReactNode }) {
  return <div className="review-empty"><Icon size={29} strokeWidth={1.4} /><h3>{title}</h3><p>{children}</p></div>;
}

export function DocumentReviewPanel({ documentId, branchId, user, role, editor, members=[], saved = false, onClose, onRestored, defaultTab = 'comments', subscribeComments, suggestionDraft }: { suggestionDraft?: {canStart:boolean;active:boolean;hasDraft:boolean;busy:boolean;onStart:()=>void;refreshKey:number}; documentId: string; branchId: string; user: User; role: string; editor: Editor | null; members?:Member[]; saved?: boolean; onClose: () => void; onRestored?: () => void; defaultTab?: ReviewTab; subscribeComments?: (listener: () => void) => () => void }) {
  const [tab, setTab] = useState<ReviewTab>(defaultTab);
  const [threads, setThreads] = useState<CommentThread[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [comparisonBase,setComparisonBase]=useState<HistoryVersion|null>(null);
  const [historyRefresh,setHistoryRefresh]=useState(0);
  const [loadingTabs, setLoadingTabs] = useState<Partial<Record<ReviewTab, boolean>>>({ [defaultTab]: true });
  const loading = loadingTabs[tab] ?? false;
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState('');
  const [comment, setComment] = useState('');
  const [assignedTo,setAssignedTo]=useState('');
  const [notifications,setNotifications]=useState<ReviewNotice[]>([]);
  const [showNotifications,setShowNotifications]=useState(false);
  const [commentHistory,setCommentHistory]=useState<{threadId:string;events:CommentEvent[]}|null>(null);
  const eligible=members.filter(m=>!m.expiresAt||Date.parse(m.expiresAt)>Date.now());
  const [anchor, setAnchor] = useState<CommentAnchor | null>(null);
  const [activeThread, setActiveThread] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ threadId: string; original: string; body: string } | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [query, setQuery] = useState('');
  const [authorFilter, setAuthorFilter] = useState('all');
  const [editReply, setEditReply] = useState<{threadId:string;replyId:string;original:string;body:string}|null>(null);
  const [deleteReply, setDeleteReply] = useState<string|null>(null);
  const [versionName, setVersionName] = useState('');
  const [selectedVersion, setSelectedVersion] = useState<Version | null>(null);
  const [restoreRevision, setRestoreRevision] = useState<number | null>(null);
  const [selectedSuggestion, setSelectedSuggestion] = useState<Suggestion | null>(null);
  const [suggestionRevision, setSuggestionRevision] = useState<number | null>(null);
  const [suggestionAuthor,setSuggestionAuthor]=useState('all');
  const [suggestionComment,setSuggestionComment]=useState('');
  const [structureConfirm,setStructureConfirm]=useState<{id:string;revision:number;confirmed:boolean}|null>(null);
  const [regionReview,setRegionReview]=useState<{id:string;revision:number;choices:Record<string,'current'|'proposed'>;confirmed:boolean}|null>(null);
  const [conflictDraft,setConflictDraft]=useState<{id:string;anchor:string;text:string;revision:number;confirmed:boolean}|null>(null);
  const [bulkConfirm,setBulkConfirm]=useState<{ids:string[];decision:'accept'|'reject';revision:number}|null>(null);
  const mounted = useRef(false);
  const generation = useRef<Record<ReviewTab, number>>({ comments: 0, suggestions: 0, history: 0 });
  const activeTab = useRef(tab);
  activeTab.current = tab;
  const headingId = useId();
  const tabBodyId = useId();
  const canWrite = role === 'owner' || role === 'editor';
  const basePath = `/documents/${documentId}/branches/${branchId}`;

  const refresh = useCallback(async (kind: ReviewTab = activeTab.current) => {
    const run = ++generation.current[kind];
    const current = () => mounted.current && run === generation.current[kind];
    try {
      if (kind === 'comments') {
        const [result,inbox]=await Promise.all([api<{comments:CommentThread[]}>(basePath+'/comments'),api<{notifications:ReviewNotice[]}>(basePath+'/notifications')]);
        if (current()) {setThreads(result.comments);setNotifications(inbox.notifications);}
      } else if (kind === 'suggestions') {
        const result = await api<{ suggestions: Suggestion[] }>(`${basePath}/suggestions`);
        if (current()) setSuggestions(result.suggestions);
      } else {
        const result = await api<{ versions: Version[] }>(`${basePath}/versions`);
        if (current()) {setVersions(result.versions);setHistoryRefresh(n=>n+1);}
      }
    } catch (error) { if (current() && kind === activeTab.current) setError(errorMessage(error)); }
    finally { if (current()) setLoadingTabs(previous => ({ ...previous, [kind]: false })); }
  }, [basePath]);

  useEffect(() => {
    mounted.current = true; setError(''); setNotice(''); setSelectedSuggestion(null); setSelectedVersion(null);setComparisonBase(null);
    if (activeTab.current !== 'comments') void refresh('comments');
    if (activeTab.current !== 'suggestions') void refresh('suggestions');
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 15000);
    return () => {
      mounted.current = false;
      generation.current.comments++; generation.current.suggestions++; generation.current.history++;
      clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => { void refresh(tab); }, [refresh, tab]);
  useEffect(()=>{if(suggestionDraft?.refreshKey)void refresh('suggestions');},[refresh,suggestionDraft?.refreshKey]);
  useEffect(() => {
    if (!subscribeComments) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeComments(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { void refresh('comments'); void refresh('suggestions'); }, 100);
    });
    return () => { unsubscribe(); if (timer) clearTimeout(timer); };
  }, [subscribeComments, refresh]);
  useEffect(() => { setTab(defaultTab); }, [defaultTab]);
  useEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    const open=(event:Event)=>{const id=(event as CustomEvent<unknown>).detail;if(typeof id!=='string'||!threads.some(t=>t.id===id&&!t.resolved))return;setQuery('');setAuthorFilter('all');setActiveThread(id);setTab('comments');};
    const dom=editor.view.dom;dom.addEventListener('converge-open-comment',open);return()=>dom.removeEventListener('converge-open-comment',open);
  },[editor,threads]);
  useEffect(() => {
    if (!editor) { setAnchor(null); return; }
    const capture = () => setAnchor(selectedAnchor(editor));
    capture(); editor.on('selectionUpdate', capture);
    return () => { editor.off('selectionUpdate', capture); };
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const plugin = new Plugin<DecorationSet>({
      key: anchorKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (transaction, previous) => {
          const decorations = transaction.getMeta(anchorKey) as Decoration[] | undefined;
          return decorations ? DecorationSet.create(transaction.doc, decorations) : previous.map(transaction.mapping, transaction.doc);
        },
      },
      props: {
        decorations: state => anchorKey.getState(state),
        handleClick: (_view, _position, event) => {
          const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-review-thread]') : null;
          if (!target) return false;
          setActiveThread(target.dataset.reviewThread ?? null); setTab('comments');
          return false;
        },
      },
    });
    editor.registerPlugin(plugin);
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(anchorKey); };
  }, [editor]);
  useEffect(() => {
    if (!editor || editor.isDestroyed || !anchorKey.getState(editor.state)) return;
    const decorations = threads.filter(thread => !thread.resolved && thread.anchor).flatMap(thread => {
      const range = resolveAnchor(editor, thread.anchor!);
      return range ? [(thread.anchor!.objectRef?Decoration.node:Decoration.inline)(range.from, range.to, { class: `review-comment-anchor ${thread.id === activeThread ? 'review-anchor-active' : ''}`, 'data-review-thread': thread.id })] : [];
    });
    editor.view.dispatch(editor.state.tr.setMeta(anchorKey, decorations));
  }, [editor, threads, activeThread]);

  useEffect(()=>{
    if(!editor||editor.isDestroyed)return;
    editor.registerPlugin(new Plugin<DecorationSet>({
      key:suggestionKey,
      state:{init:()=>DecorationSet.empty,apply:(tr,previous)=>tr.getMeta(suggestionKey)??(tr.docChanged?DecorationSet.empty:previous)},
      props:{decorations:state=>suggestionKey.getState(state)}
    }));
    return ()=>{if(!editor.isDestroyed)editor.unregisterPlugin(suggestionKey);};
  },[editor]);
  useEffect(()=>{
    if(!editor||editor.isDestroyed||!suggestionKey.getState(editor.state))return;
    const draw=()=>{
      if(editor.isDestroyed)return;
      const decorations:Decoration[]=[];
      const sync=ySyncPluginKey.getState(editor.state);
      if(tab==='suggestions'&&selectedSuggestion?.status==='open'&&sync?.type){
        for(const region of selectedSuggestion.regions??[]){
          if(region.stale)continue;
          try{
            const absolute=Y.createAbsolutePositionFromRelativePosition(Y.decodeRelativePosition(decodeBase64(region.anchor)),sync.doc);
            const index=absolute?.type instanceof Y.XmlElement?sync.type.toArray().indexOf(absolute.type):-1;
            if(index<0||index>=editor.state.doc.childCount)continue;
            const node=editor.state.doc.child(index);
            if(!node.eq(editor.state.schema.nodeFromJSON(region.before)))continue;
            let pos=0;for(let i=0;i<index;i++)pos+=editor.state.doc.child(i).nodeSize;
            decorations.push(Decoration.node(pos,pos+node.nodeSize,{class:'suggestion-region-'+region.kind,'data-suggestion-region':region.anchor}));
            if(node.isTextblock){
              const before=contentToText(region.before),after=contentToText(region.after);
              let start=0,end=0;while(start<before.length&&start<after.length&&before[start]===after[start])start++;
              while(end<before.length-start&&end<after.length-start&&before[before.length-1-end]===after[after.length-1-end])end++;
              // Only map character offsets for plain text. Rich atoms and
              // hard breaks use the surrounding block decoration instead.
              if(node.content.size===before.length&&node.textContent===before){
                const from=pos+1+start,to=pos+1+before.length-end;
                if(to>from)decorations.push(Decoration.inline(from,to,{class:'suggestion-deleted-text'}));
                const added=after.slice(start,after.length-end);
                if(added)decorations.push(Decoration.widget(from,()=>{
                  const el=document.createElement('span');el.className='suggestion-inserted-text';el.dataset.pageLayoutWidget='';el.contentEditable='false';el.textContent=added;el.setAttribute('aria-label','Đề xuất thêm: '+added);return el;
                },{side:-1,key:region.anchor+'-addition'}));
              }
            }
          }catch{/* Deleted/stale anchors never attach to a different block. */}
        }
      }
      editor.view.dispatch(editor.state.tr.setMeta(suggestionKey,DecorationSet.create(editor.state.doc,decorations)).setMeta('addToHistory',false));
    };
    let frame=0;const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};
    draw();editor.on('update',schedule);
    return ()=>{cancelAnimationFrame(frame);editor.off('update',schedule);};
  },[editor,selectedSuggestion,tab]);
  function goSuggestionRegion(region:SuggestionRegion){
    if(!editor||region.stale)return;
    const element=Array.from(editor.view.dom.querySelectorAll<HTMLElement>('[data-suggestion-region]')).find(el=>el.dataset.suggestionRegion===region.anchor);
    if(element)element.scrollIntoView({block:'center'});
    else setNotice('Vùng gốc đã thay đổi hoặc không còn tồn tại. Hãy tải lại đề xuất.');
  }
  function clearField(id: string) {
    if (fieldErrors[id]) setFieldErrors(previous => ({ ...previous, [id]: '' }));
  }
  function validateField(id: string, value: string, label: string, max: number) {
    const message = textFieldError(value, { label, max });
    if (message) {
      setFieldErrors(previous => ({ ...previous, [id]: message }));
      document.getElementById(`${headingId}-${id}`)?.focus();
    } else clearField(id);
    return !message;
  }
  async function runAction(id: string, action: () => Promise<void>, field?: 'body' | 'name') {
    setBusy(id); setError(''); setNotice('');
    try { await action(); if (mounted.current) await refresh(tab); }
    catch (error) {
      if (mounted.current) {
        if (field && error instanceof ApiError && error.fieldErrors[field]) {
          setFieldErrors(previous => ({ ...previous, [id]: error.fieldErrors[field]! }));
          document.getElementById(`${headingId}-${id}`)?.focus();
        } else if (error instanceof ApiError && error.status === 409) {
          setRestoreRevision(null);setSuggestionRevision(null);setBulkConfirm(null);
          setError(`${error.message} Tải lại để đối chiếu nội dung mới nhất trước khi tiếp tục.`);
        } else setError(errorMessage(error));
      }
    }
    finally { if (mounted.current) setBusy(''); }
  }
  function navigateThread(thread: CommentThread) {
    setActiveThread(thread.id); setNotice('');
    if (!editor || !thread.anchor) return;
    const range = resolveAnchor(editor, thread.anchor);
    if (range) {
      const { doc, tr } = editor.state;
      const selection = thread.anchor.objectRef?NodeSelection.create(doc,range.from):TextSelection.between(doc.resolve(range.from), doc.resolve(range.to));
      editor.view.dispatch(tr.setSelection(selection).scrollIntoView());
      editor.view.focus();
    }
    else setNotice('Đoạn được trích dẫn đã thay đổi hoặc bị xóa. Bình luận vẫn được giữ để đối chiếu.');
  }
  async function submitComment(event: React.FormEvent) {
    event.preventDefault(); const body = comment.trim();
    if (busy || !validateField('comment', body, 'nội dung bình luận', 4000)) return;
    await runAction('comment', async () => {
      await api(`${basePath}/comments`, { method: 'POST', body: JSON.stringify({ body, anchor, assignedTo:assignedTo||null }) });
      if (mounted.current) { setComment('');setAssignedTo(''); setNotice('Đã gửi bình luận.'); }
    }, 'body');
  }
  async function submitReply(event: React.FormEvent, thread: CommentThread) {
    event.preventDefault(); const body = replies[thread.id]?.trim() ?? '';
    if (busy || !validateField(thread.id, body, 'nội dung trả lời', 4000)) return;
    await runAction(thread.id, async () => {
      await api(`${basePath}/comments/${thread.id}/replies`, { method: 'POST', body: JSON.stringify({ body }) });
      if (mounted.current) setReplies(previous => ({ ...previous, [thread.id]: '' }));
    }, 'body');
  }
  async function openNotice(item:ReviewNotice){
    await runAction('notice-'+item.id,async()=>{
      await api(basePath+'/notifications/'+item.id,{method:'PATCH'});
      if(!mounted.current)return;
      setShowNotifications(false);setQuery('');setAuthorFilter('all');setShowResolved(true);setTab('comments');
      setActiveThread(item.commentId);
      const thread=threads.find(t=>t.id===item.commentId);if(thread?.anchor&&!thread.anchor.suggestionId)navigateThread(thread);
      if(thread?.anchor?.suggestionId){setTab('suggestions');const s=suggestions.find(s=>s.id===thread.anchor?.suggestionId);if(s)await openSuggestion(s);}
    });
  }
  useEffect(()=>{if(tab==='comments'&&activeThread)requestAnimationFrame(()=>document.querySelector<HTMLElement>('[data-review-comment="'+activeThread+'"]')?.scrollIntoView({block:'nearest'}));},[tab,activeThread,showResolved,query,authorFilter]);
  async function loadCommentHistory(thread:CommentThread){
    if(commentHistory?.threadId===thread.id){setCommentHistory(null);return;}
    await runAction('history-'+thread.id,async()=>{
      const result=await api<{events:CommentEvent[]}>(basePath+'/comments/'+thread.id+'/history');
      if(mounted.current)setCommentHistory({threadId:thread.id,events:result.events});
    });
  }
  async function changeTask(thread:CommentThread,body:{assignedTo:string|null}|{done:boolean}){
    await runAction('task-'+thread.id,async()=>{await api(basePath+'/comments/'+thread.id+'/task',{method:'PATCH',body:JSON.stringify(body)});setCommentHistory(null);});
  }
  async function toggleResolved(thread: CommentThread) {
    await runAction(thread.id, async () => { await api(`${basePath}/comments/${thread.id}`, { method: 'PATCH', body: JSON.stringify({ resolved: !thread.resolved }) }); });
  }
  async function updateComment(event: React.FormEvent, thread: CommentThread) {
    event.preventDefault();
    const draft = editing;
    const id = `edit-${thread.id}`;
    if (!draft || draft.threadId !== thread.id || !validateField(id, draft.body, 'nội dung bình luận', 4000)) return;
    await runAction(id, async () => {
      await api(`${basePath}/comments/${thread.id}`, { method: 'PATCH', body: JSON.stringify({ body: draft.body, expectedBody: draft.original }) });
      if (mounted.current) setEditing(null);
    }, 'body');
  }
  async function deleteComment(thread: CommentThread) {
    await runAction(`delete-${thread.id}`, async () => {
      await api(`${basePath}/comments/${thread.id}`, { method: 'DELETE' });
      if (mounted.current) { setDeleting(null); setNotice('Đã xóa bình luận.'); }
    });
  }
  async function saveReply(event:React.FormEvent,thread:CommentThread,reply:CommentReply){
    event.preventDefault();const draft=editReply;
    if(!draft||draft.replyId!==reply.id||!validateField('reply-edit-'+reply.id,draft.body,'nội dung phản hồi',4000))return;
    await runAction('reply-edit-'+reply.id,async()=>{
      await api(`${basePath}/comments/${thread.id}/replies/${reply.id}`,{method:'PATCH',body:JSON.stringify({body:draft.body,expectedBody:draft.original})});
      if(mounted.current)setEditReply(null);
    },'body');
  }
  async function removeReply(thread:CommentThread,reply:CommentReply){
    await runAction('reply-delete-'+reply.id,async()=>{
      await api(`${basePath}/comments/${thread.id}/replies/${reply.id}`,{method:'DELETE'});
      if(mounted.current){setDeleteReply(null);setNotice('Đã xóa phản hồi.');}
    });
  }
  async function openSuggestion(suggestion: Suggestion) {
    await runAction(suggestion.id, async () => {
      const detail = await api<{ suggestion: Suggestion; currentRevision: number }>(`${basePath}/suggestions/${suggestion.id}`);
      if (mounted.current) { setSelectedSuggestion(detail.suggestion); setSuggestionRevision(detail.currentRevision); }
    });
  }
  function navigateSuggestion(direction:number){
    const list=suggestions.filter(s=>s.status==='open'&&(suggestionAuthor==='all'||s.author.id===suggestionAuthor));
    if(!list.length)return;
    const index=list.findIndex(s=>s.id===selectedSuggestion?.id);
    const next=index<0?(direction>0?0:list.length-1):(index+direction+list.length)%list.length;
    void openSuggestion(list[next]!);
  }
  async function resolveStructure(){
    if(!selectedSuggestion||!structureConfirm?.confirmed||structureConfirm.id!==selectedSuggestion.id||structureConfirm.revision!==suggestionRevision||!selectedSuggestion.structuralReview?.safe||!saved||!canWrite)return;
    const chosen=structureConfirm;
    await runAction(chosen.id,async()=>{
      await api(basePath+'/suggestions/'+chosen.id+'/resolve-structure',{method:'POST',body:JSON.stringify({expectedRevision:chosen.revision,action:'proposed'})});
      if(mounted.current){setStructureConfirm(null);setSelectedSuggestion(null);setNotice('Đã áp dụng vùng cấu trúc đã xác nhận.');onRestored?.();}
    });
  }
  async function resolveRegions(){
    if(!selectedSuggestion||!regionReview||regionReview.id!==selectedSuggestion.id||regionReview.revision!==suggestionRevision||!regionReview.confirmed||!saved||!canWrite)return;
    const regions=selectedSuggestion.regions??[],chosen=regionReview;
    if(!regions.length||regions.some(r=>!chosen.choices[r.anchor]))return;
    await runAction(selectedSuggestion.id,async()=>{
      await api(basePath+'/suggestions/'+chosen.id+'/resolve-regions',{method:'POST',body:JSON.stringify({expectedRevision:chosen.revision,choices:regions.map(r=>({anchor:r.anchor,action:chosen.choices[r.anchor]}))})});
      if(mounted.current){setRegionReview(null);setSelectedSuggestion(null);setNotice('Đã áp dụng các lựa chọn theo vùng.');onRestored?.();}
    });
  }
  async function resolveSuggestion(){
    if(!selectedSuggestion||!conflictDraft||conflictDraft.id!==selectedSuggestion.id||!conflictDraft.confirmed||!saved||!canWrite||suggestionRevision!==conflictDraft.revision)return;
    const chosen=conflictDraft,selected=selectedSuggestion;
    await runAction(selected.id,async()=>{
      await api(basePath+'/suggestions/'+selected.id+'/resolve',{method:'POST',body:JSON.stringify({anchor:chosen.anchor,expectedRevision:chosen.revision,resolvedText:chosen.text})});
      if(mounted.current){setConflictDraft(null);setSelectedSuggestion(null);setNotice('Đã áp dụng nội dung do người duyệt xác nhận.');onRestored?.();}
    });
  }
  async function decideSuggestion(accept: boolean) {
    if (!selectedSuggestion || (accept && !saved)) return;
    const selected = selectedSuggestion;
    await runAction(selected.id, async () => {
      await api(`${basePath}/suggestions/${selected.id}/${accept ? 'accept' : 'reject'}`, { method: 'POST', body: JSON.stringify({ expectedRevision: suggestionRevision }) });
      if (mounted.current) { setSelectedSuggestion(null); setNotice(accept ? 'Đã áp dụng đề xuất vào tài liệu.' : 'Đã từ chối đề xuất.'); if (accept) onRestored?.(); }
    });
  }
  async function submitSuggestionComment(event:React.FormEvent){
    event.preventDefault();if(!selectedSuggestion||!validateField('suggestion-comment',suggestionComment,'bình luận đề xuất',4000))return;
    const id=selectedSuggestion.id;
    await runAction('suggestion-comment',async()=>{await api(basePath+'/comments',{method:'POST',body:JSON.stringify({body:suggestionComment.trim(),anchor:{quote:'',from:0,to:0,suggestionId:id}})});if(mounted.current){setSuggestionComment('');await refresh('comments');}});
  }
  async function prepareBulk(decision:'accept'|'reject'){
    if(!saved||!canWrite||busy)return;
    await runAction('bulk-preview',async()=>{
      const [state,list]=await Promise.all([api<BranchState>(basePath+'/content'),api<{suggestions:Suggestion[];openIds:string[];bulkLimit:number}>(basePath+'/suggestions')]);
      const ids=list.openIds;
      if(ids.length>list.bulkLimit){setNotice('Có hơn '+list.bulkLimit+' đề xuất đang mở. Hãy xử lý riêng để tránh bỏ sót.');return;}
      if(ids.length)setBulkConfirm({decision,ids,revision:state.revision});
    });
  }
  async function decideBulk(){
    if(!bulkConfirm||!saved||busy)return;
    const selected=bulkConfirm;setBulkConfirm(null);
    await runAction('bulk',async()=>{
      await api(basePath+'/suggestions/bulk',{method:'POST',body:JSON.stringify({ids:selected.ids,decision:selected.decision,expectedRevision:selected.revision,all:true})});
      if(mounted.current){setNotice('Đã xử lý '+selected.ids.length+' đề xuất.');setSelectedSuggestion(null);}
    });
  }
  async function openVersion(version: Version) {
    await runAction(version.id, async () => {
      const detail = await api<{ version: Version; currentRevision: number }>(`${basePath}/versions/${version.id}`);
      if (mounted.current) { setSelectedVersion(detail.version); setRestoreRevision(null); }
    });
  }
  async function createVersion(event: React.FormEvent) {
    event.preventDefault(); const name = versionName.trim();
    if (busy || !saved || !validateField('version', name, 'tên phiên bản', 100)) return;
    await runAction('version', async () => {
      await api(`${basePath}/versions`, { method: 'POST', body: JSON.stringify({ name }) });
      if (mounted.current) { setVersionName(''); setNotice('Đã lưu phiên bản từ nội dung được máy chủ xác nhận.'); }
    }, 'name');
  }
  async function prepareRestore() {
    if (!saved) return;
    await runAction('prepare-restore', async () => {
      const state = await api<BranchState>(`${basePath}/state`);
      if (mounted.current) setRestoreRevision(state.revision);
    });
  }
  async function restoreVersion() {
    if (!selectedVersion || restoreRevision === null || !saved) return;
    await runAction('restore', async () => {
      await api(`${basePath}/versions/${selectedVersion.id}/restore`, { method: 'POST', body: JSON.stringify({ expectedRevision: restoreRevision }) });
      if (mounted.current) { setSelectedVersion(null); setRestoreRevision(null); setNotice('Đã tạo bản khôi phục mới. Các phiên bản trước vẫn được giữ lại.'); onRestored?.(); }
    });
  }

  const suggestionAuthors=Array.from(new Map(suggestions.map(s=>[s.author.id,s.author])).values());
  const visibleSuggestions=suggestions.filter(s=>suggestionAuthor==='all'||s.author.id===suggestionAuthor);
  const authors=Array.from(new Map(threads.flatMap(t=>[t.author,...t.replies.map(r=>r.author)]).map(a=>[a.id,a])).values());
  const term=query.trim().toLocaleLowerCase('vi');
  const openThreads = threads.filter(thread => !thread.anchor?.suggestionId && (showResolved || !thread.resolved) &&
    (authorFilter==='all'||thread.author.id===authorFilter||thread.replies.some(r=>r.author.id===authorFilter)) &&
    (!term||[thread.body,thread.anchor?.quote??'',thread.author.name,...thread.replies.flatMap(r=>[r.body,r.author.name])].some(s=>s.toLocaleLowerCase('vi').includes(term))));
  return <section className="document-review-panel" aria-labelledby={headingId}>
    <header className="review-panel-heading"><div><h2 id={headingId}>Rà soát tài liệu</h2></div><button type="button" className="icon-button" aria-label="Đóng rà soát" onClick={onClose}><X size={18} /></button></header>
    <div className="review-panel-tabs" role="tablist" aria-label="Công cụ rà soát">
      {([{ id: 'comments', title: 'Bình luận', Icon: MessageSquare }, { id: 'suggestions', title: 'Đề xuất', Icon: GitCompareArrows }, { id: 'history', title: 'Phiên bản', Icon: FileClock }] as const).map(item => <button type="button" role="tab" key={item.id} aria-selected={tab === item.id} aria-controls={tabBodyId} onClick={() => { setTab(item.id); setError(''); setNotice(''); }}><item.Icon size={15} /><span>{item.title}</span>{item.id === 'comments' && threads.filter(thread => !thread.resolved).length > 0 && <b>{threads.filter(thread => !thread.resolved).length}</b>}{item.id === 'suggestions' && suggestions.filter(suggestion => suggestion.status === 'open').length > 0 && <b>{suggestions.filter(suggestion => suggestion.status === 'open').length}</b>}</button>)}
    </div>
    <div className="review-panel-body" id={tabBodyId} role="tabpanel" aria-label={tab === 'comments' ? 'Bình luận tài liệu' : tab === 'suggestions' ? 'Đề xuất chỉnh sửa' : 'Lịch sử phiên bản'}>
      <div className="review-refresh"><span>{tab === 'history' ? 'Các mốc được lưu trên máy chủ' : 'Nội dung của nhánh đang mở'}</span><button type="button" className="icon-button" disabled={Boolean(busy)} aria-label="Tải lại rà soát" onClick={() => { setError(''); if (tab === 'suggestions' && selectedSuggestion) void openSuggestion(selectedSuggestion); else if (tab === 'history' && selectedVersion) void openVersion(selectedVersion); else void refresh(); }}><RefreshCw size={15} className={loading ? 'spin' : ''} /></button></div>
      {error && <Notice>{error}</Notice>}{notice && <Notice tone="info">{notice}</Notice>}
      {canWrite && !saved && tab !== 'comments' && <Notice tone="info">Chờ kết nối và lưu xong các chỉnh sửa trên máy chủ trước khi tạo phiên bản, áp dụng đề xuất hoặc khôi phục.</Notice>}
      {loading ? <div className="review-loading" role="status"><LoaderCircle size={20} className="spin" />Đang tải…</div> : tab === 'comments' ? <>
        <section aria-label="Thông báo bình luận"><button type="button" className="button secondary small" aria-expanded={showNotifications} onClick={()=>setShowNotifications(!showNotifications)}>Thông báo bình luận ({notifications.filter(n=>!n.readAt).length} chưa đọc)</button>
        {showNotifications&&<div className="review-notifications">{notifications.length?notifications.map(n=><button key={n.id} type="button" className="review-list-item" disabled={!!busy} onClick={()=>void openNotice(n)}><span><strong>{activityLabel[n.kind]??n.kind} · {n.actorName}</strong><small>{formatDate(n.createdAt)} · {n.readAt?'Đã đọc':'Chưa đọc'}</small></span></button>):<p>Không có thông báo.</p>}</div>}</section>
        <form noValidate className="review-comment-form" onSubmit={submitComment}>
          <div className="review-composer-label"><MessageSquare size={16} /><strong>Thêm bình luận</strong></div>
          <label className="field">Nhắc thành viên<select aria-label="Nhắc thành viên" value="" onChange={e=>{if(e.target.value)setComment(old=>old+(old?' ':'')+'@'+e.target.value+' ');}}><option value="">Chọn @email thành viên</option>{eligible.filter(m=>m.userId!==user.id).map(m=><option key={m.userId} value={m.email}>{m.name} ({m.email})</option>)}</select></label>
          <label className="field">Giao nhiệm vụ cho<select aria-label="Giao nhiệm vụ cho" value={assignedTo} onChange={e=>setAssignedTo(e.target.value)}><option value="">Không giao nhiệm vụ</option>{eligible.map(m=><option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>
          {anchor ? <blockquote className="review-selected-quote"><TextQuote size={14} /><span>{anchor.quote}</span><button type="button" className="icon-button" aria-label="Bỏ đoạn được chọn" onClick={() => setAnchor(null)}><X size={14} /></button></blockquote> : <p className="review-hint">Chọn một đoạn trong tài liệu để gắn bình luận vào đoạn đó.</p>}
          <textarea id={`${headingId}-comment`} name="body" aria-invalid={fieldErrors.comment ? true : undefined} aria-describedby={fieldErrors.comment ? `${headingId}-comment-error` : undefined} aria-label="Nội dung bình luận" rows={3} disabled={busy === 'comment'} value={comment} onChange={event => { clearField('comment'); setComment(event.target.value); }} placeholder="Chia sẻ nhận xét của bạn…" />
          <FieldError id={`${headingId}-comment-error`} message={fieldErrors.comment} />
          <div className="review-form-actions"><small>{comment.length}/4000</small><button type="submit" className="button primary small" disabled={Boolean(busy)}>{busy === 'comment' ? <LoaderCircle size={14} className="spin" /> : <Plus size={14} />}Gửi bình luận</button></div>
        </form>
        <label className="field">Tìm kiếm bình luận<input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Nội dung, tác giả, trích dẫn…"/></label>
        <label className="field">Lọc theo tác giả<select aria-label="Lọc theo tác giả" value={authorFilter} onChange={e=>setAuthorFilter(e.target.value)}><option value="all">Tất cả tác giả</option>{authors.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="review-resolved-filter"><input type="checkbox" checked={showResolved} onChange={event => setShowResolved(event.target.checked)} />Hiện bình luận đã giải quyết</label>
        {openThreads.length ? <div className="review-thread-list">{openThreads.map(thread => <article className={`review-thread ${thread.id === activeThread ? 'review-thread-active' : ''} ${thread.resolved ? 'review-thread-resolved' : ''}`} key={thread.id} data-review-comment={thread.id}>
          <header><ReviewerAvatar author={thread.author} /><div><strong>{thread.author.name}{thread.author.id === user.id && <small> (bạn)</small>}</strong><time>{formatDate(thread.createdAt)}</time></div>{(canWrite || thread.author.id === user.id) && <button type="button" className="icon-button" aria-label={thread.resolved ? 'Mở lại bình luận' : 'Đánh dấu đã giải quyết'} title={thread.resolved ? 'Mở lại bình luận' : 'Đánh dấu đã giải quyết'} disabled={Boolean(busy)} onClick={() => void toggleResolved(thread)}>{thread.resolved ? <RotateCcw size={16} /> : <Check size={17} />}</button>}</header>
          {thread.assignedTo&&<div className="review-task"><strong>Giao cho: {members.find(m=>m.userId===thread.assignedTo)?.name??'Thành viên không còn quyền'}</strong><p>{thread.taskDone?'Đã hoàn thành':'Chưa hoàn thành'}</p>{!thread.resolved&&(canWrite||thread.author.id===user.id||thread.assignedTo===user.id)&&<button type="button" className="button secondary small" disabled={!!busy} onClick={()=>void changeTask(thread,{done:!thread.taskDone})}>{thread.taskDone?'Mở lại nhiệm vụ':'Hoàn thành nhiệm vụ'}</button>}</div>}
          {!thread.resolved&&(canWrite||thread.author.id===user.id)&&<label className="field">Giao lại nhiệm vụ<select aria-label="Giao lại nhiệm vụ" disabled={!!busy} value={thread.assignedTo??''} onChange={e=>void changeTask(thread,{assignedTo:e.target.value||null})}><option value="">Không giao nhiệm vụ</option>{eligible.map(m=><option key={m.userId} value={m.userId}>{m.name}</option>)}</select></label>}
          <button type="button" className="button secondary small" disabled={!!busy} onClick={()=>void loadCommentHistory(thread)}>{commentHistory?.threadId===thread.id?'Đóng lịch sử bình luận':'Lịch sử bình luận'}</button>
          {commentHistory?.threadId===thread.id&&<section className="review-comment-history" aria-label="Lịch sử bình luận">{commentHistory.events.length?commentHistory.events.map(e=><div key={e.id}><strong>{activityLabel[e.kind]??e.kind} · {e.actorName}</strong><small> · {formatDate(e.createdAt)}</small>{typeof e.detail.before==='string'&&<p>Trước: {e.detail.before}</p>}{typeof e.detail.after==='string'&&<p>Sau: {e.detail.after}</p>}{typeof e.detail.body==='string'&&<p>{e.detail.body}</p>}</div>):<p>Chưa có lịch sử được ghi nhận.</p>}</section>}
          {thread.resolved && <span className="review-resolved-label"><CheckCheck size={13} />Đã giải quyết</span>}
          {thread.anchor && <button type="button" className="review-thread-quote" onClick={() => navigateThread(thread)} title="Đến đoạn được bình luận"><TextQuote size={14} /><span>{thread.anchor.quote}</span></button>}
          {editing?.threadId === thread.id ? <form noValidate className="review-reply-form" onSubmit={event => void updateComment(event, thread)}>
            <textarea id={`${headingId}-edit-${thread.id}`} name="body" aria-label="Nội dung bình luận đã sửa" autoFocus rows={3} maxLength={4000} disabled={Boolean(busy)} value={editing.body} onChange={event => { clearField(`edit-${thread.id}`); setEditing({ ...editing, body: event.target.value }); }} />
            <FieldError id={`${headingId}-edit-${thread.id}-error`} message={fieldErrors[`edit-${thread.id}`]} />
            <div className="review-form-actions"><button className="button ghost small" type="button" disabled={Boolean(busy)} onClick={() => setEditing(null)}>Hủy sửa</button><button type="submit" className="button primary small" disabled={Boolean(busy)}>Lưu bình luận</button></div>
          </form> : <p className="review-message-body">{thread.body}{thread.editedAt && <small className="review-hint"> · Đã chỉnh sửa</small>}</p>}
          {(role === 'owner' || thread.author.id === user.id) && <div className="review-form-actions">
            {deleting === thread.id ? <><button className="button ghost small" type="button" disabled={Boolean(busy)} onClick={() => setDeleting(null)}>Hủy xóa</button><button className="button danger small" type="button" disabled={Boolean(busy)} onClick={() => void deleteComment(thread)}>Xác nhận xóa bình luận</button></> : <>
              {thread.author.id === user.id && editing?.threadId !== thread.id && <button className="icon-button" type="button" aria-label="Sửa bình luận" title="Sửa bình luận" disabled={Boolean(busy)} onClick={() => setEditing({ threadId: thread.id, body: thread.body, original: thread.body })}><Pencil size={15} /></button>}
              <button className="icon-button" type="button" aria-label="Xóa bình luận" title="Xóa bình luận" disabled={Boolean(busy)} onClick={() => { setEditing(null); setDeleting(thread.id); }}><Trash2 size={15} /></button>
            </>}
          </div>}
          {thread.replies.length > 0 && <div className="review-replies">{thread.replies.map(reply => <div className="review-reply" key={reply.id}><header><ReviewerAvatar author={reply.author} /><div><strong>{reply.author.name}</strong><time>{formatDate(reply.createdAt)}</time></div></header>{editReply?.replyId===reply.id?<form className="review-reply-form" noValidate onSubmit={event=>void saveReply(event,thread,reply)}><textarea id={`${headingId}-reply-edit-${reply.id}`} aria-label="Nội dung phản hồi đã sửa" value={editReply.body} onChange={event=>setEditReply({...editReply,body:event.target.value})} maxLength={4000} autoFocus disabled={Boolean(busy)}/><FieldError id={`${headingId}-reply-edit-${reply.id}-error`} message={fieldErrors['reply-edit-'+reply.id]}/><div className="review-form-actions"><button type="button" className="button ghost small" onClick={()=>setEditReply(null)}>Hủy sửa phản hồi</button><button type="submit" className="button primary small" disabled={Boolean(busy)}>Lưu phản hồi</button></div></form>:<p className="review-message-body">{reply.body}{reply.editedAt&&<small className="review-hint"> · Đã chỉnh sửa</small>}</p>}{(role==='owner'||reply.author.id===user.id)&&<div className="review-form-actions">{deleteReply===reply.id?<><button type="button" className="button ghost small" onClick={()=>setDeleteReply(null)}>Hủy xóa phản hồi</button><button type="button" className="button danger small" disabled={Boolean(busy)} onClick={()=>void removeReply(thread,reply)}>Xác nhận xóa phản hồi</button></>:<>{reply.author.id===user.id&&<button type="button" className="icon-button" aria-label="Sửa phản hồi" disabled={Boolean(busy)} onClick={()=>{setDeleteReply(null);setEditReply({threadId:thread.id,replyId:reply.id,original:reply.body,body:reply.body});}}><Pencil size={15}/></button>}<button type="button" className="icon-button" aria-label="Xóa phản hồi" disabled={Boolean(busy)} onClick={()=>{setEditReply(null);setDeleteReply(reply.id);}}><Trash2 size={15}/></button></>}</div>}</div>)}</div>}
          {!thread.resolved && <form noValidate className="review-reply-form" onSubmit={event => void submitReply(event, thread)}><textarea id={`${headingId}-${thread.id}`} name="body" aria-invalid={fieldErrors[thread.id] ? true : undefined} aria-describedby={fieldErrors[thread.id] ? `${headingId}-${thread.id}-error` : undefined} rows={2} disabled={busy === thread.id} aria-label={`Trả lời bình luận của ${thread.author.name}`} placeholder="Trả lời…" value={replies[thread.id] ?? ''} onChange={event => { clearField(thread.id); setReplies(previous => ({ ...previous, [thread.id]: event.target.value })); }} /><FieldError id={`${headingId}-${thread.id}-error`} message={fieldErrors[thread.id]} /><button type="submit" className="button ghost small" disabled={Boolean(busy)}><Reply size={14} />Trả lời</button></form>}
        </article>)}</div> : <EmptyReview icon={MessageSquare} title="Chưa có bình luận mở">Nhận xét vào từng đoạn giúp cả nhóm trao đổi đúng chỗ.</EmptyReview>}
      </> : tab === 'suggestions' ? selectedSuggestion ? <div className="review-detail"><button type="button" className="text-button" onClick={() => { setSelectedSuggestion(null); setSuggestionRevision(null); }}><ChevronLeft size={15} />Các đề xuất</button><div className="review-decision-actions"><button type="button" className="button secondary small" disabled={!!busy} onClick={()=>navigateSuggestion(-1)}>Đề xuất trước</button><button type="button" className="button secondary small" disabled={!!busy} onClick={()=>navigateSuggestion(1)}>Đề xuất tiếp</button></div><h3>{selectedSuggestion.title}</h3><p className="review-detail-meta">{selectedSuggestion.author.name} · {formatDate(selectedSuggestion.createdAt)}</p><div className="suggestion-region-list">{selectedSuggestion.regions?.map((region,i)=><button type="button" key={region.anchor} disabled={region.stale} className="text-button" onClick={()=>goSuggestionRegion(region)}>Vùng {i+1} · {({insert:'Thêm',delete:'Xóa',replace:'Thay thế',format:'Định dạng',structure:'Cấu trúc'})[region.kind]}{region.stale?' · Đã lỗi thời':region.rebased?' · Đã đối chiếu thay đổi độc lập':''}</button>)}</div>{selectedSuggestion.status==='open'&&selectedSuggestion.applicable===false&&<Notice>Đề xuất lỗi thời hoặc vùng gốc không còn tồn tại. Không thể áp dụng tự động.</Notice>}{selectedSuggestion.status==='open'&&selectedSuggestion.regions?.length===1&&selectedSuggestion.regions[0]?.stale&&selectedSuggestion.regions[0]?.current&&<div className="suggestion-conflict"><h4>Xung đột trong cùng vùng</h4><div className="review-content-compare"><section><h4>Bản gốc</h4><RichPreview content={{type:'doc',content:[selectedSuggestion.regions[0].before]}}/></section><section><h4>Hiện tại</h4><RichPreview content={{type:'doc',content:[selectedSuggestion.regions[0].current!]}}/></section><section><h4>Đề xuất</h4><RichPreview content={{type:'doc',content:[selectedSuggestion.regions[0].after]}}/></section></div>{canWrite&&selectedSuggestion.regions[0].resolvable&&suggestionRevision!==null&&<><button className="button secondary small" disabled={!!busy||!saved} onClick={()=>setConflictDraft({id:selectedSuggestion.id,anchor:selectedSuggestion.regions![0]!.anchor,text:contentToText(selectedSuggestion.regions![0]!.current!),revision:suggestionRevision,confirmed:false})}>Giải quyết xung đột</button>{conflictDraft?.id===selectedSuggestion.id&&conflictDraft.revision===suggestionRevision&&<div><label>Nội dung sau giải quyết<textarea aria-label="Nội dung sau giải quyết" value={conflictDraft.text} maxLength={100000} onChange={e=>setConflictDraft({...conflictDraft,text:e.target.value,confirmed:false})}/></label><label><input type="checkbox" checked={conflictDraft.confirmed} onChange={e=>setConflictDraft({...conflictDraft,confirmed:e.target.checked})}/> Tôi đã đối chiếu cả ba bản và xác nhận thay thế vùng này.</label><button className="button primary small" disabled={!conflictDraft.confirmed||!saved||!!busy} onClick={()=>void resolveSuggestion()}>Áp dụng kết quả giải quyết</button></div>}</>}</div>}{selectedSuggestion.status==='open'&&selectedSuggestion.structuralReview&&<div className="suggestion-structure-review"><h4>Xung đột cấu trúc đoạn</h4><p>{selectedSuggestion.structuralReview.safe?'Các mốc giới hạn vùng còn tồn tại. Hãy so sánh trước khi thay vùng này.':'Không xác định được ranh giới an toàn. Giữ nội dung hiện tại; bản đề xuất vẫn được lưu để tạo đề xuất mới tại vị trí do người dùng chọn.'}</p><div className="review-content-compare">{([['Bản gốc',selectedSuggestion.structuralReview.before],['Hiện tại',selectedSuggestion.structuralReview.current],['Đề xuất',selectedSuggestion.structuralReview.after]] as const).map(([name,blocks])=><section key={name}><h4>{name}</h4>{blocks.length?<RichPreview content={{type:'doc',content:blocks}}/>:<p>Không có đoạn</p>}</section>)}</div>{canWrite&&selectedSuggestion.structuralReview.safe&&suggestionRevision!==null&&<><button type="button" className="button secondary small" disabled={!!busy||!saved} onClick={()=>setStructureConfirm({id:selectedSuggestion.id,revision:suggestionRevision,confirmed:false})}>Duyệt thay đổi cấu trúc</button>{structureConfirm?.id===selectedSuggestion.id&&structureConfirm.revision===suggestionRevision&&<div><label><input type="checkbox" checked={structureConfirm.confirmed} onChange={e=>setStructureConfirm({...structureConfirm,confirmed:e.target.checked})}/> Tôi xác nhận thay thế vùng cấu trúc bằng bản đề xuất.</label><button type="button" className="button primary small" disabled={!structureConfirm.confirmed||!saved||!!busy} onClick={()=>void resolveStructure()}>Áp dụng vùng cấu trúc</button></div>}</>}</div>}{selectedSuggestion.status==='open'&&selectedSuggestion.regions?.some(r=>r.stale)&&!(selectedSuggestion.regions.length===1&&selectedSuggestion.regions[0]?.resolvable)&&<div className="suggestion-region-review"><h4>Rà soát xung đột theo từng vùng</h4><p>Đối chiếu cả ba bản. Chọn rõ nội dung giữ lại; chọn đề xuất sẽ thay toàn bộ vùng đó, không thay các vùng khác.</p>{canWrite&&suggestionRevision!==null&&<button type="button" className="button secondary small" disabled={!!busy||!saved} onClick={()=>setRegionReview({id:selectedSuggestion.id,revision:suggestionRevision,choices:{},confirmed:false})}>Bắt đầu duyệt từng vùng</button>}{selectedSuggestion.regions.map((r,i)=><section className="review-thread" key={r.anchor}><h4>Vùng {i+1} · {r.conflict?({'missing-anchor':'Mất mốc','text':'Văn bản','format':'Định dạng','image':'Ảnh','table':'Bảng','structure':'Cấu trúc'})[r.conflict]:'Không chồng lấn'}</h4><div className="review-content-compare"><section><h4>Bản gốc</h4><RichPreview content={{type:'doc',content:[r.before]}}/></section><section><h4>Hiện tại</h4>{r.current?<RichPreview content={{type:'doc',content:[r.current]}}/>:<Notice>Vùng gốc không còn tồn tại. Không tự chèn lại.</Notice>}</section><section><h4>Đề xuất</h4><RichPreview content={{type:'doc',content:[r.after]}}/></section></div>{regionReview?.id===selectedSuggestion.id&&regionReview.revision===suggestionRevision&&<label>Quyết định vùng {i+1}<select aria-label={'Quyết định vùng '+(i+1)} value={regionReview.choices[r.anchor]??''} onChange={e=>{const action=e.target.value as 'current'|'proposed';setRegionReview({...regionReview,choices:{...regionReview.choices,[r.anchor]:action},confirmed:false});}}><option value="">Chọn phương án</option><option value="current">Giữ hiện trạng</option><option value="proposed" disabled={!r.current}>Dùng đề xuất (thay vùng)</option></select></label>}</section>)}{regionReview?.id===selectedSuggestion.id&&regionReview.revision===suggestionRevision&&<div><label><input type="checkbox" checked={regionReview.confirmed} onChange={e=>setRegionReview({...regionReview,confirmed:e.target.checked})}/> Tôi xác nhận các lựa chọn và hiểu vùng được chọn có thể bị thay thế.</label><button type="button" className="button primary small" disabled={!!busy||!saved||!regionReview.confirmed||selectedSuggestion.regions.some(r=>!regionReview.choices[r.anchor])} onClick={()=>void resolveRegions()}>Áp dụng lựa chọn từng vùng</button></div>}</div>}{selectedSuggestion.regions?.some(r=>r.rebased)&&<div className="suggestion-rebased"><h4>Vùng hiện tại → kết quả áp dụng</h4>{selectedSuggestion.regions.filter(r=>r.rebased).map(r=><div key={r.anchor}><RichPreview content={{type:'doc',content:[r.before]}}/><RichPreview content={{type:'doc',content:[r.after]}}/></div>)}</div>}<div className="review-content-compare"><section><h4>Nội dung ban đầu</h4>{selectedSuggestion.base && <RichPreview content={selectedSuggestion.base} />}</section><section><h4>Nội dung đề xuất</h4>{selectedSuggestion.proposed && <RichPreview content={selectedSuggestion.proposed} />}</section></div>{selectedSuggestion.status === 'open' && canWrite ? <><p className="review-hint">Chấp nhận chỉ áp dụng vùng có mốc gốc còn nguyên; thay đổi độc lập được giữ lại.</p><div className="review-decision-actions"><button type="button" className="button secondary small" disabled={Boolean(busy)} onClick={() => void decideSuggestion(false)}><X size={14} />Từ chối đề xuất</button><button type="button" className="button primary small" disabled={Boolean(busy) || suggestionRevision === null || !saved || selectedSuggestion.applicable===false} onClick={() => void decideSuggestion(true)}><Check size={14} />Chấp nhận đề xuất</button></div></> : <Notice tone="info">{selectedSuggestion.status === 'accepted' ? 'Đề xuất đã được chấp nhận.' : selectedSuggestion.status === 'rejected' ? 'Đề xuất đã bị từ chối.' : 'Người có quyền chỉnh sửa có thể xem xét và áp dụng đề xuất.'}</Notice>}<div className="suggestion-discussion"><h4>Bình luận trên đề xuất</h4>{threads.filter(t=>t.anchor?.suggestionId===selectedSuggestion.id).map(t=><div key={t.id} className="review-thread"><strong>{t.author.name}</strong><small> · {formatDate(t.createdAt)}</small><p>{t.body}</p>{t.replies.map(r=><p key={r.id}><strong>{r.author.name}: </strong>{r.body}</p>)}</div>)}{role!=='viewer'&&<form onSubmit={submitSuggestionComment}><label htmlFor={`${headingId}-suggestion-comment`}>Bình luận đề xuất</label><textarea id={`${headingId}-suggestion-comment`} value={suggestionComment} onChange={e=>setSuggestionComment(e.target.value)} maxLength={4000}/><FieldError id={`${headingId}-suggestion-comment-error`} message={fieldErrors['suggestion-comment']}/><button className="button secondary small" disabled={!!busy}>Gửi bình luận đề xuất</button></form>}</div></div> : <><section className="suggestion-start-card"><strong>{suggestionDraft?.active?'Bạn đang soạn đề xuất':suggestionDraft?.hasDraft?'Bạn có bản nháp chưa gửi':'Đề xuất chỉnh sửa'}</strong><p>{suggestionDraft?.active?'Sửa trực tiếp trên bản nháp và dùng nút Gửi đề xuất phía trên.':suggestionDraft?.canStart?'Sửa bản nháp riêng, gửi cho nhóm duyệt. Tài liệu chung không đổi cho đến khi đề xuất được chấp nhận.':'Bạn có thể xem các đề xuất hiện có. Quyền xem không cho phép tạo đề xuất.'}</p>{suggestionDraft?.canStart&&!suggestionDraft.active&&<button type="button" className="button primary" disabled={suggestionDraft.busy} onClick={suggestionDraft.onStart}><GitCompareArrows size={16}/>{suggestionDraft.busy?'Đang mở…':suggestionDraft.hasDraft?'Tiếp tục bản nháp':'Bắt đầu đề xuất'}</button>}{suggestionDraft?.active&&<button type="button" className="button secondary" onClick={onClose}>Quay lại bản nháp</button>}<small>Chữ thêm: <span className="suggestion-legend-added">màu xanh</span> · Chữ xóa: <span className="suggestion-legend-deleted">gạch ngang</span></small></section><div className="suggestion-list-heading"><strong>Đề xuất của nhóm</strong><span>{suggestions.filter(s=>s.status==='open').length} chờ duyệt</span></div><label className="suggestion-author-filter" hidden={suggestionAuthors.length===0}>Lọc tác giả đề xuất<select aria-label="Tác giả đề xuất" value={suggestionAuthor} onChange={e=>setSuggestionAuthor(e.target.value)}><option value="all">Tất cả tác giả</option>{suggestionAuthors.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>{canWrite&&suggestions.some(s=>s.status==='open')&&<div className="review-decision-actions"><button className="button secondary small" disabled={!!busy||!saved} onClick={()=>void prepareBulk('reject')}>Từ chối tất cả</button><button className="button primary small" disabled={!!busy||!saved} onClick={()=>void prepareBulk('accept')}>Chấp nhận tất cả</button></div>}{bulkConfirm&&<div className="review-restore-confirm"><p>Xác nhận {bulkConfirm.decision==='accept'?'chấp nhận':'từ chối'} {bulkConfirm.ids.length} đề xuất đang mở của mọi tác giả?</p><button className="button secondary small" onClick={()=>setBulkConfirm(null)}>Hủy</button><button className="button primary small" disabled={!!busy||!saved} onClick={()=>void decideBulk()}>Xác nhận xử lý tất cả</button></div>}{visibleSuggestions.length ? <div className="review-item-list">{visibleSuggestions.map(suggestion => <button type="button" className="review-list-item" key={suggestion.id} disabled={Boolean(busy)} onClick={() => void openSuggestion(suggestion)}><span className="review-list-icon"><GitCompareArrows size={18} /></span><span><strong>{suggestion.title}</strong><small>{suggestion.author.name} · {formatDate(suggestion.createdAt)}</small><em className={`review-state review-state-${suggestion.status}`}>{suggestion.status === 'open' ? 'Chờ xem xét' : suggestion.status === 'accepted' ? 'Đã chấp nhận' : 'Đã từ chối'}</em></span></button>)}</div> : <EmptyReview icon={GitCompareArrows} title="Chưa có đề xuất">Các thay đổi đề xuất được xem xét trước khi đưa vào tài liệu chung.</EmptyReview>}</> : selectedVersion ? <div className="review-detail"><button type="button" className="text-button" onClick={() => { setSelectedVersion(null); setRestoreRevision(null); }}><ChevronLeft size={15} />Các phiên bản</button><h3>{selectedVersion.name}</h3><p className="review-detail-meta">{selectedVersion.author.name} · {formatDate(selectedVersion.createdAt)} · Bản {selectedVersion.revision}</p>{selectedVersion.pageLayout && <p className="review-detail-meta">{selectedVersion.pageLayout.size} · {selectedVersion.pageLayout.landscape ? 'Ngang' : 'Dọc'} · Lề {selectedVersion.pageLayout.top}/{selectedVersion.pageLayout.right}/{selectedVersion.pageLayout.bottom}/{selectedVersion.pageLayout.left} mm</p>}{selectedVersion.experimentalOrder==='blocked'&&<Notice>Còn xung đột thứ tự; bản xem trước dưới đây là nội dung vật lý, không phải thứ tự đã duyệt.</Notice>}{selectedVersion.experimentalOrder==='ready'&&<p>Bản xem trước theo thứ tự logic đã lưu.</p>}{selectedVersion.content && <div className="review-version-preview"><RichPreview content={selectedVersion.content} /></div>}<VersionHistoryActions key={selectedVersion.id} basePath={basePath} documentId={documentId} branchId={branchId} selected={selectedVersion} base={comparisonBase} onBase={()=>{setComparisonBase(selectedVersion);setSelectedVersion(null);setRestoreRevision(null);}}/>{canWrite && (restoreRevision === null ? <button type="button" className="button secondary small" disabled={Boolean(busy) || !saved} onClick={() => void prepareRestore()}><RotateCcw size={14} />Khôi phục phiên bản</button> : <div className="review-restore-confirm"><Notice tone="info">Nội dung và thiết lập trang sẽ được khôi phục trong một phiên bản mới. Lịch sử trước đó vẫn được giữ.</Notice><div className="review-decision-actions"><button type="button" className="button secondary small" disabled={Boolean(busy)} onClick={() => setRestoreRevision(null)}>Hủy</button><button type="button" className="button primary small" disabled={Boolean(busy) || !saved} onClick={() => void restoreVersion()}><RotateCcw size={14} />Xác nhận khôi phục</button></div></div>)}</div> : <>{canWrite && <form noValidate className="review-version-form" onSubmit={createVersion}><label htmlFor={`${headingId}-version`}><Save size={15} />Đặt tên phiên bản</label><input id={`${headingId}-version`} name="name" aria-label="Tên phiên bản" aria-invalid={fieldErrors.version ? true : undefined} aria-describedby={fieldErrors.version ? `${headingId}-version-error` : undefined} disabled={busy === 'version'} value={versionName} onChange={event => { clearField('version'); setVersionName(event.target.value); }} placeholder="Ví dụ: Hoàn thành chương 1" /><FieldError id={`${headingId}-version-error`} message={fieldErrors.version} /><button className="button primary small" disabled={Boolean(busy) || !saved}><Save size={14} />Lưu phiên bản</button><p className="review-hint">Lưu từ nội dung trên máy chủ. Chờ trạng thái đã lưu trước khi tạo mốc.</p></form>}<VersionHistoryList key={basePath} basePath={basePath} onOpen={v=>void openVersion(v)} base={comparisonBase} refreshKey={String(historyRefresh)+':'+(versions[0]?.id??'')}/></>}
    </div>
  </section>;
}
