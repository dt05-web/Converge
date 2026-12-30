"use client";
import { useEffect } from 'react';

/** Keep app presence alive on the dashboard as well as inside an editor. */
export function AppPresence({ userId }: { userId: string }) {
  useEffect(() => {
    let socket: WebSocket | null = null;
    let destroyed = false;
    let denied = false;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let retry = 1000;
    function connect() {
      if (destroyed || denied || (socket && socket.readyState <= WebSocket.OPEN)) return;
      const sync = process.env.NEXT_PUBLIC_SYNC_URL;
      const url = sync ? new URL(sync, location.href) : new URL(`${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.hostname}${location.port === '3000' ? ':3388' : location.port ? `:${location.port}` : ''}/presence`);
      url.pathname = '/presence'; url.search = ''; url.hash = '';
      const current = new WebSocket(url);
      socket = current;
      current.onopen = () => { retry = 1000; current.send(JSON.stringify({ type: 'ping', at: Date.now() })); };
      current.onerror = () => {};
      current.onclose = (event) => {
        if (socket !== current) return;
        socket = null;
        if ([1008, 4003, 4403].includes(event.code)) denied = true;
        if (!destroyed && !denied) { reconnect = setTimeout(connect, retry); retry = Math.min(15000, retry * 2); }
      };
    }
    connect();
    const heartbeat = setInterval(() => { if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'ping', at: Date.now() })); }, 15000);
    const online = () => connect();
    window.addEventListener('online', online);
    return () => { destroyed = true; clearInterval(heartbeat); clearTimeout(reconnect); window.removeEventListener('online', online); socket?.close(); };
  }, [userId]);
  return null;
}
