"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Clock3, FileText, FlaskConical, FolderOpen, LogOut, PanelLeftClose, PanelLeftOpen, Users, Star, Trash2, UserRound, LockKeyhole, ChevronUp } from "lucide-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { useFocusLayer } from '@/lib/use-focus-layer';
import { useMediaQuery } from '@/lib/use-media-query';
import { api, errorMessage, type User } from "@/lib/api";
import { Brand } from "./brand";
import { AccountSettings } from "./account-settings";
import { AppPresence } from './app-presence';
import {clearWorkspaceRequest} from '@/lib/workspace-ai-request';

const ShellMenuContext = createContext<{ open: boolean; openMenu: () => void } | null>(null);

export function WorkspaceMenuButton() {
  const menu = useContext(ShellMenuContext);
  if (!menu) return null;
  return <button type="button" className="icon-button workspace-menu-trigger" onClick={menu.openMenu} aria-label="Mở menu" aria-expanded={menu.open} aria-controls="workspace-menu"><PanelLeftOpen size={20} /></button>;
}

export function Shell({ user: initialUser, children, documentTitle, directory }: { user: User; children: React.ReactNode; documentTitle?: string; directory?: { filter: string; onFilter: (filter: string) => void } }) {
  const pathname = usePathname();
  const [user,setUser]=useState(initialUser);
  useEffect(()=>setUser(initialUser),[initialUser]);
  const [account,setAccount]=useState<"profile"|"password"|null>(null);
  const [accountOpen,setAccountOpen]=useState(false);
  const accountMenu=useRef<HTMLDivElement>(null);
  function closeAccountMenu(){
    accountMenu.current?.hidePopover?.();
    setAccountOpen(false);
  }
  function showAccount(event:React.MouseEvent<HTMLButtonElement>){
    const menu=accountMenu.current;
    if(!menu)return;
    if(accountOpen){closeAccountMenu();return;}
    const box=event.currentTarget.getBoundingClientRect();
    if(menu.showPopover)menu.showPopover();
    else {
      menu.removeAttribute('popover');
      menu.style.display='grid';
      setAccountOpen(true);
    }
    const width=menu.offsetWidth,height=menu.offsetHeight;
    menu.style.left=Math.max(8,Math.min(box.right-width,window.innerWidth-width-8))+"px";
    menu.style.top=Math.max(8,Math.min(box.top-height-6>=8?box.top-height-6:box.bottom+6,window.innerHeight-height-8))+"px";
  }
  function openAccount(kind:"profile"|"password"){closeAccountMenu();setSidebarOpen(false);setAccount(kind);}
  useEffect(()=>{closeAccountMenu();},[pathname]);
  useEffect(()=>{
    const menu=accountMenu.current;
    if(!menu||typeof menu.showPopover==='function')return;
    menu.style.display=accountOpen?'grid':'none';
    if(!accountOpen)return;
    const outside=(event:PointerEvent)=>{
      if(event.target instanceof Element&&!menu.contains(event.target)&&!event.target.closest('.account-avatar-trigger'))closeAccountMenu();
    };
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')closeAccountMenu();};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',escape);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',escape);};
  },[accountOpen]);
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);
  const compact = useMediaQuery('(max-width: 1024px)');
  const documentView = pathname.startsWith('/documents/');
  const drawer = compact || documentView;
  useFocusLayer(sidebar, drawer && sidebarOpen, () => setSidebarOpen(false), { priority: 70 });
  useEffect(() => { if (!drawer) setSidebarOpen(false); }, [drawer]);
  const [logoutError, setLogoutError] = useState("");
  async function logout() {
    try { await api("/auth/logout", { method: "POST" }); clearWorkspaceRequest(user.id); router.replace("/login"); }
    catch (error) { setLogoutError(errorMessage(error)); }
  }
  return <ShellMenuContext.Provider value={{ open: sidebarOpen, openMenu: () => setSidebarOpen(true) }}><div className={`app-shell ${documentView ? 'document-shell' : 'directory-shell'}`}>
    <AppPresence userId={user.id} />
    {sidebarOpen && <button className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-label="Đóng menu" />}
    <aside ref={sidebar} id="workspace-menu" tabIndex={-1} role={drawer && sidebarOpen ? 'dialog' : undefined} aria-modal={drawer && sidebarOpen ? true : undefined} aria-label="Menu không gian làm việc" className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
      <div className="sidebar-brand"><Brand /><button className="icon-button mobile-only" onClick={() => setSidebarOpen(false)} aria-label="Đóng menu"><PanelLeftClose size={20} /></button></div>

      <p className="nav-label">TÀI LIỆU</p>
      <nav className="main-nav" aria-label="Điều hướng chính">
        {([{ id: 'all', label: 'Tất cả tài liệu', Icon: FolderOpen }, { id: 'owned', label: 'Tài liệu của tôi', Icon: FileText }, { id: 'shared', label: 'Được chia sẻ', Icon: Users }, { id: 'recent', label: 'Gần đây', Icon: Clock3 }, { id: 'favorite', label: 'Yêu thích', Icon: Star }, { id: 'folders', label: 'Thư mục', Icon: FolderOpen }, { id: 'trash', label: 'Thùng rác cá nhân', Icon: Trash2 }] as const).map(({ id, label, Icon }) => directory ? <button type="button" key={id} className={directory.filter === id ? 'nav-item active' : 'nav-item'} aria-pressed={directory.filter === id} onClick={() => { directory.onFilter(id); setSidebarOpen(false); }}><Icon size={18} />{label}</button> : <Link key={id} onClick={()=>setSidebarOpen(false)} href={id==="all"?"/":"/?filter="+id} className="nav-item"><Icon size={18}/>{label}</Link>)}
        <Link onClick={() => setSidebarOpen(false)} href="/lab" className={pathname === "/lab" ? "nav-item active" : "nav-item"}><FlaskConical size={18} />Phòng thí nghiệm</Link>
      </nav>

      <div className="sidebar-bottom">{logoutError && <p className="inline-error">{logoutError}</p>}<button type="button" className="user-profile account-profile-trigger" onClick={showAccount} aria-label="Mở menu tài khoản" aria-haspopup="dialog" aria-expanded={accountOpen}><span className="avatar">{user.name.charAt(0).toUpperCase()}</span><span className="account-profile-copy"><strong>{user.name}</strong><small title={user.email}>{user.email}</small></span><ChevronUp size={16}/></button></div>
    </aside>
    <div className="main-column">
      {!documentView && <header className="topbar"><div className="topbar-breadcrumb"><button className="icon-button mobile-only" onClick={() => setSidebarOpen(true)} aria-label="Mở menu" aria-expanded={sidebarOpen} aria-controls="workspace-menu"><PanelLeftOpen size={20} /></button><span>Không gian làm việc</span><span className="breadcrumb-slash">/</span><strong>{documentTitle || (pathname === "/lab" ? "Phòng thí nghiệm" : "Tài liệu")}</strong></div><button type="button" className="topbar-user-avatar account-avatar-trigger" onClick={showAccount} title={user.name} aria-label={`Tài khoản ${user.name}`} aria-haspopup="dialog" aria-expanded={accountOpen}>{user.name.charAt(0).toUpperCase()}</button></header>}
      {children}
    </div>
    <div ref={accountMenu} className="account-menu" popover="auto" role="dialog" aria-label="Menu tài khoản" onToggle={e=>setAccountOpen(e.currentTarget.matches(':popover-open'))}>
      <div className="account-menu-identity"><strong>{user.name}</strong><small>{user.email}</small></div>
      <button type="button" onClick={()=>openAccount("profile")}><UserRound size={16}/>Thông tin cá nhân</button>
      <button type="button" onClick={()=>openAccount("password")}><LockKeyhole size={16}/>Đổi mật khẩu</button>
      <hr/><button type="button" className="account-logout" onClick={()=>{closeAccountMenu();void logout();}}><LogOut size={16}/>Đăng xuất</button>
    </div>
    {account&&<AccountSettings key={account} user={user} initial={account} onClose={()=>setAccount(null)} onUpdated={setUser}/>}

  </div></ShellMenuContext.Provider>;
}
