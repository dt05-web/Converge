import {Node} from '@tiptap/core';
import {validChartSource,type ChartSource} from './chart-source';

export const DRAW_WIDTH=640,DRAW_HEIGHT=360;
export type ShapeKind='rect'|'ellipse'|'diamond'|'textbox'|'line'|'arrow';
export type DrawingShape={id:string;kind:ShapeKind;x:number;y:number;width:number;height:number;fill:string;stroke:string;text:string};
export type Drawing={shapes:DrawingShape[]};
export type ChartKind='column'|'line'|'pie';
export type ChartData={kind:ChartKind;title:string;series:string;labels:string[];values:number[];showLegend:boolean;showLabels:boolean;source?:ChartSource};
const finite=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
const color=(v:unknown):v is string=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
export function validDrawing(v:unknown):v is Drawing{
  if(!object(v)||!exact(v,['shapes'])||!Array.isArray(v.shapes)||v.shapes.length<1||v.shapes.length>32)return false;
  const ids=new Set<string>();
  for(const s of v.shapes){
    if(!object(s)||!exact(s,['id','kind','x','y','width','height','fill','stroke','text'])||typeof s.id!=='string'||!/^[a-z0-9_-]{1,40}$/.test(s.id)||ids.has(s.id)||!['rect','ellipse','diamond','textbox','line','arrow'].includes(String(s.kind))||!finite(s.x,0,DRAW_WIDTH)||!finite(s.y,0,DRAW_HEIGHT)||!finite(s.width,1,DRAW_WIDTH)||!finite(s.height,-DRAW_HEIGHT,DRAW_HEIGHT)||s.x+s.width>DRAW_WIDTH||s.y+s.height>DRAW_HEIGHT||s.y+s.height<0||(!['line','arrow'].includes(String(s.kind))&&s.height<12)||!color(s.fill)||!color(s.stroke)||!text(s.text,100))return false;
    ids.add(s.id);
  }
  return true;
}
export function validChart(v:unknown):v is ChartData{
  return object(v)&&exact(v,['kind','title','series','labels','values','showLegend','showLabels','source'])&&(v.source===undefined||validChartSource(v.source))&&['column','line','pie'].includes(String(v.kind))&&text(v.title,100)&&text(v.series,60)&&Array.isArray(v.labels)&&Array.isArray(v.values)&&v.labels.length>=1&&v.labels.length<=16&&v.values.length===v.labels.length&&v.labels.every(s=>text(s,32)&&s.trim().length>0)&&v.values.every(n=>finite(n,-1e9,1e9))&&(v.kind!=='pie'||v.values.every(n=>n>=0)&&v.values.some(n=>n>0))&&typeof v.showLegend==='boolean'&&typeof v.showLabels==='boolean';
}
export function parseVisual(kind:'drawing',value:unknown):Drawing|undefined;
export function parseVisual(kind:'chart',value:unknown):ChartData|undefined;
export function parseVisual(kind:'drawing'|'chart',value:unknown):Drawing|ChartData|undefined;
export function parseVisual(kind:'drawing'|'chart',value:unknown):Drawing|ChartData|undefined{
  if(typeof value!=='string'||value.length>24000)return;
  try{const parsed:unknown=JSON.parse(value);if(kind==='drawing'&&validDrawing(parsed))return parsed;if(kind==='chart'&&validChart(parsed))return parsed;}catch{}
}
const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const svg=(inside:string)=>'<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="white"/>'+inside+'</svg>';
const label=(x:number,y:number,value:string,size=13,anchor='middle',fill='#202124')=>'<text x="'+x+'" y="'+y+'" font-family="Arial,sans-serif" font-size="'+size+'" fill="'+fill+'" text-anchor="'+anchor+'">'+esc(value)+'</text>';
export function drawingSvg(value:Drawing):string{
  if(!validDrawing(value))return svg('');
  return svg(value.shapes.map(s=>{
    const {x,y,width:w,height:h,fill,stroke}=s;
    const style=' fill="'+fill+'" stroke="'+stroke+'" stroke-width="2"';
    let body='';
    if(s.kind==='rect')body='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"'+style+'/>';
    if(s.kind==='ellipse')body='<ellipse cx="'+(x+w/2)+'" cy="'+(y+h/2)+'" rx="'+w/2+'" ry="'+h/2+'"'+style+'/>';
    if(s.kind==='diamond')body='<polygon points="'+(x+w/2)+','+y+' '+(x+w)+','+(y+h/2)+' '+(x+w/2)+','+(y+h)+' '+x+','+(y+h/2)+'"'+style+'/>';
    if(s.kind==='line'||s.kind==='arrow'){
      body='<line x1="'+x+'" y1="'+y+'" x2="'+(x+w)+'" y2="'+(y+h)+'" stroke="'+stroke+'" stroke-width="2"/>';
      if(s.kind==='arrow'){const angle=Math.atan2(h,w),ex=x+w,ey=y+h;body+='<polygon fill="'+stroke+'" points="'+ex+','+ey+' '+(ex-12*Math.cos(angle-.5))+','+(ey-12*Math.sin(angle-.5))+' '+(ex-12*Math.cos(angle+.5))+','+(ey-12*Math.sin(angle+.5))+'"/>';}
    }
    if(s.text&&s.kind!=='line'&&s.kind!=='arrow'){
      const clip='shape_'+s.id;
      body+='<clipPath id="'+clip+'"><rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'"/></clipPath><g clip-path="url(#'+clip+')">'+label(x+w/2,y+h/2+5,s.text,14)+'</g>';
    }
    return '<g data-shape-id="'+s.id+'">'+body+'</g>';
  }).join(''));
}
const palette=['#4285f4','#ea4335','#fbbc04','#34a853','#9333ea','#0ea5e9','#f97316','#64748b'];
export function chartSvg(data:ChartData):string{
  if(!validChart(data))return svg('');
  const {kind,values,labels,showLabels,showLegend}=data;
  let body=label(320,24,data.title,18);
  if(kind==='pie'){
    const sum=values.reduce((a,b)=>a+b,0),cx=230,cy=185,r=125;
    let angle=-Math.PI/2;
    values.forEach((v,i)=>{
      if(!v)return;
      const next=angle+v/sum*2*Math.PI;
      const fill=palette[i%palette.length];
      if(v===sum)body+='<circle cx="'+cx+'" cy="'+cy+'" r="'+r+'" fill="'+fill+'"/>';
      else body+='<path fill="'+fill+'" d="M '+cx+' '+cy+' L '+(cx+r*Math.cos(angle))+' '+(cy+r*Math.sin(angle))+' A '+r+' '+r+' 0 '+(next-angle>Math.PI?1:0)+' 1 '+(cx+r*Math.cos(next))+' '+(cy+r*Math.sin(next))+' Z"/>';
      if(showLabels){const m=(angle+next)/2;body+=label(cx+r*.65*Math.cos(m),cy+r*.65*Math.sin(m)+4,Math.round(v/sum*100)+'%',12,'middle','#000000');}
      angle=next;
    });
    if(showLegend)labels.forEach((s,i)=>{const y=56+i*18;body+='<rect x="390" y="'+(y-10)+'" width="10" height="10" fill="'+palette[i%palette.length]+'"/>'+label(406,y,s.slice(0,30),11,'start');});
  }else{
    const left=65,right=610,top=48,bottom=286,lo=Math.min(0,...values),hi=Math.max(0,...values),range=hi-lo||1;
    const y=(v:number)=>bottom-(v-lo)/range*(bottom-top);
    const step=(right-left)/values.length;
    for(let i=0;i<=4;i++){const v=lo+range*i/4;const yy=y(v);body+='<line x1="'+left+'" y1="'+yy+'" x2="'+right+'" y2="'+yy+'" stroke="#dce2e8"/>'+label(left-6,yy+4,Number(v.toPrecision(4)).toString(),10,'end');}
    body+='<line x1="'+left+'" y1="'+y(0)+'" x2="'+right+'" y2="'+y(0)+'" stroke="#60646c"/>';
    if(kind==='line')body+='<polyline fill="none" stroke="'+palette[0]+'" stroke-width="3" points="'+values.map((v,i)=>(left+step*(i+.5))+','+y(v)).join(' ')+'"/>';
    values.forEach((v,i)=>{
      const x=left+step*(i+.5),yy=y(v),base=y(0);
      if(kind==='column')body+='<rect x="'+(x-step*.3)+'" y="'+Math.min(yy,base)+'" width="'+step*.6+'" height="'+Math.abs(yy-base)+'" fill="'+palette[0]+'"/>';
      else body+='<circle cx="'+x+'" cy="'+yy+'" r="4" fill="'+palette[0]+'"/>';
      body+=label(x,306,labels[i]!.slice(0,Math.max(3,Math.floor(step/7))),11);
      if(showLabels)body+=label(x,yy+(v>=0?-6:13),String(v),10);
    });
    if(showLegend)body+='<rect x="270" y="330" width="10" height="10" fill="'+palette[0]+'"/>'+label(285,339,data.series,12,'start');
  }
  return svg(body);
}
export function visualImage(kind:'drawing'|'chart',value:unknown):string{
  const parsed=parseVisual(kind,value);
  if(!parsed)return '';
  return 'data:image/svg+xml,'+encodeURIComponent(kind==='drawing'?drawingSvg(parsed as Drawing):chartSvg(parsed as ChartData));
}
export function visualText(kind:'drawing'|'chart',value:unknown):string{
  if(kind==='drawing')return parseVisual('drawing',value)?.shapes.map(s=>s.text).filter(Boolean).join(' ')||'Bản vẽ';
  const chart=parseVisual('chart',value);
  return chart?chart.title+' — '+chart.labels.map((l,i)=>l+': '+chart.values[i]).join('; '):'Biểu đồ';
}
function visualNode(kind:'drawing'|'chart'){
  return Node.create({
    name:kind+'Block',group:'block',atom:true,selectable:true,draggable:true,
    addAttributes(){return {data:{default:'',rendered:false,parseHTML:el=>el.getAttribute('data-visual-value')??''}};},
    parseHTML(){return [{tag:'figure[data-visual-kind="'+kind+'"]',getAttrs:el=>parseVisual(kind,(el as HTMLElement).getAttribute('data-visual-value'))?{}:false}];},
    renderHTML({node}){const data=node.attrs.data;return ['figure',{'data-visual-kind':kind,'data-visual-value':data,class:'document-visual'},['img',{src:visualImage(kind,data),alt:visualText(kind,data),draggable:'false'}]];},
    renderText({node}){return visualText(kind,node.attrs.data);}
  });
}
export const DrawingBlock=visualNode('drawing'),ChartBlock=visualNode('chart');
