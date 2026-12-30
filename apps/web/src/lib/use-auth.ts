"use client";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "next/navigation";
import { api, ApiError, errorMessage, type User } from "./api";

export function useAuth(trackSession=false) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    let suspended = false;
    let pending: AbortController | undefined;
    const load = (reset=false) => {
      if (suspended) return;
      pending?.abort();
      const controller = new AbortController();
      pending = controller;
      if(reset){setUser(null);setLoading(true);setError("");}
      api<{ user: User }>("/auth/me",{signal:controller.signal,cache:'no-store'}).then(data => {
        if (mounted&&!controller.signal.aborted){setUser(data.user);setError("");}
      }).catch(error => {
        if (!mounted||controller.signal.aborted)return;
        setUser(null);
        if (error instanceof ApiError && error.status === 401) {
          if(/^\/documents\/[0-9a-f-]{36}$/i.test(window.location.pathname))try{sessionStorage.setItem('converge-auth-return',window.location.pathname+window.location.search+window.location.hash);}catch{}
          router.replace('/login');
        } else setError(errorMessage(error));
      }).finally(() => {
        if (pending===controller)pending=undefined;
        if (mounted&&!controller.signal.aborted) setLoading(false);
      });
    };
    const refresh=()=>load();
    const sessionChanged=(event:StorageEvent)=>{if(event.key==='converge-session-change')load(true);};
    const suspend = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      suspended = true;
      pending?.abort();
      // Clear private UI before the browser freezes this document.
      flushSync(() => {
        setUser(null);
        setLoading(true);
        setError("");
      });
    };
    const restored = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      suspended = false;
      load(true);
    };
    const visible=()=>{if(document.visibilityState==='visible')refresh();};
    let timer:number|undefined;
    load();
    if(trackSession){
      window.addEventListener('storage',sessionChanged);
      window.addEventListener('pagehide',suspend);
      window.addEventListener('pageshow',restored);
      window.addEventListener('focus',refresh);
      document.addEventListener('visibilitychange',visible);
      // Session cookies can also change outside the app's sign-in form.
      timer=window.setInterval(()=>{if(!pending&&document.visibilityState==='visible')refresh();},10000);
    }
    return () => {
      mounted=false;
      pending?.abort();
      window.removeEventListener('storage',sessionChanged);
      window.removeEventListener('pagehide',suspend);
      window.removeEventListener('pageshow',restored);
      window.removeEventListener('focus',refresh);
      document.removeEventListener('visibilitychange',visible);
      window.clearInterval(timer);
    };
  }, [router,trackSession]);
  return { user, loading, error };
}
