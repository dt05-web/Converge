import {Node} from '@tiptap/core';

export const citationKinds=['book','journal','website','thesis','report','conference'] as const;
export const citationStyles=['APA','MLA','Chicago','IEEE'] as const;
export type CitationKind=typeof citationKinds[number];
export type CitationStyle=typeof citationStyles[number];
export type CitationSource={id:string;kind:CitationKind;authors:string;title:string;year:string;container:string;publisher:string;volume:string;issue:string;pages:string;url:string;doi:string;edition?:string;published?:string;accessed?:string;thesisType?:string;reportNumber?:string;place?:string};
export const citationFields=['authors','title','year','container','publisher','volume','issue','pages','url','doi'] as const;
export const citationExtraFields=['edition','published','accessed','thesisType','reportNumber','place'] as const;
function validCitationDate(value:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const date=new Date(value+'T00:00:00Z');return Number.isFinite(date.valueOf())&&date.toISOString().slice(0,10)===value;}
const identifier=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function normalizeDoi(value:string){return value.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i,'').replace(/^doi:\s*/i,'').toLowerCase();}
export function readCitationSource(value:unknown):CitationSource|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  if(typeof v.id!=='string'||!identifier.test(v.id)||!citationKinds.includes(v.kind as CitationKind))return null;
  const result={id:v.id,kind:v.kind} as CitationSource;
  for(const key of citationFields){
    const field=v[key]??'';
    if(typeof field!=='string'||field.length>(key==='url'?2048:500)||/[\x00-\x1f\x7f]/u.test(field))return null;
    result[key]=field.trim();
  }
  for(const key of citationExtraFields){
   const field=v[key]??'';
   if(typeof field!=='string'||field.length>180||/[\x00-\x1f\x7f]/.test(field))return null;
   const cleaned=field.trim();if(!cleaned)continue;
   if((key==='published'||key==='accessed')&&!validCitationDate(cleaned))return null;
   result[key]=cleaned;
  }
  if(result.published){if(result.year&&result.year!==result.published.slice(0,4))return null;result.year=result.published.slice(0,4);}
  if(!result.title||!result.authors.split(';').some(a=>a.trim())||result.year&&!/^\d{4}$/.test(result.year))return null;
  result.doi=normalizeDoi(result.doi);
  if(result.doi&&!/^10\.\d{4,9}\/[^\s]+$/i.test(result.doi))return null;
  if(result.url){try{if(!['http:','https:'].includes(new URL(result.url).protocol))return null;}catch{return null;}}
  return result;
}
export function citationStyle(value:unknown):CitationStyle|null{return citationStyles.includes(value as CitationStyle)?value as CitationStyle:null;}
export function duplicateCitation(a:CitationSource,b:CitationSource){
 const key=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi').replace(/\s+/g,' ').trim();
 const distinctEdition=!!a.edition&&!!b.edition&&key(a.edition)!==key(b.edition);
 return a.id!==b.id&&((!!a.doi&&a.doi===b.doi)||(!distinctEdition&&key(a.title)===key(b.title)&&key(a.authors)===key(b.authors)&&a.year===b.year));
}
function people(source:CitationSource){return source.authors.split(';').map(s=>s.trim()).filter(Boolean);}
function nameParts(person:string){
 // Explicit "Family, Given" is preferred, including Vietnamese compound names.
 // Braces indicate a literal institutional author; never abbreviate its words.
 if(/^\{[^{}]+\}$/.test(person))return {family:person.slice(1,-1),given:'',literal:true};
 const comma=person.indexOf(',');
 if(comma>=0)return {family:person.slice(0,comma).trim(),given:person.slice(comma+1).trim(),literal:false};
 const words=person.split(/\s+/);return {family:words.pop()||person,given:words.join(' '),literal:false};
}
function surname(person:string){return nameParts(person).family;}
function initials(given:string){return given.split(/\s+/).filter(Boolean).map(w=>w.split('-').map(x=>x?Array.from(x)[0]!.toLocaleUpperCase('en')+'.':'').join('-')).join(' ');}
function joinNames(names:string[],conjunction:string,serial=true){
 if(names.length<2)return names[0]??'';
 if(names.length===2)return names.join(conjunction);
 return names.slice(0,-1).join(', ')+(serial?',':'')+conjunction+names.at(-1);
}
function bibliographyAuthors(s:CitationSource,style:CitationStyle){
 const names=people(s).map(nameParts);
 const inverted=(n:typeof names[number])=>n.family+(n.given?', '+n.given:'');
 const normal=(n:typeof names[number])=>[n.given,n.family].filter(Boolean).join(' ');
 const abbreviated=(n:typeof names[number],first=false)=>first?[initials(n.given),n.family].filter(Boolean).join(' '):n.family+(n.given?', '+initials(n.given):'');
 if(style==='APA'){
  const all=names.map(n=>abbreviated(n));
  return all.length>20?all.slice(0,19).join(', ')+', … '+all.at(-1):joinNames(all,', & ',false);
 }
 if(style==='MLA')return names.length>2?inverted(names[0]!)+', et al.':names.length===2?inverted(names[0]!)+', and '+normal(names[1]!):inverted(names[0]!);
 if(style==='Chicago'){
  const all=names.map((n,i)=>i===0?inverted(n):normal(n));return all.length>6?all.slice(0,3).join(', ')+', et al.':joinNames(all,all.length===2?', and ':' and ');
 }
 return names.length>6?abbreviated(names[0]!,true)+' et al.':joinNames(names.map(n=>abbreviated(n,true)),' and ');
}
export type CitationDisambiguation={yearSuffix:string;titleHint:boolean;authorHint?:string;shortTitle?:string;titleQualifier?:string};
export function citationDisambiguations(sources:CitationSource[],style:CitationStyle){
 const result=new Map<string,CitationDisambiguation>(),groups=new Map<string,CitationSource[]>();
 const firstNames=new Map<string,Set<string>>();
 for(const s of sources){
  const n=nameParts(people(s)[0]!);if(n.literal)continue;
  const key=n.family.normalize('NFC').toLowerCase(),values=firstNames.get(key)??new Set<string>();
  values.add(n.given);firstNames.set(key,values);
 }
 const authorLabel=(s:CitationSource)=>{
  const basic=firstAuthorLabel(s);
  if(style!=='APA')return basic;
  const names=people(s).map(surname);
  if(names.length<3)return basic;
  const baseFirst=basic?basic.split(' et al.')[0]!:names[0]!;
  const rivals=sources.filter(t=>t.id!==s.id&&t.year===s.year&&people(t).length>=3&&JSON.stringify(people(t))!==JSON.stringify(people(s))&&(firstAuthorLabel(t)||surname(people(t)[0]!)+' et al.')===baseFirst+' et al.');
  if(!rivals.length)return basic;
  let count=1;
  while(count<names.length&&rivals.some(t=>people(t).map(surname).slice(0,count).join('\u0000')===names.slice(0,count).join('\u0000')))count++;
  const expanded=[baseFirst,...names.slice(1,count)];
  return names.length-count>=2?expanded.join(', ')+', et al.':joinNames([baseFirst,...names.slice(1)],', & ',false);
 };
 function firstAuthorLabel(s:CitationSource){
  const names=people(s).map(nameParts),n=names[0]!,others=firstNames.get(n.family.normalize('NFC').toLowerCase());
  if(style==='IEEE'||n.literal||!n.given||!others||others.size<2)return '';
  const initial=initials(n.given);
  if(style==='APA'&&![...others].some(g=>initials(g)!==initial))return '';
  const first=(style!=='APA'&&[...others].filter(g=>initials(g)===initial).length>1?n.given:initial)+' '+n.family;
  return names.length>2?first+' et al.':[first,...names.slice(1).map(p=>p.family)].join(style==='APA'?' & ':' and ');
 }
 for(const s of sources){
  const names=people(s).map(surname);const label=names.length>2?names[0]+' et al.':names.join(style==='APA'?' & ':' and ');
  const key=style==='MLA'?(authorLabel(s)||label):JSON.stringify([people(s),s.year]);
  const list=groups.get(key)??[];list.push(s);groups.set(key,list);
 }
 for(const list of groups.values()){
  const sorted=[...list].sort((a,b)=>compareCitationWorks(a,b,style));
  for(const [i,s] of sorted.entries()){
   const suffix=(n:number):string=>n<26?String.fromCharCode(97+n):suffix(Math.floor(n/26)-1)+String.fromCharCode(97+n%26);
   const titleHint=sorted.length>1&&style==='MLA';
   const prefix=s.title.split(/[:;—]/,1)[0]!.trim();
   const shortTitle=titleHint&&prefix&&prefix!==s.title&&!sorted.some(t=>t.id!==s.id&&t.title.toLowerCase().startsWith(prefix.toLowerCase()))?prefix:'';
   const sameTitle=titleHint?sorted.filter(t=>t.title.normalize('NFC').toLowerCase()===s.title.normalize('NFC').toLowerCase()):[];
   const unique=(field:(v:CitationSource)=>string)=>{const value=field(s);return value&&sameTitle.every(t=>t.id===s.id||field(t)!==value)?value:'';};
   const edition=sameTitle.length>1?unique(t=>t.edition?t.edition+' ed.':''):'';
   const titleQualifier=sameTitle.length>1?(edition||unique(t=>t.container)||unique(t=>t.publisher)||unique(t=>t.year)||unique(t=>t.doi)||unique(t=>t.url)):'';
   result.set(s.id,{yearSuffix:sorted.length>1&&(style==='APA'||style==='Chicago')?suffix(i):'',titleHint,authorHint:authorLabel(s),shortTitle,titleQualifier});
  }
 }
 return result;
}
const pagePrefix=(s:string)=>/[-–—,]/.test(s)?'pp. ':'p. ';
const dateLabel=(s:CitationSource,suffix='')=>(s.year||'n.d.')+(suffix?(!s.year?'-':'')+suffix:'');
export function citationLabel(source:CitationSource,style:CitationStyle,number=1,locator='',disambiguation:CitationDisambiguation={yearSuffix:'',titleHint:false}){
 const names=people(source).map(surname),authors=disambiguation.authorHint||(names.length>2?names[0]+' et al.':names.join(style==='APA'?' & ':' and ')),year=dateLabel(source,disambiguation.yearSuffix),page=locator.trim();
 if(style==='IEEE')return '['+number+(page?', '+pagePrefix(page)+page:'')+']';
 if(style==='MLA')return mlaInlineRuns(source,authors,page,disambiguation).map(r=>r.text).join('');
 if(style==='Chicago')return '('+authors+' '+year+(page?', '+page:'')+')';
 return '('+authors+', '+year+(page?', '+pagePrefix(page)+page:'')+')';
}
export type CitationRun={text:string;italic?:boolean};
function mlaInlineRuns(s:CitationSource,authors:string,page:string,hint:CitationDisambiguation):CitationRun[]{
 if(!hint.titleHint)return [{text:'('+authors+(page?' '+page:'')+')'}];
 const title=hint.shortTitle||s.title,quoted=['journal','conference','website'].includes(s.kind);
 return [{text:'('+authors+', '},quoted?{text:'“'+title+'”'}:{text:title,italic:true},{text:(hint.titleQualifier?' ['+hint.titleQualifier+']':'')+(page?' '+page:'')+')'}];
}
export function citationInlineRuns(attrs:Record<string,unknown>={}):CitationRun[]{
 const a=readCitationAnchor(attrs);
 if(!a)return [{text:'[Trích dẫn không hợp lệ]'}];
 if(a.style!=='MLA'||!a.titleHint)return [{text:citationLabel(a.source,a.style,a.number,a.locator,a)}];
 const names=people(a.source).map(surname),authors=a.authorHint||(names.length>2?names[0]+' et al.':names.join(' and '));
 return mlaInlineRuns(a.source,authors,a.locator.trim(),a);
}
const monthNames=['January','February','March','April','May','June','July','August','September','October','November','December'];
function displayDate(value:string,style:CitationStyle,includeYear=true){
 const [y,m,d]=value.split('-');const month=monthNames[Number(m)-1]??'';
 return style==='MLA'?Number(d)+' '+(month.length>4?month.slice(0,3)+'.':month)+(includeYear?' '+y:''):month+' '+Number(d)+(includeYear?', '+y:'');
}
export function bibliographyRuns(s:CitationSource,style:CitationStyle,number=1,yearSuffix=''):CitationRun[]{
 const date=dateLabel(s,yearSuffix),authors=bibliographyAuthors(s,style),link=s.doi?'https://doi.org/'+s.doi:s.url;
 const group=people(s).length===1&&nameParts(people(s)[0]!).literal?nameParts(people(s)[0]!).family:'';
 const sourceName=s.kind==='website'?(s.container||s.publisher):(s.publisher||s.container);
 const distinctSource=group&&sourceName.normalize('NFC').toLowerCase()===group.normalize('NFC').toLowerCase()?'':sourceName;
 const runs:CitationRun[]=[];
 const add=(text:string,italic=false)=>{if(text)runs.push({text,...(italic?{italic:true}:{})});};
 const join=(parts:string[],sep=', ')=>parts.filter(Boolean).join(sep);
 const quoted='“'+s.title+'”',periodical=s.kind==='journal',conference=s.kind==='conference';
 if(style==='APA'){
  add(authors+(authors.endsWith('.')?'':'.')+' ('+date+(s.kind==='website'&&s.published?', '+displayDate(s.published,'APA',false):'')+'). ');
  add(s.title,!periodical&&!conference);if(s.kind==='book'&&s.edition)add(' ('+s.edition+' ed.)');if(s.kind==='report'&&s.reportNumber)add(' (Report No. '+s.reportNumber+')');add('. ');
  if(periodical){add(s.container,true);if(s.volume){add(s.container?', ':'');add(s.volume,true);}if(s.issue)add('('+s.issue+')');if(s.pages)add(', '+s.pages);if(s.container||s.volume||s.issue||s.pages)add('. ');}
  else if(conference){if(s.container){add('In ');add(s.container,true);if(s.pages)add(' ('+pagePrefix(s.pages)+s.pages+')');add('. ');}if(s.publisher)add(s.publisher+'. ');}
  else if(s.kind==='thesis'){add('['+(s.thesisType||'Thesis')+(s.publisher?', '+s.publisher:'')+']. ');if(s.container)add(s.container+'. ');}
  else if(distinctSource)add(distinctSource+'. ');
  add(link);
 }else if(style==='MLA'){
  add(authors+(authors.endsWith('.')?'':'.')+' ');if(periodical||conference||s.kind==='website')add('“'+s.title+'.” ');else{add(s.title,true);add('. ');}
  if(s.container&&(periodical||conference||s.kind==='website')){add(s.container,true);add(', ');}
  const tail=join([s.kind==='book'&&s.edition?s.edition+' ed.':'',s.kind==='thesis'?s.thesisType??'':'',s.kind==='report'&&s.reportNumber?'Report no. '+s.reportNumber:'',s.volume?'vol. '+s.volume:'',s.issue?'no. '+s.issue:'',periodical?'':s.publisher,s.published?displayDate(s.published,'MLA'):s.year,s.pages?pagePrefix(s.pages)+s.pages:'',link]);if(tail)add(tail+'.');if(s.kind==='website'&&s.accessed)add(' Accessed '+displayDate(s.accessed,'MLA')+'.');
 }else if(style==='Chicago'){
  add(authors+(authors.endsWith('.')?'':'.')+' '+date+(date.endsWith('.')?' ':'. '));if(periodical||conference||s.kind==='website')add('“'+s.title+'.” ');else{add(s.title,true);add('. ');}
  if(periodical){add(s.container,true);if(s.volume)add(' '+s.volume);if(s.issue)add(' ('+s.issue+')');if(s.pages)add(': '+s.pages);if(s.container||s.volume||s.issue||s.pages)add('. ');}
  else if(conference){if(s.container){add('In ');add(s.container,true);if(s.pages)add(', '+s.pages);add('. ');}if(s.publisher)add(s.publisher+'. ');}
  else if(s.kind==='thesis')add(join([s.thesisType||'Thesis',s.publisher])+'. ');
  else if(s.kind==='website'){if(distinctSource)add(distinctSource+'. ');if(s.published)add(displayDate(s.published,'Chicago',false)+'. ');else if(!s.year&&s.accessed)add('Accessed '+displayDate(s.accessed,'Chicago')+'. ');}
  else {if(s.kind==='book'&&s.edition)add(s.edition+' ed. ');if(s.kind==='report'&&s.reportNumber)add('Report no. '+s.reportNumber+'. ');if(s.publisher||s.container)add((s.publisher||s.container)+'. ');}
  add(link+(link?'.':''));
 }else{
  add('['+number+'] '+authors+', ');
  if(periodical||conference||s.kind==='website'){add(quoted.slice(0,-1)+',” ');}else{add(s.title,true);add('. ');}
  if(s.container&&(periodical||conference||s.kind==='website')){if(conference)add('in ');add(s.container,true);add(', ');}
  add(join([s.kind==='book'&&s.edition?s.edition+' ed.':'',s.kind==='thesis'?s.thesisType??'':'',s.kind==='report'&&s.reportNumber?'Rep. '+s.reportNumber:'',s.place??'',periodical?'':s.publisher,s.volume?'vol. '+s.volume:'',s.issue?'no. '+s.issue:'',s.pages?pagePrefix(s.pages)+s.pages:'',s.year||'n.d.'])+'.');
  if(s.doi)add(' doi: '+s.doi+'.');else if(link)add((s.accessed?' Accessed: '+displayDate(s.accessed,'IEEE')+'.':'')+' [Online]. Available: '+link);
 }
 if(runs.length)runs[runs.length-1]!.text=runs[runs.length-1]!.text.trimEnd();
 return runs.filter(r=>r.text);
}
export function bibliographyLabel(s:CitationSource,style:CitationStyle,number=1,yearSuffix=''){return bibliographyRuns(s,style,number,yearSuffix).map(r=>r.text).join('');}
function compareCitationWorks(a:CitationSource,b:CitationSource,style:CitationStyle){
 const title=(v:CitationSource)=>style==='MLA'||style==='APA'?v.title.replace(/^(a|an|the)\s+/i,''):v.title;
 return (style==='APA'?(a.published??'').localeCompare(b.published??''):0)||title(a).localeCompare(title(b),'vi')||(style==='MLA'?a.year.localeCompare(b.year):0)||(a.edition??'').localeCompare(b.edition??'','en',{numeric:true})||a.publisher.localeCompare(b.publisher,'vi')||a.id.localeCompare(b.id);
}
function compareCitationPeople(a:CitationSource,b:CitationSource){
 const left=people(a).map(nameParts),right=people(b).map(nameParts);
 for(let i=0;i<Math.min(left.length,right.length);i++){
  const x=left[i]!,y=right[i]!,cmp=x.family.localeCompare(y.family,'vi')||x.given.localeCompare(y.given,'vi');
  if(cmp)return cmp;
 }
 return left.length-right.length;
}
export function citationOrder(sources:CitationSource[],style:CitationStyle,ids:string[]=[]){
 const rank=new Map([...new Set(ids)].map((id,i)=>[id,i]));
 return [...sources].sort((a,b)=>style==='IEEE'?(rank.get(a.id)??999999)-(rank.get(b.id)??999999)||a.id.localeCompare(b.id):compareCitationPeople(a,b)||(style==='MLA'?0:a.year.localeCompare(b.year))||compareCitationWorks(a,b,style));
}
function readDisambiguation(attrs:Record<string,unknown>):CitationDisambiguation|null{const yearSuffix=attrs.yearSuffix??'',titleHint=attrs.titleHint??false,authorHint=attrs.authorHint??'',shortTitle=attrs.shortTitle??'',titleQualifier=attrs.titleQualifier??'';return typeof yearSuffix==='string'&&/^[a-z]{0,2}$/.test(yearSuffix)&&typeof titleHint==='boolean'&&typeof authorHint==='string'&&authorHint.length<=1000&&!/[\x00-\x1f\x7f]/.test(authorHint)?typeof shortTitle==='string'&&shortTitle.length<=500&&!/[\x00-\x1f\x7f]/.test(shortTitle)?typeof titleQualifier==='string'&&titleQualifier.length<=2048&&!/[\x00-\x1f\x7f]/.test(titleQualifier)?{yearSuffix,titleHint,authorHint,shortTitle,titleQualifier}:null:null:null;}
export function readCitationEntry(attrs:Record<string,unknown>){
 const source=readCitationSource(attrs.source),style=citationStyle(attrs.style),number=attrs.number??1;
 const hint=readDisambiguation(attrs);return source&&style&&hint&&Number.isInteger(number)&&Number(number)>=1&&Number(number)<=10000?{source,style,number:Number(number),...hint}:null;
}
export function readCitationAnchor(attrs:Record<string,unknown>){
 const source=readCitationSource(attrs.source),style=citationStyle(attrs.style),number=attrs.number??1,locator=attrs.locator??'';
 const hint=readDisambiguation(attrs);return source&&style&&hint&&Number.isInteger(number)&&Number(number)>=1&&Number(number)<=10000&&typeof locator==='string'&&locator.length<=80&&!/[\x00-\x1f\x7f]/.test(locator)?{source,style,number:Number(number),locator,...hint}:null;
}
export function citationText(type:string,attrs:Record<string,unknown>={}){
 if(type==='citationEntry'&&attrs.hidden===true)return '';
 if(type==='citationBibliography'){const a=readCitationBibliography(attrs);return a?a.title+'\n'+a.sources.map((source,i)=>bibliographyLabel(source,a.style,i+1,citationDisambiguations(a.sources,a.style).get(source.id)?.yearSuffix)).join('\n'):'[Danh mục không hợp lệ]';}
 if(type==='citationInline'){const a=readCitationAnchor(attrs);return a?citationLabel(a.source,a.style,a.number,a.locator,a):'[Trích dẫn không hợp lệ]';}
 const a=readCitationEntry(attrs);return a?bibliographyLabel(a.source,a.style,a.number,a.yearSuffix):'[Nguồn không hợp lệ]';
}
export function citationEntryRuns(attrs:Record<string,unknown>):CitationRun[]{const a=readCitationEntry(attrs);return a?bibliographyRuns(a.source,a.style,a.number,a.yearSuffix):[{text:'[Nguồn không hợp lệ]'}];}
export function citationBibliographyRuns(attrs:Record<string,unknown>){const b=readCitationBibliography(attrs);if(!b)return [];const hints=citationDisambiguations(b.sources,b.style);return b.sources.map((source,i)=>bibliographyRuns(source,b.style,i+1,hints.get(source.id)?.yearSuffix));}
const runDom=(runs:CitationRun[])=>runs.map(r=>r.italic?['em',{},r.text]:['span',{},r.text]);
function parseAttrs(el:HTMLElement){try{return JSON.parse(el.getAttribute('data-citation')??'{}');}catch{return {};}}
function attributes(){return {source:{default:null,rendered:false},style:{default:'APA',rendered:false},number:{default:1,rendered:false},yearSuffix:{default:'',rendered:false},titleHint:{default:false,rendered:false},authorHint:{default:'',rendered:false},shortTitle:{default:'',rendered:false},titleQualifier:{default:'',rendered:false}};}
export const CitationEntry=Node.create({
 name:'citationEntry',group:'block',atom:true,selectable:true,draggable:false,
 addAttributes(){return {...attributes(),hidden:{default:false,rendered:false}};},
 parseHTML(){return [{tag:'div[data-citation-entry]',getAttrs:el=>{const a=parseAttrs(el as HTMLElement);return readCitationEntry(a)?a:false;}}];},
 renderHTML({node}){return ['div',{'data-citation-entry':'true','data-citation':JSON.stringify(node.attrs),class:'citation-entry',...(node.attrs.hidden===true?{hidden:'hidden','data-citation-registry':'true'}:{})},...(node.attrs.hidden===true?[]:runDom(citationEntryRuns(node.attrs))) ] as any;}
});
export const CitationInline=Node.create({
 name:'citationInline',group:'inline',inline:true,atom:true,selectable:true,
 addAttributes(){return {...attributes(),locator:{default:'',rendered:false}};},
 parseHTML(){return [{tag:'span[data-citation-inline]',getAttrs:el=>{const a=parseAttrs(el as HTMLElement);return readCitationAnchor(a)?a:false;}}];},
 renderHTML({node}){return ['span',{'data-citation-inline':'true','data-citation':JSON.stringify(node.attrs),class:'citation-inline'},...runDom(citationInlineRuns(node.attrs))] as any;}
});

export function readCitationBibliography(attrs:Record<string,unknown>){
 const style=citationStyle(attrs.style),title=attrs.title,sources=attrs.sources;
 if(!style||typeof title!=='string'||!title.trim()||title.length>180||/[\x00-\x1f\x7f]/.test(title)||!Array.isArray(sources)||sources.length>200)return null;
 const rows=sources.map(readCitationSource);
 if(rows.some(s=>!s)||new Set(rows.map(s=>s?.id)).size!==rows.length)return null;
 return {style,title,sources:rows as CitationSource[]};
}
export const CitationBibliography=Node.create({
 name:'citationBibliography',group:'block',atom:true,selectable:true,
 addAttributes(){return {style:{default:'APA',rendered:false},title:{default:'Tài liệu tham khảo',rendered:false},sources:{default:[],rendered:false}};},
 parseHTML(){return [{tag:'div[data-citation-bibliography]',getAttrs:el=>{const a=parseAttrs(el as HTMLElement);return readCitationBibliography(a)?a:false;}}];},
 renderHTML({node}){const a=readCitationBibliography(node.attrs);if(!a)return ['div',{},'[Danh mục không hợp lệ]'];return ['div',{'data-citation-bibliography':'true','data-citation':JSON.stringify(node.attrs),class:'citation-bibliography'},['h2',{},a.title],...citationBibliographyRuns(node.attrs).map(runs=>['p',{class:'citation-entry'},...runDom(runs)])] as any;}
});
