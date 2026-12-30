import {useEffect,useState} from 'react';
import {isIMEKey} from './ime-keyboard';
import type {Editor} from '@tiptap/react';
import {Plugin,PluginKey} from '@tiptap/pm/state';
import type {EditorCommand} from './editor-commands';
export const shortcutActions=[['bold','Chữ đậm'],['italic','Chữ nghiêng'],['underline','Gạch chân'],['alignCenter','Căn giữa'],['bullets','Danh sách dấu đầu dòng'],['pageBreak','Ngắt trang']] as const satisfies readonly (readonly [EditorCommand,string])[];
export type ShortcutAction=typeof shortcutActions[number][0];
export type Preferences={replace:boolean;autocorrect:boolean;replacements:{from:string;to:string}[];shortcuts:Partial<Record<ShortcutAction,string>>};
export const defaultPreferences:Preferences={replace:false,autocorrect:false,replacements:[{from:'(c)',to:'©'},{from:'(r)',to:'®'},{from:'(tm)',to:'™'}],shortcuts:{}};
const corrections:Record<string,string>={teh:'the',adn:'and',recieve:'receive',thier:'their',becuase:'because'};
export function parsePreferences(value:unknown):Preferences{
 const v=value&&typeof value==='object'?value as Partial<Preferences>:{};
 const replacements=Array.isArray(v.replacements)?v.replacements.filter(r=>r&&typeof r.from==='string'&&r.from.length>0&&r.from.length<=80&&!/\s/.test(r.from)&&typeof r.to==='string'&&r.to.length>0&&r.to.length<=160&&!/[\r\n]/.test(r.to)).slice(0,100):defaultPreferences.replacements;
 const shortcuts:Preferences['shortcuts']={};const used=new Set<string>();
 for(const [action] of shortcutActions){const s=v.shortcuts?.[action];if(typeof s==='string'&&/^[1-9]$/.test(s)&&!used.has(s)){shortcuts[action]=s;used.add(s);}}
 return {replace:v.replace===true,autocorrect:v.autocorrect===true,replacements,shortcuts};
}
export function useWritingPreferences(userId:string){
 const key='converge:writing-preferences:'+userId;
 const [value,setValue]=useState<Preferences>(defaultPreferences);
 useEffect(()=>{try{setValue(parsePreferences(JSON.parse(localStorage.getItem(key)??'null')));}catch{setValue(defaultPreferences);}},[key]);
 function save(next:Preferences){const parsed=parsePreferences(next);setValue(parsed);try{localStorage.setItem(key,JSON.stringify(parsed));}catch{}}
 return {value,save};
}
export function replacementFor(prefix:string,delimiter:string,p:Preferences,lang:string){
 if(!/^[ \u00a0.,;!?]$/.test(delimiter))return;
 const token=prefix.match(/\S+$/)?.[0];if(!token)return;
 const explicit=p.replace?p.replacements.find(r=>r.from===token):undefined;
 if(explicit)return {from:token,to:explicit.to};
 if(p.autocorrect&&lang.startsWith('en')){const lower=token.toLowerCase();const corrected=corrections[lower];if(corrected&&(/^[a-z]+$/.test(token)||/^[A-Z][a-z]+$/.test(token)))return {from:token,to:token[0]===token[0]?.toUpperCase()?corrected[0]!.toUpperCase()+corrected.slice(1):corrected};}
}
const replacementKey=new PluginKey('converge-local-replacements');
export function useLocalReplacements(editor:Editor|null,p:Preferences,editable:boolean){
 useEffect(()=>{
  if(!editor||editor.isDestroyed||!editable||(!p.replace&&!p.autocorrect))return;
  const plugin=new Plugin({key:replacementKey,props:{handleTextInput(view,from,to,text){
   if(view.composing||!editor.isEditable||from!==to)return false;
   const at=view.state.doc.resolve(from);
   if(!at.parent.isTextblock||at.parent.type.name==='codeBlock'||at.marks().some(m=>m.type.name==='code'||m.type.name==='link'))return false;
   // Preserve node/mark boundaries: don't rewrite across an inline atom or mixed formatting.
   const before=at.nodeBefore;if(!before?.isText)return false;
   const candidate=replacementFor(before.text??'',text,p,view.dom.getAttribute('lang')??'vi');
   if(!candidate)return false;
   const start=from-candidate.from.length;
   if(start<at.start()||view.state.doc.textBetween(start,from)!==candidate.from)return false;
   if(start>at.start()&&!/\s/.test(view.state.doc.textBetween(start-1,start)))return false;
   const tr=view.state.tr.insertText(candidate.to+text,start,to);
   view.dispatch(tr);return true;
  }}});
  editor.registerPlugin(plugin);return()=>{if(!editor.isDestroyed)editor.unregisterPlugin(replacementKey);};
 },[editor,p,editable]);
}
export function customShortcut(event:Pick<KeyboardEvent,'ctrlKey'|'metaKey'|'altKey'|'shiftKey'|'code'|'isComposing'>&{keyCode?:number;key?:string},p:Preferences):ShortcutAction|undefined{
 if(isIMEKey(event)||event.ctrlKey||event.metaKey||!event.altKey||!event.shiftKey)return;
 const digit=event.code.match(/^Digit([1-9])$/)?.[1];if(!digit)return;
 return shortcutActions.find(([a])=>p.shortcuts[a]===digit)?.[0];
}
