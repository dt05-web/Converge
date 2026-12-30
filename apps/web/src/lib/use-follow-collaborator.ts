'use client';
import {useEffect,useState} from 'react';
import type {Editor} from '@tiptap/react';
import {relativePositionToAbsolutePosition,ySyncPluginKey} from '@tiptap/y-tiptap';
import type {CollaborationSession} from '@converge/collaboration';
import * as Y from 'yjs';

/** Follow is a local viewport preference, never a CRDT edit or identity proof. */
export function useFollowCollaborator(editor:Editor|null,session:CollaborationSession){
 const [target,setTarget]=useState<string|null>(null);
 const [waiting,setWaiting]=useState(false);
 useEffect(()=>{
   if(!target||!editor){setWaiting(false);return;}
   let frame=0,lastPos:number|null=null;
   const stop=()=>setTarget(null);
   function measure(){
     frame=0;
     if(!editor||editor.isDestroyed)return;
     const peers=session.getSnapshot().peers.filter(p=>p.user.id===target&&p.expiresAt>Date.now());
     if(!peers.length){stop();return;}
     // Awareness is cosmetic and may contain multiple sessions of one user.
     // Do not pick an arbitrary tab when the target cursor is ambiguous.
     const states=[...session.awareness.getStates()].filter(([id,s])=>id!==session.doc.clientID&&s.user?.id===target&&s.cursor?.head);
     if(states.length!==1){setWaiting(true);lastPos=null;return;}
     const sync=ySyncPluginKey.getState(editor.state);
     if(!sync?.binding){setWaiting(true);return;}
     try{
       const head=Y.createRelativePositionFromJSON(states[0]![1].cursor.head);
       const pos=relativePositionToAbsolutePosition(session.doc,sync.type,head,sync.binding.mapping);
       if(pos===null||pos<0||pos>editor.state.doc.content.size){setWaiting(true);lastPos=null;return;}
       setWaiting(false);
       if(pos===lastPos)return;
       lastPos=pos;
       const rect=editor.view.coordsAtPos(pos);
       const scroller=editor.view.dom.closest<HTMLElement>('.document-paper-wrap');
       if(!scroller)return;
       const bounds=scroller.getBoundingClientRect();
       scroller.scrollBy({top:rect.top-bounds.top-bounds.height*.45,behavior:'instant'});
     }catch{setWaiting(true);lastPos=null;}
   }
   function schedule(){if(!frame)frame=requestAnimationFrame(measure);}
   function key(e:KeyboardEvent){if(e.key==='Escape'||e.target instanceof Node&&editor?.view.dom.contains(e.target))stop();}
   const host=editor.view.dom.closest('.document-paper-wrap');
   host?.addEventListener('pointerdown',stop);host?.addEventListener('wheel',stop,{passive:true});host?.addEventListener('touchstart',stop,{passive:true});
   window.addEventListener('keydown',key,true);
   session.awareness.on('change',schedule);editor.on('transaction',schedule);
   const unsubscribe=session.subscribe(schedule);
   const interval=window.setInterval(schedule,1000);
   schedule();
   return()=>{cancelAnimationFrame(frame);window.clearInterval(interval);unsubscribe();session.awareness.off('change',schedule);editor.off('transaction',schedule);host?.removeEventListener('pointerdown',stop);host?.removeEventListener('wheel',stop);host?.removeEventListener('touchstart',stop);window.removeEventListener('keydown',key,true);};
 },[target,editor,session]);
 return {target,waiting,follow:setTarget,stop:()=>setTarget(null)};
}
