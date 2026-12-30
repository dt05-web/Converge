import { runningParagraphs, runningRunText, type RunningDesign } from '@converge/shared';
import { runningRunStyle } from '@/lib/running-region-view';
export function RunningRegionView({plain,design,label,number,total}:{plain:string;design?:RunningDesign;label:string;number:number;total:number}){
  if(design?.paragraphAligns)return <div className="running-paragraphs">{runningParagraphs(design).map((p,i)=><div className="running-paragraph" key={i} style={{textAlign:p.align}}>{i===0&&design.logo&&<img className="running-region-logo" src={design.logo.src} alt={design.logo.alt} width={design.logo.width} height={design.logo.height}/>}{p.runs.map((run,j)=><span key={j} data-running-field={run.field} style={runningRunStyle(run)}>{runningRunText(run,number,total)}</span>)}{i===design.paragraphAligns!.length-1&&label&&<span>{plain?' · ':''}{label}</span>}</div>)}</div>;
  return <>{design?.logo&&<img className="running-region-logo" src={design.logo.src} alt={design.logo.alt} width={design.logo.width} height={design.logo.height}/>}
    {design?design.runs.map((run,i)=>run.text==='\n'?<span className="running-region-break" key={i}>{'\n'}</span>:<span key={i} data-running-field={run.field} style={runningRunStyle(run)}>{runningRunText(run,number,total)}</span>):plain}
    {label&&<>{(plain||design?.logo)&&' · '}<span className="page-preview-number" aria-label={`Trang ${number}`}>{label}</span></>}
  </>;
}
