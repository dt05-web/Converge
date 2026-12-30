import { runningParagraphs, type RunningDesign, type RunningRun } from '@converge/shared';

const xml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const span=(run:RunningRun)=>'<tspan font-family="'+xml(run.font??'Arial')+'" font-size="'+(run.size??10)*96/72+'" font-weight="'+(run.bold?'bold':'normal')+'" font-style="'+(run.italic?'italic':'normal')+'" text-decoration="'+([run.underline?'underline':'',run.strike?'line-through':''].filter(Boolean).join(' ')||'none')+'" fill="'+xml(run.color??'#000000')+'">'+xml(run.text)+'</tspan>';
/** Application-generated SVG, with escaped text and validated raster logo. */
export function runningPrintImage(design:RunningDesign,maxWidth:number,maxHeight:number):string{
  const canvas=typeof document==='undefined'?null:document.createElement('canvas').getContext('2d');
  const lines:{runs:RunningRun[];align:string}[]=[];
  for(const p of runningParagraphs(design)){lines.push({runs:[],align:p.align});for(const run of p.runs){if(run.text==='\n')lines.push({runs:[],align:p.align});else lines.at(-1)!.runs.push(run);}}
  const measures=lines.map(({runs,align},i)=>{
    let width=0;
    for(const run of runs){
      const size=(run.size??10)*96/72;
      if(canvas){canvas.font=(run.italic?'italic ':'')+(run.bold?'bold ':'')+size+'px "'+(run.font??'Arial')+'"';width+=canvas.measureText(run.text).width;}
      else width+=Array.from(run.text).length*size;
    }
    const logo=i===0?design.logo:undefined;
    const height=Math.max(14,...runs.map(run=>(run.size??10)*96/72*1.35),logo?.height??0);
    const gap=logo&&width?5:0;
    return {runs,align,logo,height,width:width+(logo?.width??0)+gap,textOffset:(logo?.width??0)+gap};
  });
  const width=Math.max(1,Math.ceil(Math.max(design.paragraphAligns?maxWidth:0,...measures.map(m=>m.width))+3));
  const height=measures.reduce((sum,m)=>sum+m.height,0);
  const scale=Math.min(1,Math.max(1,maxWidth)/width,Math.max(1,maxHeight)/height);
  let y=0;
  const content=measures.map(m=>{
    const x=m.align==='right'?width-m.width-2:m.align==='left'?0:(width-m.width)/2;
    const logo=m.logo?'<image x="'+x+'" y="'+(y+(m.height-m.logo.height)/2)+'" width="'+m.logo.width+'" height="'+m.logo.height+'" href="'+xml(m.logo.src)+'"/>':'';
    const line='<text xml:space="preserve" x="'+(x+m.textOffset)+'" y="'+(y+m.height*.76)+'">'+m.runs.map(span).join('')+'</text>';
    y+=m.height;return logo+line;
  }).join('');
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+Math.max(1,width*scale)+'" height="'+Math.max(1,height*scale)+'" viewBox="0 0 '+width+' '+height+'">'+content+'</svg>';
  return 'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';
}
