"use client";
import {useEffect,useId} from 'react';

/** Delegated tooltips for application chrome, never document content. */
export function ControlTooltips(){
 const id=useId();
 useEffect(()=>{
  const tip=document.createElement('div');tip.id=id;tip.className='control-tooltip';tip.setAttribute('role','tooltip');tip.hidden=true;document.body.append(tip);
  let target:HTMLElement|null=null,originalTitle:string|null=null,descriptionAdded=false,showTimer:number|undefined,hideTimer:number|undefined;
  const clear=()=>{window.clearTimeout(showTimer);window.clearTimeout(hideTimer);};
  function restore(){
   clear();tip.hidden=true;
   if(target){
    if(originalTitle!==null&&!target.hasAttribute('title'))target.setAttribute('title',originalTitle);
    if(descriptionAdded){const ids=(target.getAttribute('aria-describedby')??'').split(/\s+/).filter(x=>x&&x!==id);if(ids.length)target.setAttribute('aria-describedby',ids.join(' '));else target.removeAttribute('aria-describedby');}
   }target=null;originalTitle=null;descriptionAdded=false;
  }
  function position(){
   if(!target||tip.hidden)return;if(!target.isConnected||!target.getClientRects().length){restore();return;}
   const r=target.getBoundingClientRect(),v=window.visualViewport,l=(v?.offsetLeft??0)+8,t=(v?.offsetTop??0)+8,right=l+(v?.width??innerWidth)-16,bottom=t+(v?.height??innerHeight)-16;
   if(r.right<l||r.left>right||r.bottom<t||r.top>bottom){restore();return;}
   tip.style.maxWidth=Math.max(80,Math.min(280,right-l))+'px';const b=tip.getBoundingClientRect();tip.style.left=Math.max(l,Math.min(r.left+(r.width-b.width)/2,right-b.width))+'px';tip.style.top=Math.max(t,Math.min(r.bottom+b.height+8<=bottom?r.bottom+6:r.top-b.height-6,bottom-b.height))+'px';
  }
  function control(e:EventTarget|null){
   if(!(e instanceof Element))return null;const el=e.closest<HTMLElement>('button[title],button[aria-label],select[title],input[title],a[title]');
   if(!el||el.closest('.document-prose,.rich-preview,.document-print-projection')||!el.closest('.document-shell,.modal,.app-shell,.auth-page'))return null;
   return el;
  }
  function show(el:HTMLElement){
   if(target===el){window.clearTimeout(hideTimer);return;}
   restore();const label=el.getAttribute('aria-label')?.trim(),title=el.getAttribute('title')?.trim();const value=title||label;if(!value)return;
   target=el;originalTitle=el.getAttribute('title');if(originalTitle!==null)el.removeAttribute('title');tip.textContent=value;
   showTimer=window.setTimeout(()=>{
    if(target!==el||!el.isConnected)return;tip.hidden=false;position();
    if(label&&value!==label){const ids=(el.getAttribute('aria-describedby')??'').split(/\s+/).filter(Boolean);if(!ids.includes(id)){el.setAttribute('aria-describedby',[...ids,id].join(' '));descriptionAdded=true;}}
   },220);
  }
  function leave(){window.clearTimeout(showTimer);hideTimer=window.setTimeout(restore,150);}
  const over=(e:PointerEvent)=>{if(e.pointerType==='touch')return;const el=control(e.target);if(el)show(el);else if(e.target===tip)window.clearTimeout(hideTimer);};
  const out=(e:PointerEvent)=>{if(target&&target.contains(e.target as Node)&&!target.contains(e.relatedTarget as Node)&&e.relatedTarget!==tip&&document.activeElement!==target)leave();};
  const focus=(e:FocusEvent)=>{const el=control(e.target);if(el&&el.matches(':focus-visible'))show(el);else if(target)restore();};
  const blur=(e:FocusEvent)=>{if(e.target===target)restore();};
  const key=(e:KeyboardEvent)=>{if(e.key==='Escape')restore();};
  const down=()=>restore();
  tip.addEventListener('pointerleave',leave);document.addEventListener('pointerover',over);document.addEventListener('pointerout',out);document.addEventListener('focusin',focus);document.addEventListener('focusout',blur);document.addEventListener('keydown',key);document.addEventListener('pointerdown',down,true);window.addEventListener('resize',position);window.addEventListener('scroll',position,true);window.visualViewport?.addEventListener('resize',position);window.visualViewport?.addEventListener('scroll',position);
  return()=>{restore();tip.remove();document.removeEventListener('pointerover',over);document.removeEventListener('pointerout',out);document.removeEventListener('focusin',focus);document.removeEventListener('focusout',blur);document.removeEventListener('keydown',key);document.removeEventListener('pointerdown',down,true);window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);window.visualViewport?.removeEventListener('resize',position);window.visualViewport?.removeEventListener('scroll',position);};
 },[id]);
 return null;
}
