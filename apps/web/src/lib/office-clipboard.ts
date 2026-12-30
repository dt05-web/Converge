import {isSafeColor,safeFontFamily,isSafeLink,isSafeEmbeddedImage,validBulletGlyph} from '@converge/shared';

// Browser clipboard HTML from Word/Docs often includes office namespaces,
// an artificial bold wrapper, font fallback lists and CSS-only marks.
// Keep source text and supported structures; never evaluate the foreign CSS.
export function normalizeOfficeClipboard(html:string):string{
 if(!/(?:mso-|\bMso(?:Normal|ListParagraph|BodyText|Heading)\b|urn:schemas-microsoft-com:office|docs-internal-guid)/i.test(html))return html;
 if(html.length>2_000_000)return '';
 const template=document.createElement('template');template.innerHTML=html;
 const root=template.content;
 // Word's exported/pasted HTML may put safe character properties in simple
 // class rules instead of inline spans. Resolve only tag/class selectors,
 // without inserting any foreign stylesheet into the live document.
 const rules:{selector:string;declarations:string;specificity:number;order:number}[]=[];
 for(const sheet of root.querySelectorAll('style')){
  const css=(sheet.textContent??'').slice(0,200000).replace(/\/\*[\s\S]*?\*\//g,'');
  for(const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
   if(rules.length>=512)break;
   for(const selector of match[1]!.split(',').map(s=>s.trim())){
    if(!/^(?:[a-z][a-z0-9]*)?(?:\.[a-z_][\w-]*)+$/i.test(selector)&&!/^(?:p|span|div|li|td|th|h[1-6])$/i.test(selector))continue;
    rules.push({selector,declarations:match[2]!,specificity:(selector.match(/\./g)?.length??0)*10+(/^[a-z]/i.test(selector)?1:0),order:rules.length});
    if(rules.length>=512)break;
   }
  }
 }
 const properties=['font-family','font-size','color','background-color','font-weight','font-style','text-decoration','text-decoration-line','vertical-align','text-align','line-height'];
 for(const el of root.querySelectorAll<HTMLElement>('[class],p,span,div,li,td,th,h1,h2,h3,h4,h5,h6')){
  if(!(el instanceof HTMLElement))continue;
  const resolved=document.createElement('span').style;
  const matching=rules.filter(r=>el.matches(r.selector)).sort((a,b)=>a.specificity-b.specificity||a.order-b.order);
  for(const rule of matching){
   const style=document.createElement('span').style;style.cssText=rule.declarations;
   for(const key of properties){const value=style.getPropertyValue(key);if(value)resolved.setProperty(key,value);}
  }
  for(const key of properties){const value=resolved.getPropertyValue(key);if(value&&!el.style.getPropertyValue(key))el.style.setProperty(key,value);}
 }
 root.querySelectorAll('script,style,link,meta,iframe,object,embed,svg,math,form,input,textarea,button').forEach(e=>e.remove());
 for(const wrapper of root.querySelectorAll('[id^="docs-internal-guid"]')){
  if(['B','STRONG'].includes(wrapper.tagName))wrapper.replaceWith(...Array.from(wrapper.childNodes));
 }
 // Rebuild contiguous Word list paragraphs from their explicit numeric
 // markers. Do not guess a number from arbitrary prose.
 for(const parent of [root,...Array.from(root.querySelectorAll('div,td,th'))]){
  let stack:{list:HTMLOListElement|HTMLUListElement;id:string;level:number}[]=[];
  for(const raw of Array.from(parent.children)){
   if(raw.tagName!=='P'){stack=[];continue;}
   const style=raw.getAttribute('style')??'';
   const match=style.match(/mso-list:\s*(l\d+)\s+level(\d+)\s+(lfo\d+)/i);
   const marker=Array.from(raw.querySelectorAll('span')).find(el=>/mso-list:\s*Ignore/i.test(el.getAttribute('style')??''));
   if(!match||!marker){stack=[];continue;}
   const value=(marker.textContent??'').trim(),number=value.match(/^(\d{1,5})[.)]$/),bullet=/^[•·▪○●◆\-]$/.test(value);
   const level=Number(match[2]),id=match[1]+':'+match[3];
   if((!number&&!bullet)||level<1||level>9||number&&Number(number[1])<1){stack=[];continue;}
   while(stack.length&&(stack.at(-1)!.id!==id||stack.at(-1)!.level>level))stack.pop();
   let entry=stack.at(-1);
   const tag=number?'OL':'UL';
   const gap=entry?.level===level&&number&&entry.list.tagName==='OL'&&Number(entry.list.getAttribute('start')??1)+entry.list.children.length!==Number(number[1]);
   const changedBullet=entry?.level===level&&bullet&&entry.list.tagName==='UL'&&entry.list.getAttribute('data-bullet-glyph')!==value;
   if(!entry||entry.level!==level||entry.list.tagName!==tag||gap||changedBullet){
    if(entry&&entry.level===level){stack.pop();entry=stack.at(-1);}
    const list=document.createElement(number?'ol':'ul');
    if(number)list.setAttribute('start',number[1]!);else if(validBulletGlyph(value))list.setAttribute('data-bullet-glyph',value);
    const previous=entry?.list.lastElementChild;
    if(entry&&entry.level<level&&previous)previous.append(list);else raw.before(list);
    stack.push({list,id,level});entry=stack.at(-1)!;
   }
   marker.remove();const li=document.createElement('li');
   raw.removeAttribute('class');li.append(raw);entry.list.append(li);
  }
 }
 // Office often declares character properties on a paragraph, cell or
 // wrapper. Materialize the effective safe character properties on text
 // runs, so a block's font does not disappear when parsed as editor JSON.
 // Explicit descendant styles take precedence. Do not infer weight,
 // decoration, or background inheritance here.
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
 const textRuns:Text[]=[];
 for(let node=walker.nextNode();node;node=walker.nextNode())if(node.textContent?.trim())textRuns.push(node as Text);
 const characterKeys=['font-family','font-size','color'] as const;
 for(const text of textRuns){
  const parent=text.parentElement;if(!parent)continue;
  const values=new Map<string,string>();
  for(let el:HTMLElement|null=parent;el&&values.size<characterKeys.length;el=el.parentElement){
   for(const key of characterKeys){
    if(values.has(key))continue;
    const value=el.style.getPropertyValue(key);
    if(value)values.set(key,value);
   }
  }
  if(!values.size)continue;
  const span=document.createElement('span');
  const family=values.get('font-family')?.split(',').map(f=>safeFontFamily(f)).find(Boolean);
  if(family)span.style.fontFamily=family;
  const size=values.get('font-size')??'';
  if(/^\d{1,3}(?:\.\d{1,2})?(?:px|pt)$/.test(size)&&parseFloat(size)>=1&&parseFloat(size)<=400)span.style.fontSize=size;
  const color=values.get('color')??'';
  if(isSafeColor(color))span.style.color=color;
  if(span.style.cssText){text.replaceWith(span);span.append(text);}
 }
 for(const el of Array.from(root.querySelectorAll('*'))){
  if(!(el instanceof HTMLElement))continue;
  const tag=el.tagName,source=el.style;
  const style=document.createElement('span').style;
  const font=source.fontFamily.split(',').map(f=>safeFontFamily(f)).find(Boolean);
  if(font)style.fontFamily=font;
  if(/^\d{1,3}(?:\.\d{1,2})?(?:px|pt)$/.test(source.fontSize)&&parseFloat(source.fontSize)>=1&&parseFloat(source.fontSize)<=400)style.fontSize=source.fontSize;
  if(isSafeColor(source.color))style.color=source.color;
  if(isSafeColor(source.backgroundColor))style.backgroundColor=source.backgroundColor;
  if(['bold','700','800','900'].includes(source.fontWeight))style.fontWeight='bold';
  if(source.fontStyle==='italic')style.fontStyle='italic';
  const decoration=source.textDecorationLine||source.textDecoration;
  if(decoration.includes('underline'))style.textDecorationLine='underline';
  if(decoration.includes('line-through'))style.textDecorationLine=(style.textDecorationLine+' line-through').trim();
  if(['super','sub'].includes(source.verticalAlign))style.verticalAlign=source.verticalAlign;
  if(['left','right','center','justify'].includes(source.textAlign))style.textAlign=source.textAlign;
  if(/^\d(?:\.\d{1,2})?$/.test(source.lineHeight)&&Number(source.lineHeight)>=1&&Number(source.lineHeight)<=3)style.lineHeight=source.lineHeight;
  const keep=new Set<string>(tag==='A'?['href']:tag==='IMG'?['alt','src']:tag==='TD'||tag==='TH'?['colspan','rowspan']:tag==='OL'?['start']:tag==='UL'?['data-bullet-glyph']:[]);
  for(const attr of Array.from(el.attributes))if(!keep.has(attr.name))el.removeAttribute(attr.name);
  if(tag==='A'&&!isSafeLink(el.getAttribute('href')??''))el.removeAttribute('href');
  if(tag==='IMG'){const src=el.getAttribute('src')??'';if(!isSafeEmbeddedImage(src)){const alt=el.getAttribute('alt')??'';el.replaceWith(document.createTextNode('[Ảnh không thể nhập từ clipboard'+(alt?': '+alt:'')+']'));}continue;}
  if(style.cssText)el.setAttribute('style',style.cssText);
  // Make CSS-only inline marks explicit for schema parsers.
  if(tag==='SPAN'||tag==='FONT'){
   let nodes=Array.from(el.childNodes);const wrap=(name:string)=>{const node=document.createElement(name);node.append(...nodes);nodes=[node];};
   if(style.fontWeight==='bold')wrap('strong');
   if(style.fontStyle==='italic')wrap('em');
   if(style.textDecorationLine.includes('underline'))wrap('u');
   if(style.textDecorationLine.includes('line-through'))wrap('s');
   if(style.verticalAlign==='super')wrap('sup');if(style.verticalAlign==='sub')wrap('sub');
   if(style.backgroundColor&&style.backgroundColor!=='transparent'){const node=document.createElement('mark');node.style.backgroundColor=style.backgroundColor;node.append(...nodes);nodes=[node];}
   const replacement=document.createElement('span');replacement.style.fontFamily=style.fontFamily;replacement.style.fontSize=style.fontSize;replacement.style.color=style.color;replacement.append(...nodes);el.replaceWith(replacement);
  }
 }
 return template.innerHTML;
}
