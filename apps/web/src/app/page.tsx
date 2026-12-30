"use client";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import { Clock3, FileText, Grid2X2, List, MoreHorizontal, Plus, Search, Users, SlidersHorizontal, Upload, ChevronDown, X, HardDrive, Star, FolderOpen, Sparkles, Eye, Pencil, Copy, FolderInput, Trash2, RotateCcw, StarOff } from "lucide-react";
import { api, ApiError, errorMessage, formatDate, roleLabel, type DocumentRecord, type RichContent } from "@/lib/api";
import { useAuth } from "@/lib/use-auth";
import {workspaceRequest,workspaceStatus} from "@/lib/workspace-ai-request";
import { documentTemplates, templateContent, templatePageLayout,isAcademicTemplate } from "@/lib/document-templates";
import { LocalDocumentStore } from "@converge/collaboration";
import * as Y from "yjs";
import { DEFAULT_PAGE,readContent,contentToText } from "@converge/shared";
import { readDefaultPage } from "@/lib/page-settings";
import { DirectoryFolders, FolderOptions, folderHidden, folderPath, moveDocuments, type FolderRecord } from "@/components/directory-folders";
import { Shell } from "@/components/shell";
import { RecoveryNotifications } from "@/components/recovery-notifications";
import { RichPreview } from "@/components/rich-preview";
import { Loading, Modal, Notice } from "@/components/ui";
import { useRouter } from "next/navigation";

import { FieldError, textFieldError } from "@/components/field-validation";

export default function DashboardPage() {
  const { user, loading, error: authError } = useAuth();
  const [aiStatus,setAiStatus]=useState('');
  useEffect(()=>{
    if(!user)return;
    const job=workspaceRequest(user.id);
    const update=()=>setAiStatus(workspaceStatus(user.id));
    update();
    job?.listeners.add(update);
    return()=>{job?.listeners.delete(update);};
  },[user]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [contentQuery,setContentQuery]=useState("");
  const [matches,setMatches]=useState<string[]|null>(null);
  const [searching,setSearching]=useState(false);
  const [pageIndex,setPageIndex]=useState(0);
  const [previews,setPreviews]=useState<Record<string,string>>({});
  const [preview,setPreview]=useState<{title:string;text:string;content?:RichContent}|null>(null);
  const [importFile,setImportFile]=useState<File|null>(null);
  const [offline,setOffline]=useState(false);
  const [lastRefresh,setLastRefresh]=useState("");
  const [localDocs,setLocalDocs]=useState<Record<string,number>>({});
  const [localOnly,setLocalOnly]=useState(false);
  const [advancedOpen,setAdvancedOpen]=useState(false);
  useEffect(()=>{
    const selector=".directory-dashboard details.document-card-actions[open]";
    const position=(details:HTMLDetailsElement)=>{
      const trigger=details.querySelector("summary"),menu=details.querySelector<HTMLElement>(".document-action-menu");if(!trigger||!menu)return;
      const v=window.visualViewport,left=(v?.offsetLeft??0)+8,top=(v?.offsetTop??0)+8,right=left+(v?.width??innerWidth)-16,bottom=top+(v?.height??innerHeight)-16;
      const anchor=trigger.getBoundingClientRect();
      if(anchor.bottom<top||anchor.top>bottom||anchor.right<left||anchor.left>right){details.open=false;return;}
      menu.style.maxWidth=Math.max(0,right-left)+"px";menu.style.maxHeight=Math.max(0,bottom-top)+"px";
      const w=menu.offsetWidth,h=menu.offsetHeight;
      menu.style.left=Math.max(left,Math.min(anchor.right-w,right-w))+"px";
      menu.style.top=Math.max(top,Math.min(anchor.bottom+4+h<=bottom?anchor.bottom+4:anchor.top-h-4,bottom-h))+"px";
    };
    const reposition=()=>document.querySelectorAll<HTMLDetailsElement>(selector).forEach(position);
    const toggle=(event:Event)=>{const el=event.target;if(!(el instanceof HTMLDetailsElement)||!el.matches(".directory-dashboard details.document-card-actions"))return;if(el.open){document.querySelectorAll<HTMLDetailsElement>(selector).forEach(other=>{if(other!==el)other.open=false;});position(el);}};
    const close=(event:PointerEvent)=>{if(!(event.target instanceof Node))return;document.querySelectorAll<HTMLDetailsElement>(selector).forEach(menu=>{if(!menu.contains(event.target as Node))menu.open=false;});};
    const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape"||event.defaultPrevented)return;const menu=document.querySelector<HTMLDetailsElement>(selector);if(menu){event.preventDefault();menu.open=false;menu.querySelector("summary")?.focus();}};
    document.addEventListener("toggle",toggle,true);document.addEventListener("pointerdown",close);document.addEventListener("keydown",escape);
    window.addEventListener("resize",reposition);window.addEventListener("scroll",reposition,true);window.visualViewport?.addEventListener("resize",reposition);
    return()=>{document.removeEventListener("toggle",toggle,true);document.removeEventListener("pointerdown",close);document.removeEventListener("keydown",escape);window.removeEventListener("resize",reposition);window.removeEventListener("scroll",reposition,true);window.visualViewport?.removeEventListener("resize",reposition);};
  },[]);
  const [bulkAction,setBulkAction]=useState<"favorite"|"unfavorite"|"trash"|"restore"|null>(null);
  useEffect(()=>{const update=()=>setOffline(!navigator.onLine);update();window.addEventListener("offline",update);window.addEventListener("online",update);return()=>{window.removeEventListener("offline",update);window.removeEventListener("online",update);};},[]);
  const [filter, setFilter] = useState("all");
  useEffect(()=>{const apply=()=>{const value=new URLSearchParams(window.location.search).get("filter");if(value&&["all","owned","shared","recent","favorite","folders","trash"].includes(value)){setFilter(value);setFolder("");setSelected([]);}};apply();window.addEventListener("popstate",apply);return()=>window.removeEventListener("popstate",apply);},[]);
  const [folder, setFolder] = useState("");
  const [folders,setFolders]=useState<FolderRecord[]>([]);
  const [selected,setSelected]=useState<string[]>([]);
  const [destination,setDestination]=useState("");
  const [ownerSearch,setOwnerSearch]=useState("");
  const [roleFilter,setRoleFilter]=useState("");
  const [since,setSince]=useState("");
  const [sort, setSort] = useState<"recent" | "name" | "created">("recent");
  const [view, setView] = useState<"grid" | "list">("list");
  const [dialog, setDialog] = useState<{ kind: "create" | "rename" | "delete" | "folder" | "copy" | "import" | "sharedTrash" | "purge"; document?: DocumentRecord } | null>(null);
  const [templateId,setTemplateId]=useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState("");
  const validationId = useId();
  const searchError = textFieldError(search, { label: "Nội dung tìm tài liệu", min: 0, max: 180, trim: false });
  const router = useRouter();
  const refresh = useCallback(async () => {
    try { const [d,f]=await Promise.all([api<{documents:DocumentRecord[]}>("/documents"),api<{folders:FolderRecord[]}>("/folders")]);setDocuments(d.documents);setFolders(f.folders);setLastRefresh(new Date().toISOString());setError(""); }
    catch (error) { if(error instanceof ApiError&&(error.status===401||error.status===403)){setDocuments([]);setFolders([]);setPreviews({});setPreview(null);setLocalDocs({});}setError(errorMessage(error)); } finally { setFetching(false); }
  }, []);
  useEffect(() => { if (user) void refresh(); }, [user, refresh]);
  useEffect(()=>{if(!user)return;const online=()=>{setMatches(null);setPreviews({});void refresh();};window.addEventListener("online",online);return()=>window.removeEventListener("online",online);},[user,refresh]);
  const [folderLinkResolved,setFolderLinkResolved]=useState(false);
  useEffect(()=>{if(fetching||!user||folderLinkResolved)return;setFolderLinkResolved(true);const id=new URLSearchParams(window.location.search).get('folder');if(!id)return;if(folders.some(f=>f.id===id&&!folderHidden(folders,id))){setFilter('folders');setFolder(id);}else{setError('Không có quyền truy cập thư mục này hoặc thư mục không còn khả dụng.');}},[fetching,user,folderLinkResolved,folders]);
  useEffect(()=>{if(!user)return;let active=true;void (async()=>{const store=new LocalDocumentStore();try{const result:Record<string,number>={};for(const d of documents){const cached=await store.load(`${user.id}:${d.id}:${d.mainBranchId}`);if(cached?.state?.length)result[d.id]=cached.updatedAt;}if(active)setLocalDocs(result);}catch{if(active)setLocalDocs({});}finally{store.close();}})();return()=>{active=false;};},[user,documents,offline]);
  const visible = useMemo(() => documents.filter(document => (!localOnly||localDocs[document.id]!==undefined) && (matches===null||matches.includes(document.id)) && document.title.toLocaleLowerCase("vi").includes(search.toLocaleLowerCase("vi")) && (!ownerSearch||(document.ownerName??"").toLocaleLowerCase("vi").includes(ownerSearch.toLocaleLowerCase("vi"))) && (!roleFilter||document.role===roleFilter) && (!since||Date.parse(document.updatedAt)>=Date.parse(since+"T00:00:00+07:00")) && (filter === "trash" ? !!(document.trashedAt||document.sharedTrashedAt) : !document.trashedAt && !document.sharedTrashedAt && !folderHidden(folders,document.folderId) && (filter === "all" || filter === "recent" || (filter === "owned" && document.role === "owner") || (filter === "shared" && document.role !== "owner") || (filter === "favorite" && document.favorite) || (filter === "folders" && (document.folderId??"")===folder)))).sort((a, b) => sort === "name" && filter !== "recent" ? a.title.localeCompare(b.title, "vi") : sort==="created"&&filter!=="recent"?Date.parse(b.createdAt)-Date.parse(a.createdAt):Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), [documents, search, filter, sort, folder,folders,ownerSearch,roleFilter,since,matches,localOnly,localDocs]);
  const pageSize=20,pageCount=Math.max(1,Math.ceil(visible.length/pageSize)),pageNumber=Math.min(pageIndex,pageCount-1);
  const pageDocuments=useMemo(()=>visible.slice(pageNumber*pageSize,(pageNumber+1)*pageSize),[visible,pageNumber]);
  useEffect(()=>{setPageIndex(0);setSelected([]);},[search,contentQuery,ownerSearch,roleFilter,since,sort,filter,folder,localOnly]);
  useEffect(()=>{if(!user||offline||view!=="grid"||!pageDocuments.length)return;let active=true;api<{previews:Record<string,string>}>("/documents/previews",{method:"POST",body:JSON.stringify({ids:pageDocuments.map(d=>d.id)})}).then(data=>{if(active)setPreviews(data.previews);}).catch(()=>{if(active)setPreviews(Object.fromEntries(pageDocuments.map(d=>[d.id,"Không tải được bản xem trước."])));});return()=>{active=false;};},[user,offline,view,pageDocuments]);
  async function searchContent(){if(offline||searching)return;const query=contentQuery.trim();if(!query){setMatches(null);return;}setSearching(true);setError("");try{const found:string[]=[];for(let i=0;i<documents.length;i+=100){const result=await api<{matches:string[]}>("/documents/content-search",{method:"POST",body:JSON.stringify({query,ids:documents.slice(i,i+100).map(d=>d.id)})});found.push(...result.matches);}setMatches(found);setPageIndex(0);}catch(e){setError(errorMessage(e));}finally{setSearching(false);}}
  async function showPreview(d:DocumentRecord){if(offline){if(!user||!localDocs[d.id]){setError("Chưa có bản lưu cục bộ cho tài liệu này.");return;}try{const store=new LocalDocumentStore();const doc=new Y.Doc();try{const cached=await store.load(`${user.id}:${d.id}:${d.mainBranchId}`);if(!cached)throw new Error("Bản cục bộ không còn tồn tại.");Y.applyUpdate(doc,cached.state);const content=readContent(doc);setPreview({title:d.title+" (bản cục bộ)",text:contentToText(content).slice(0,1000),content:content as RichContent});}finally{doc.destroy();store.close();}}catch(e){setError(errorMessage(e));}return;}try{const data=await api<{content:RichContent}>(`/documents/${d.id}/branches/${d.mainBranchId}/content`);if(!data.content)throw new Error("Tài liệu không còn khả dụng.");setPreview({title:d.title,text:contentToText(data.content).slice(0,1000),content:data.content});}catch(e){setError(errorMessage(e));}}
  async function runBulk(action:"favorite"|"unfavorite"|"trash"|"restore"){if(busy||offline||!selected.length)return;setBusy(true);try{await api("/folders/organize-documents",{method:"POST",body:JSON.stringify({action,documents:documents.filter(d=>selected.includes(d.id)).map(d=>({id:d.id,expectedRevision:d.organizationRevision??0}))})});setSelected([]);setBulkAction(null);await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
  function openDialog(kind: "create" | "rename" | "delete" | "folder" | "copy" | "import" | "sharedTrash" | "purge", document?: DocumentRecord) { if(offline){setError("Đang ngoại tuyến: chỉ xem danh sách đã tải.");return;}setImportFile(null);setTemplateId("");setDestination(document?.folderId??""); setTitle(kind==="purge"||kind==="import"?"":kind==="copy"?((document?.title??"").slice(0,167)+" (bản sao)"):kind === "folder" ? "" : document?.title || ""); setTitleError(""); setError(""); setDialog({ kind, document }); }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!dialog || busy || offline) return;
    setError("");
    const error = dialog.kind === "delete" || dialog.kind==="folder" || dialog.kind==="sharedTrash" || dialog.kind==="purge" || dialog.kind==="import" ? "" : textFieldError(title, { label: "Tên tài liệu", min: dialog.kind === "create" ? 0 : 1, max: 180 });
    setTitleError(error);
    if (error) return;
    setBusy(true);
    try {
      if(dialog.kind==="import"){
        if(!importFile)throw new Error("Chọn tệp từ máy tính.");
        const file=importFile;let content:import("@converge/shared").DocumentContent;let geometry:object={};
        const assets=(await import('@/lib/word-import-assets')).createWordImportAssets();
        if(/\.docx$/i.test(file.name)){const imported=await (await import("@/lib/word-file")).importWordContent(file,assets.store);content=imported.content;geometry={...imported.initialGeometry,...imported.initialRunning};}
        else if(/\.txt$/i.test(file.name)&&file.size<=500000){const raw=await file.text();content={type:"doc",content:raw.replace(/\r\n?/g,"\n").split("\n").map(text=>({type:"paragraph",...(text?{content:[{type:"text",text}]}:{})}))};}
        else throw new Error("Chỉ hỗ trợ DOCX tối đa 10 MB hoặc TXT tối đa 500 KB.");
        const docTitle=(title.trim()||file.name.replace(/\.(docx|txt)$/i,"")).slice(0,180);
        const {document}=await api<{document:DocumentRecord}>("/documents",{method:"POST",body:JSON.stringify({title:docTitle||"Tài liệu nhập",content,importAssets:assets.envelope(),pageLayout:{...DEFAULT_PAGE,...readDefaultPage(user!.id),...geometry},folderId:filter==="folders"&&folder?folder:undefined})});router.push(`/documents/${document.id}`);
      }else if(dialog.kind==="sharedTrash"){
        const d=dialog.document!;await api(`/documents/${d.id}/shared-trash`,{method:"PATCH",body:JSON.stringify({trashed:!d.sharedTrashedAt,expectedRevision:d.trashRevision??0})});await refresh();
      }else if(dialog.kind==="purge"){
        if(title!=="DELETE")throw new Error("Nhập DELETE để xác nhận.");
        const d=dialog.document!;await api(`/documents/${d.id}`,{method:"DELETE",body:JSON.stringify({confirmation:title,expectedRevision:d.trashRevision??0})});await refresh();
      }else if (dialog.kind === "create") {
        const { document } = await api<{ document: DocumentRecord }>("/documents", { method: "POST", body: JSON.stringify({ title: title.trim() || documentTemplates.find(t=>t.id===templateId)?.title || "Tài liệu chưa đặt tên", pageLayout: templatePageLayout(templateId,user ? readDefaultPage(user.id) : undefined), folderId: filter==="folders"&&folder?folder:undefined, content: templateId ? templateContent(templateId,title.trim() || documentTemplates.find(t=>t.id===templateId)!.title) : undefined }) });
        router.push(`/documents/${document.id}`);
      } else if(dialog.kind==="copy"){
        const source=dialog.document!;
        const data=await api<{branches:{id:string;revision:number;isMain:boolean}[]}>(`/documents/${source.id}`);
        const branch=data.branches.find(b=>b.isMain);if(!branch)throw new Error("Không tìm thấy nhánh chính.");
        await api(`/documents/${source.id}/copy`,{method:"POST",body:JSON.stringify({title:title.trim(),branchId:branch.id,expectedRevision:branch.revision,folderId:destination||null})});await refresh();
      } else if (dialog.kind === "rename") {
        await api(`/documents/${dialog.document!.id}`, { method: "PATCH", body: JSON.stringify({ title: title.trim() }) }); await refresh();
      } else if (dialog.kind === "folder") { await moveDocuments([dialog.document!],destination); await refresh(); } else { await api(`/documents/${dialog.document!.id}/organization`, { method:"PATCH", body:JSON.stringify({trashed:true}) }); await refresh(); }
      setDialog(null);
    } catch (error) {
      if (error instanceof ApiError && error.fieldErrors.title) setTitleError(error.fieldErrors.title);
      else setError(errorMessage(error));
    } finally { setBusy(false); }
  }
  const recent = useMemo(() => documents.filter(d=>!d.trashedAt&&!d.sharedTrashedAt&&!folderHidden(folders,d.folderId)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3), [documents,folders]);
  const activeFilters=Number(Boolean(ownerSearch))+Number(Boolean(roleFilter))+Number(Boolean(since))+Number(localOnly)+Number(matches!==null);
  const hasFilter=Boolean(search)||activeFilters>0;
  function clearFilters(){setSearch("");setOwnerSearch("");setRoleFilter("");setSince("");setMatches(null);setContentQuery("");setLocalOnly(false);}
  const filterTitle = filter === "favorite" ? "Tài liệu yêu thích" : filter === "folders" ? "Thư mục" : filter === "trash" ? "Thùng rác (cá nhân và chung)" : filter === "owned" ? "Tài liệu của tôi" : filter === "shared" ? "Được chia sẻ" : filter === "recent" ? "Tài liệu gần đây" : "Tất cả tài liệu";
  async function organize(document: DocumentRecord, changes: {favorite?:boolean;trashed?:boolean}) {
    if (busy||offline) return; setBusy(true); setError("");
    try { await api(`/documents/${document.id}/organization`, {method:"PATCH",body:JSON.stringify(changes)}); await refresh(); } catch(e) {setError(errorMessage(e));} finally {setBusy(false);}
  }
  async function batchMove(ids:string[],target:string){if(busy||offline)return;const docs=documents.filter(d=>ids.includes(d.id));if(docs.length!==ids.length||!docs.length)return;setBusy(true);setError("");try{await moveDocuments(docs,target);setSelected([]);await refresh();}catch(e){setError(errorMessage(e));}finally{setBusy(false);}}
  function actions(document: DocumentRecord, context: string) {
    return <details className="document-card-actions" onKeyDown={event => { if (event.key === "Escape" && event.currentTarget.open) { event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}>
      <summary className="icon-button" aria-label={`Thao tác với ${document.title} (${context})`} title="Thao tác tài liệu"><MoreHorizontal size={20} /></summary>
      <div className="document-action-menu"><button type="button" className="text-button" disabled={offline&&!localDocs[document.id]} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");void showPreview(document);}}><Eye size={15} aria-hidden="true"/>Xem trước</button>{document.role==="owner"&&<button type="button" className="text-button" disabled={offline||busy} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("sharedTrash",document);}}>{document.sharedTrashedAt?<RotateCcw size={15}/>:<Trash2 size={15}/>}<span>{document.sharedTrashedAt?"Khôi phục cho mọi thành viên":"Đưa vào thùng rác chung"}</span></button>}{document.role==="owner"&&document.sharedTrashedAt&&<button type="button" className="text-button danger-text" disabled={offline||busy} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("purge",document);}}><Trash2 size={15}/>Xóa vĩnh viễn</button>}{document.trashedAt ? <button type="button" className="text-button" disabled={busy} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");void organize(document,{trashed:false});}}><RotateCcw size={15}/>Khôi phục</button> : !document.sharedTrashedAt&&<><button type="button" className="text-button" disabled={busy||offline} onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");void organize(document,{favorite:!document.favorite});}}><Star size={15}/>{document.favorite?"Bỏ yêu thích":"Thêm yêu thích"}</button><button type="button" className="text-button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("folder",document);}}><FolderInput size={15}/>Chuyển vào thư mục</button><button type="button" className="text-button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("copy",document);}}><Copy size={15}/>Sao chép sang thư mục</button>{(document.role === "owner" || document.role === "editor") && <button type="button" className="text-button" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("rename",document);}}><Pencil size={15}/>Đổi tên</button>}<button type="button" className="text-button danger-text" onClick={event=>{event.currentTarget.closest("details")?.removeAttribute("open");openDialog("delete",document);}}><Trash2 size={15}/>Chuyển vào thùng rác</button></>}</div>
    </details>;
  }
  if (loading) return <Loading />;
  if (!user) return authError ? <main className="standalone-error"><Notice>{authError}</Notice><Link className="button secondary" href="/login">Về trang đăng nhập</Link></main> : <Loading label="Đang chuyển đến trang đăng nhập…" />;
  return <Shell user={user} directory={{ filter, onFilter: value=>{setFilter(value);setFolder("");setSelected([]);} }}><main className="dashboard directory-dashboard" data-directory-filter={filter}>
    <RecoveryNotifications />
    <div className="page-intro directory-welcome"><div className="directory-title"><h1>{filter==="all"?"Tài liệu của bạn":filterTitle}</h1><p>{filter==="folders"?"Sắp xếp tài liệu theo thư mục.":filter==="trash"?"Khôi phục hoặc quản lý các tài liệu đã xóa.":filter==="shared"?"Những tài liệu bạn được mời cộng tác.":"Quản lý và cộng tác trên tài liệu."}</p></div><div className="directory-primary-actions"><Link className="button secondary" data-ai-status={aiStatus||undefined} aria-label={aiStatus||"Hỏi Converge AI"} href="/assistant"><Sparkles size={17}/><span aria-live="polite">{aiStatus||<>Hỏi <span className="directory-ai-brand">Converge </span>AI</>}</span></Link><button className="button secondary" disabled={offline} onClick={()=>openDialog("import")}><Upload size={17}/>Nhập tệp</button><button className="button primary directory-create" disabled={offline} onClick={()=>openDialog("create")}><Plus size={19}/>Tạo tài liệu</button></div></div>
    <div className="directory-search-toolbar">
      <div className="search-box"><Search size={19}/><input aria-label="Tìm tài liệu" aria-invalid={Boolean(searchError)} aria-describedby={searchError ? `${validationId}-search` : undefined} placeholder="Tìm theo tên tài liệu…" value={search} onChange={event=>setSearch(event.target.value)}/>{search&&<button type="button" className="directory-search-clear" aria-label="Xóa tìm kiếm" onClick={()=>setSearch("")}><X size={16}/></button>}</div>
      <button type="button" className="button secondary directory-filter-toggle" aria-expanded={advancedOpen} aria-controls="directory-advanced" onClick={()=>setAdvancedOpen(v=>!v)}><SlidersHorizontal size={17}/>Bộ lọc{activeFilters>0&&<span className="directory-filter-count">{activeFilters}</span>}<ChevronDown size={14}/></button>
      {hasFilter&&<button className="button secondary small directory-clear-filters" type="button" onClick={clearFilters}>Xóa bộ lọc</button>}
    </div>
    <section id="directory-advanced" aria-label="Tìm kiếm và bộ lọc nâng cao" className="directory-filter-panel" hidden={!advancedOpen}>
<form className="directory-content-search" onSubmit={e=>{e.preventDefault();void searchContent();}}><label>Tìm nội dung <input aria-label="Tìm nội dung tài liệu" disabled={searching} maxLength={180} value={contentQuery} onChange={e=>{setContentQuery(e.target.value);setMatches(null);}}/></label><button className="button secondary small" disabled={offline||searching}>Tìm nội dung</button>{matches!==null&&<button type="button" className="button secondary small" onClick={()=>{setMatches(null);setContentQuery("");}}>Xóa tìm nội dung</button>}</form>
      <div className="directory-advanced-filters" ><label><input type="checkbox" aria-label="Có bản lưu ngoại tuyến" checked={localOnly} onChange={e=>setLocalOnly(e.target.checked)}/> Có bản lưu ngoại tuyến</label><label>Chủ sở hữu <input aria-label="Tìm theo chủ sở hữu" value={ownerSearch} maxLength={180} onChange={e=>setOwnerSearch(e.target.value)} /></label><label>Quyền <select aria-label="Lọc quyền truy cập" value={roleFilter} onChange={e=>setRoleFilter(e.target.value)}><option value="">Tất cả quyền</option>{(["owner","editor","commenter","viewer"] as const).map(r=><option key={r} value={r}>{roleLabel(r)}</option>)}</select></label><label>Chỉnh sửa từ ngày <input aria-label="Chỉnh sửa từ ngày" type="date" value={since} onChange={e=>setSince(e.target.value)}/></label></div>
    </section>
    {offline&&<Notice>Đang ngoại tuyến — danh sách đã tải lúc {lastRefresh?formatDate(lastRefresh):"chưa có dữ liệu"}. Chỉ tìm/lọc danh sách đã tải và xem bản lưu cục bộ; thao tác máy chủ cần kết nối.</Notice>}
    <FieldError id={`${validationId}-search`} message={searchError} />
    {error && !dialog && <><Notice>{error}</Notice><button type="button" className="button secondary small dashboard-retry" onClick={() => { setFetching(true); void refresh(); }} disabled={fetching}>Tải lại danh sách</button></>}
    <section className="dashboard-overview recent-documents" aria-label="Tiếp tục làm việc" hidden={filter !== "all" || hasFilter || advancedOpen || (!fetching&&!recent.length)}>
      <h2>Tiếp tục làm việc</h2>
      {fetching ? <Loading label="Đang tải tài liệu…" /> : recent.length ? <div className="recent-document-grid">{recent.map(document => <article className="recent-document-card" key={document.id}>
        <Link href={`/documents/${document.id}`} className="recent-document-link"><span className="document-icon"><FileText size={24} strokeWidth={1.6} /></span><h3 title={document.title}>{document.title}</h3><span className="recent-date">Cập nhật {formatDate(document.updatedAt)}</span><span className="recent-role">{document.role !== "owner" && <Users size={13} />}{roleLabel(document.role)}</span></Link>{actions(document, "gần đây")}
      </article>)}</div> : <p className="recent-empty">Tài liệu đã cập nhật gần đây sẽ xuất hiện tại đây.</p>}
    </section>
    <section className="documents-section" aria-label="Danh sách tài liệu">
      <div className="documents-controls directory-list-heading"><div className="directory-list-title"><h2>{filter==="folders"?"Tài liệu trong thư mục":filter==="all"?"Tất cả tài liệu":"Danh sách tài liệu"}</h2><span className="directory-result-count">{fetching?"":visible.length+" tài liệu"}</span></div><div className="document-view-controls">{filter==="folders" && <select aria-label="Chọn thư mục" value={folder} onChange={e=>{setFolder(e.target.value);setSelected([]);}}><FolderOptions folders={folders}/></select>}<label className="document-sort"><span className="sr-only">Sắp xếp</span><select aria-label="Sắp xếp tài liệu" value={filter === "recent" ? "recent" : sort} disabled={filter === "recent"} onChange={event => setSort(event.target.value as "name"|"recent"|"created")}><option value="recent">Sửa gần đây</option><option value="name">Tên A–Z</option><option value="created">Tạo gần đây</option></select></label><div className="document-view-switch" role="group" aria-label="Kiểu hiển thị"><button type="button" className="icon-button" aria-label="Dạng danh sách" title="Dạng danh sách" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={18} /></button><button type="button" className="icon-button" aria-label="Dạng lưới" title="Dạng lưới" aria-pressed={view === "grid"} onClick={() => setView("grid")}><Grid2X2 size={18} /></button></div></div></div>
      {(filter==="folders"||filter==="trash")&&<DirectoryFolders folders={folders} current={folder} trash={filter==="trash"} onSelect={id=>{setFolder(id);setSelected([]);}} onRefresh={refresh} onDrop={(ids,id)=>void batchMove(ids,id)}/>}
      <div className="directory-bulk" role="group" aria-label="Thao tác tài liệu đã chọn" data-selection={selected.length>0} hidden={!pageDocuments.length}>
        <div className="directory-selection-tools"><label className="directory-select-all"><input type="checkbox" disabled={!pageDocuments.length||busy} aria-label="Chọn tất cả tài liệu hiển thị" checked={pageDocuments.length>0&&pageDocuments.every(d=>selected.includes(d.id))} ref={el=>{if(el)el.indeterminate=pageDocuments.some(d=>selected.includes(d.id))&&!pageDocuments.every(d=>selected.includes(d.id));}} onChange={e=>setSelected(e.target.checked?pageDocuments.map(d=>d.id):[])}/> Chọn tất cả</label><span className="directory-selection-count" role="status">{selected.length>0?selected.length+" đã chọn":"Chưa chọn tài liệu"}</span></div>
        <div className="directory-bulk-actions">
        {filter!=="trash"&&<><div className="directory-bulk-move"><select aria-label="Đích di chuyển hàng loạt" disabled={!selected.length||busy||offline} value={destination} onChange={e=>setDestination(e.target.value)}><FolderOptions folders={folders}/></select><button className="button secondary small" aria-label="Di chuyển đã chọn" title="Di chuyển tài liệu đã chọn" disabled={!selected.length||busy||offline} onClick={()=>void batchMove(selected,destination)}><FolderInput size={16}/>Di chuyển</button></div></>}
        {filter==="trash"?<button className="button secondary small" aria-label="Khôi phục đã chọn (cá nhân)" disabled={!selected.length||busy||offline} onClick={()=>setBulkAction("restore")}><RotateCcw size={16}/>Khôi phục</button>:<><button className="button secondary small" aria-label="Yêu thích đã chọn" disabled={!selected.length||busy||offline} onClick={()=>void runBulk("favorite")}><Star size={16}/>Yêu thích</button><button className="button secondary small" aria-label="Bỏ yêu thích đã chọn" disabled={!selected.length||busy||offline} onClick={()=>void runBulk("unfavorite")}><StarOff size={16}/>Bỏ yêu thích</button><button className="button secondary small directory-bulk-trash" aria-label="Đưa đã chọn vào thùng rác cá nhân" disabled={!selected.length||busy||offline} onClick={()=>setBulkAction("trash")}><Trash2 size={16}/>Thùng rác</button></>}
        <button className="button ghost small" disabled={!selected.length||busy} onClick={()=>setSelected([])}><X size={15}/>Bỏ chọn</button></div>
      </div>
      {fetching ? <Loading label="Đang tải tài liệu…" /> : error && !documents.length ? null : visible.length ? <div className={`document-grid ${view === "list" ? "document-list" : ""}`}>
        {view === "list" && <div className="directory-table-header" aria-hidden="true"><span/><span>Tên tài liệu</span><span>Quyền</span><span>Cập nhật</span><span /></div>}
        {pageDocuments.map(document => <article data-selected={selected.includes(document.id)} className="document-card" key={document.id} draggable={filter!=="trash"&&!offline} onDragStart={e=>{e.dataTransfer.setData("application/x-converge-document-ids",JSON.stringify(selected.includes(document.id)?selected:[document.id]));e.dataTransfer.effectAllowed="move";}}>{<input className="directory-row-checkbox" type="checkbox" aria-label={"Chọn "+document.title} checked={selected.includes(document.id)} onChange={e=>setSelected(old=>e.target.checked?[...new Set([...old,document.id])]:old.filter(id=>id!==document.id))}/>}<Link href={`/documents/${document.id}`} className="document-card-link"><span className="directory-document-name"><span className={`document-icon ${document.role !== "owner" ? "shared" : ""}`}><FileText size={20} strokeWidth={1.6} /></span><h3 title={document.title}>{document.favorite&&<span className="directory-favorite" title="Yêu thích"><span className="sr-only">★ </span><Star size={13} fill="currentColor" aria-hidden="true"/></span>}{document.title}{document.folderName && <small className="document-folder-label"><FolderOpen size={12}/>{document.folderId?folderPath(folders,document.folderId):document.folderName}</small>}</h3>{localDocs[document.id]!==undefined&&<span className="directory-local-icon" title="Có bản lưu cục bộ; có thể chưa đồng bộ" aria-label="Có bản lưu cục bộ"><HardDrive size={14}/></span>}</span><span className="document-role"><span className="directory-role-pill" data-role={document.role}>{roleLabel(document.role)}</span>{document.ownerName&&document.role!=="owner"&&<small className="directory-owner" title={document.ownerName}>Chủ: {document.ownerName}</small>}</span><span className="document-card-meta"><Clock3 size={13} />{formatDate(document.updatedAt)}</span>{view==="grid"&&<div className="directory-thumbnail" aria-label={"Thumbnail "+document.title}>{previews[document.id]===undefined?"Đang tải xem trước…":previews[document.id]||"Tài liệu trống"}</div>}</Link>{actions(document, "danh sách")}</article>)}
      </div> : <div className="empty-state"><span className="empty-state-icon">{search ? <Search size={28} /> : <FileText size={30} strokeWidth={1.4} />}</span><h2>{hasFilter ? "Chưa tìm thấy tài liệu" : filter === "shared" ? "Chưa có tài liệu được chia sẻ" : "Chưa có tài liệu"}</h2><p>{hasFilter ? "Thử tìm với một tên khác hoặc thay đổi bộ lọc." : filter === "shared" ? "Tài liệu bạn được mời cộng tác sẽ xuất hiện ở đây." : "Tạo tài liệu mới để bắt đầu soạn thảo."}</p>{!hasFilter && filter !== "shared" && filter !== "trash" && <button className="button primary" onClick={() => openDialog("create")}><Plus size={17} />Tạo tài liệu đầu tiên</button>}</div>}
      {pageCount>1&&<nav className="directory-pagination" aria-label="Phân trang tài liệu"><button className="button secondary small" disabled={pageNumber===0} onClick={()=>{setPageIndex(pageNumber-1);setSelected([]);}}>Trang trước</button><span>Trang {pageNumber+1}/{pageCount} · {visible.length} tài liệu</span><button className="button secondary small" disabled={pageNumber===pageCount-1} onClick={()=>{setPageIndex(pageNumber+1);setSelected([]);}}>Trang sau</button></nav>}
    </section>
  </main>{preview&&<Modal wide title={"Xem trước: "+preview.title} onClose={()=>setPreview(null)}><div className="directory-preview-text">{preview.content?<RichPreview content={preview.content}/>:preview.text||"Tài liệu trống"}</div><p>Xem trước chỉ đọc, không sửa tài liệu. Bản cục bộ có thể chưa đồng bộ.</p></Modal>}{bulkAction&&<Modal title="Xác nhận thao tác hàng loạt" onClose={()=>setBulkAction(null)}><p>{bulkAction==="trash"?"Đưa":"Khôi phục"} {selected.length} tài liệu {bulkAction==="trash"?"vào thùng rác cá nhân":"khỏi thùng rác cá nhân"}. Không thay đổi quyền người khác.</p><button className="button primary" disabled={busy} onClick={()=>void runBulk(bulkAction)}>Xác nhận</button></Modal>}{dialog && <Modal title={dialog.kind === "create" ? "Tạo tài liệu mới" : dialog.kind === "rename" ? "Đổi tên tài liệu" : dialog.kind === "folder" ? "Chuyển vào thư mục" : dialog.kind==="copy"?"Sao chép sang thư mục":dialog.kind==="import"?"Nhập tài liệu từ máy tính":dialog.kind==="sharedTrash"?"Thùng rác chung":dialog.kind==="purge"?"Xóa vĩnh viễn":"Chuyển vào thùng rác cá nhân"} subtitle={dialog.kind === "delete" ? `Tài liệu “${dialog.document?.title}” sẽ được ẩn khỏi danh sách của bạn. Người cộng tác vẫn truy cập được và bạn có thể khôi phục.` : dialog.kind === "folder" ? "Chọn thư mục đích. Vị trí tài liệu của người cộng tác không thay đổi." : "Bạn có thể thay đổi tên tài liệu bất cứ lúc nào."} onClose={() => { if (!busy) setDialog(null); }}><form noValidate onSubmit={submit}>{error && <Notice>{error}</Notice>}{dialog.kind==="import"&&<label className="field">Tệp tài liệu<input type="file" aria-label="Tệp tài liệu" accept=".docx,.txt" onChange={e=>{const f=e.target.files?.[0]??null;setImportFile(f);if(f)setTitle(f.name.replace(/\.(docx|txt)$/i,""));}}/></label>}{dialog.kind==="sharedTrash"&&<p>{dialog.document?.sharedTrashedAt?"Khôi phục danh sách cho mọi thành viên.":"Ẩn tài liệu khỏi danh sách của mọi thành viên. Liên kết trực tiếp và quyền truy cập vẫn còn cho đến khi xóa vĩnh viễn."}</p>}{dialog.kind==="purge"&&<p>Xóa toàn bộ tài liệu, các nhánh và lịch sử đối với mọi thành viên. Không thể khôi phục trên máy chủ; hãy xác nhận mọi thành viên đã lưu các thay đổi ngoại tuyến. Nhập DELETE để xác nhận.</p>}{dialog.kind==="create" && <label className="field">Mẫu tài liệu<select aria-label="Mẫu tài liệu" value={templateId} onChange={e=>{setTemplateId(e.target.value);const t=documentTemplates.find(t=>t.id===e.target.value);if(t)setTitle(t.title);}}><option value="">Tài liệu trống</option>{documentTemplates.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select>{templateId&&<small>{documentTemplates.find(t=>t.id===templateId)?.description}{isAcademicTemplate(templateId)&&' · A4, Times New Roman 13pt, giãn dòng 1,5; lề trái 30 mm, phải 20 mm, trên/dưới 25 mm. Đây là mẫu tham khảo, có thể chỉnh theo quy định của trường.'}</small>}</label>}{(dialog.kind==="folder"||dialog.kind==="copy")&&<label className="field">Thư mục đích<select aria-label="Thư mục đích" value={destination} onChange={e=>setDestination(e.target.value)}><FolderOptions folders={folders}/></select></label>}{dialog.kind !== "delete" && dialog.kind!=="folder" && dialog.kind!=="sharedTrash" && <label className="field">{dialog.kind==="purge"?"Xác nhận DELETE":"Tên tài liệu"}<input name="title" aria-label={dialog.kind==="purge"?"Xác nhận DELETE":"Tên tài liệu"} autoFocus value={title} onChange={event => { setTitle(event.target.value); setTitleError(""); }}
        aria-invalid={Boolean(titleError)} aria-describedby={titleError ? `${validationId}-title` : undefined}
        placeholder={dialog.kind === "create" ? "Tài liệu chưa đặt tên" : "Ví dụ: Báo cáo nghiên cứu"} required={dialog.kind === "rename"} />
      <FieldError id={`${validationId}-title`} message={titleError} /></label>}<div className="modal-actions"><button type="button" className="button secondary" onClick={() => setDialog(null)} disabled={busy}>Hủy</button><button className={`button ${dialog.kind === "delete"||dialog.kind==="purge" ? "danger" : "primary"}`} disabled={busy||offline||(dialog.kind==="purge"&&title!=="DELETE")}>{busy ? "Đang xử lý…" : dialog.kind === "create" ? "Tạo & bắt đầu viết" : dialog.kind === "rename" ? "Lưu tên mới" : dialog.kind === "folder" ? "Chuyển" : dialog.kind==="copy"?"Sao chép":dialog.kind==="import"?"Nhập tài liệu":dialog.kind==="sharedTrash"?"Xác nhận":dialog.kind==="purge"?"Xóa vĩnh viễn":"Chuyển vào thùng rác"}</button></div></form></Modal>}</Shell>;
}
