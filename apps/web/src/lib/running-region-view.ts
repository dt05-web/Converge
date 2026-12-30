import { runningParagraphs, runningRunText, type RunningDesign, type RunningRun } from '@converge/shared';

export function runningRunStyle(run:RunningRun){
  return {fontFamily:run.font,fontSize:run.size?run.size+'pt':undefined,fontWeight:run.bold?'bold':undefined,fontStyle:run.italic?'italic':undefined,textDecoration:[run.underline?'underline':'',run.strike?'line-through':''].filter(Boolean).join(' '),color:run.color};
}
export function fillRunningRegion(target:HTMLElement,plain:string,design:RunningDesign|undefined,label:string,number=1,total=1){
  if(!design){target.textContent=[plain,label].filter(Boolean).join(' · ');return;}
  const document=target.ownerDocument;
  if(design.paragraphAligns){const group=document.createElement('div');group.className='running-paragraphs';const paragraphs=runningParagraphs(design);for(const [i,p] of paragraphs.entries()){const line=document.createElement('div');line.className='running-paragraph';line.style.textAlign=p.align;fillRunningRegion(line,p.runs.map(r=>r.text).join(''),{runs:p.runs,logo:i===0?design.logo:undefined},i===paragraphs.length-1?label:'',number,total);group.append(line);}target.append(group);return;}
  if(design.logo){const img=document.createElement('img');img.src=design.logo.src;img.alt=design.logo.alt;img.width=design.logo.width;img.height=design.logo.height;img.className='running-region-logo';target.append(img);}
  for(const run of design.runs){const span=document.createElement('span');span.textContent=runningRunText(run,number,total);if(run.text==='\n')span.className='running-region-break';if(run.field)span.dataset.runningField=run.field;Object.assign(span.style,Object.fromEntries(Object.entries(runningRunStyle(run)).filter(([,v])=>v!==undefined)));target.append(span);}
  if(label)target.append(document.createTextNode((plain||design.logo?' · ':'')+label));
}
