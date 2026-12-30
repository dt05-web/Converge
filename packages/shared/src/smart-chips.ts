import {Node} from '@tiptap/core';
export const CHIP_KINDS=['person','document','folder','date','event','place','dropdown','placeholder','task','link'] as const;
export type ChipKind=typeof CHIP_KINDS[number];
export type ChipData={kind:ChipKind;label:string;detail:string;options:string;target:string;assignee:string;due:string};
const cleanText=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u001f\u007f]/u.test(v);
function validChipDate(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===value;}
export type EventInfo={start:string;end:string;location:string};
export type PlaceInfo={address:string};
const validInstant=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
export function eventInfo(options:string):EventInfo|null{
 try{const a=JSON.parse(options);if(!a||!validInstant(a.start)||!validInstant(a.end)||a.end<=a.start||!cleanText(a.location,300))return null;return {start:a.start,end:a.end,location:a.location};}catch{return null;}
}
export function placeInfo(options:string):PlaceInfo|null{
 try{const a=JSON.parse(options);if(!a||!cleanText(a.address,300)||!a.address.trim())return null;return {address:a.address.trim()};}catch{return null;}
}
export function mapsChipUrl(address:string,directions=false){
 const u=new URL(directions?'https://www.google.com/maps/dir/':'https://www.google.com/maps/search/');
 u.searchParams.set('api','1');u.searchParams.set(directions?'destination':'query',address);return u.href;
}
export function eventCalendarFile(chip:ChipData,uid:string,stamp:string){
 const data=eventInfo(chip.options);if(chip.kind!=='event'||!data||!/^[a-zA-Z0-9-]{1,100}$/.test(uid)||!validInstant(stamp))throw Error('Invalid event');
 const escape=(s:string)=>s.replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
 const utc=(s:string)=>s.replace(/[-:]/g,'').replace(/\.\d{3}Z$/,'Z');
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Converge//Smart Chip//VI','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+uid+'@converge','DTSTAMP:'+utc(stamp),'DTSTART:'+utc(data.start),'DTEND:'+utc(data.end),'SUMMARY:'+escape(chip.label),'DESCRIPTION:'+escape(chip.detail),'LOCATION:'+escape(data.location),'END:VEVENT','END:VCALENDAR'];
 const encoder=new TextEncoder();
 return lines.map(line=>{let result='',part='',bytes=0;for(const char of line){const size=encoder.encode(char).length;if(bytes+size>75){result+=part+'\r\n';part=' ';bytes=1;}part+=char;bytes+=size;}return result+part;}).join('\r\n')+'\r\n';
}
// Import one bounded UTC event. Reject recurring, all-day and TZID-based
// events rather than silently converting their schedule to a wrong time.
export function readCalendarEvent(raw:string){
 if(raw.length>64000)throw Error('Calendar file too large');
 const lines=raw.replace(/\r\n[ \t]|\n[ \t]/g,'').split(/\r?\n/);
 if(lines.filter(l=>l==='BEGIN:VEVENT').length!==1||lines.filter(l=>l==='END:VEVENT').length!==1)throw Error('Select a calendar with one event');
 const startIndex=lines.indexOf('BEGIN:VEVENT'),endIndex=lines.indexOf('END:VEVENT');
 if(endIndex<=startIndex||!lines.includes('BEGIN:VCALENDAR')||!lines.includes('END:VCALENDAR'))throw Error('Invalid calendar');
 const values=new Map<string,string>();
 for(const line of lines.slice(startIndex+1,endIndex)){
  if(/^(RRULE|RDATE|EXDATE|RECURRENCE-ID|DURATION|BEGIN|END)(?:[;:]|$)/i.test(line))throw Error('Unsupported calendar event');
  const i=line.indexOf(':');if(i<0)continue;const key=line.slice(0,i).toUpperCase();
  if(/^(DTSTART|DTEND);/.test(key))throw Error('Unsupported timezone or all-day event');
  if(['DTSTART','DTEND','SUMMARY','DESCRIPTION','LOCATION'].includes(key)){if(values.has(key))throw Error('Duplicate calendar field');values.set(key,line.slice(i+1));}
 }
 function instant(key:string){
  const v=values.get(key)??'';const m=v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if(!m)throw Error('UTC start/end required');
  const iso=m[1]+'-'+m[2]+'-'+m[3]+'T'+m[4]+':'+m[5]+':'+m[6]+'.000Z';
  if(!validInstant(iso))throw Error('Invalid date');return iso;
 }
 const unescape=(s:string)=>s.replace(/\\([nN,;\\])/g,(_,c)=>c.toLowerCase()==='n'?' ':c);
 const event={start:instant('DTSTART'),end:instant('DTEND'),location:unescape(values.get('LOCATION')??'')};
 const chip=readChip({kind:'event',label:unescape(values.get('SUMMARY')??''),detail:unescape(values.get('DESCRIPTION')??''),options:JSON.stringify(event),target:'',assignee:'',due:''});
 if(!chip)throw Error('Invalid calendar metadata');return chip;
}
export function readChip(value:unknown):ChipData|null{
 if(!value||typeof value!=='object'||Array.isArray(value))return null;
 const a=value as ChipData;const assignee=a.assignee??'',due=a.due??'';
 if(!(CHIP_KINDS as readonly string[]).includes(a.kind)||!cleanText(a.label,160)||!a.label.trim()||!cleanText(a.detail,500)||!cleanText(a.target,500)||!cleanText(a.options,2000))return null;
 if(a.kind==='dropdown'){
  let choices:unknown;try{choices=JSON.parse(a.options);}catch{return null;}
  if(!Array.isArray(choices)||choices.length<2||choices.length>20||choices.some(v=>!cleanText(v,80)||!String(v).trim())||new Set(choices).size!==choices.length||!choices.includes(a.label))return null;
 }else if(a.kind==='task'){if(!['open','done'].includes(a.options))return null;}else if(a.kind==='event'){if(a.options&&!eventInfo(a.options))return null;}else if(a.kind==='place'){if(a.options&&!placeInfo(a.options))return null;}else if(a.options!=='')return null;
 if(a.kind==='task'){if(!cleanText(assignee,80)||(assignee&&!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(assignee))||!cleanText(due,10)||(due&&!validChipDate(due)))return null;}else if(assignee||due)return null;
 if(a.kind==='date'){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(a.label))return null;
  const date=new Date(a.label+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==a.label)return null;
 }
 if(['person','document','folder'].includes(a.kind)){
  if(!/^[a-z0-9][a-z0-9_-]{0,79}$/i.test(a.target))return null;
 }else if(a.kind==='link'){
  try{const url=new URL(a.target);if(url.protocol!=='https:'||url.username||url.password)return null;}catch{return null;}
 }else if(a.target!=='')return null;
 return {kind:a.kind,label:a.label,detail:a.detail,options:a.options,target:a.target,assignee,due};
}
export function chipText(value:unknown){const chip=readChip(value);return chip?chip.label:'';}
export const SmartChip=Node.create({
 name:'smartChip',group:'inline',inline:true,atom:true,selectable:true,
 addAttributes(){return Object.fromEntries(['kind','label','detail','options','target','assignee','due'].map(key=>[key,{default:'',rendered:false}]));},
 parseHTML(){return [{tag:'span[data-converge-chip]',getAttrs:el=>{try{return readChip(JSON.parse(el.getAttribute('data-converge-chip')??''))??false;}catch{return false;}}}];},
 renderHTML({node}){
  const chip=readChip(node.attrs);
  return ['span',{'data-converge-chip':JSON.stringify(chip),class:'document-smart-chip','data-chip-kind':chip?.kind??'invalid','data-chip-status':chip?.kind==='task'?chip.options:undefined,title:chip?[chip.label,chip.detail].filter(Boolean).join(' — '):'Chip không hợp lệ'},chip?.label??''];
 },
 renderText({node}){return chipText(node.attrs);}
});
