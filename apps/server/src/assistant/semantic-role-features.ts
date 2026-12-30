import {semanticCpuFeatures} from './semantic-cpu-features.js';
// Research only. Explicit role binding is deliberately partial; an
// unmatched construction has no parsed role evidence.
export type TransferFrame={agent:string;verb:string;object:string;recipient:string};
const normalize=(s:string)=>s.normalize('NFC').trim().replace(/\s+/gu,' ');
const norm=(s:string)=>normalize(s).toLocaleLowerCase('vi');
const words=(s:string)=>norm(s).match(/[\p{L}\p{M}\p{N}]+/gu)??[];
const person=String.raw`[\p{Lu}][\p{Ll}\p{M}]+(?: [\p{Lu}][\p{Ll}\p{M}]+){0,3}`;
const verb='(?:trao|tặng|gửi|đưa|chuyển|giao)';
const obj=String.raw`[\p{Ll}\p{M}\d]+(?: [\p{Ll}\p{M}\d]+){0,7}`;
const active=new RegExp('^('+person+') ('+verb+') ('+obj+') cho ('+person+')\\.?$','u');
const passive=new RegExp('^('+person+') được ('+person+') ('+verb+') ('+obj+')\\.?$','u');
export function parseTransferFrame(text:string):TransferFrame|null{
 const s=normalize(text);
 if(/\b(?:https?:|www\.)/u.test(s)||/[,;:"“”!?]/u.test(s)||/(?:^| )(?:không|chưa|nếu|chỉ|luôn|sẽ|đã|bị|và|hoặc|trước|sau|cho|được)(?: |$)/u.test(s.replace(' cho ',' ').replace(' được ',' ')))return null;
 const a=active.exec(s),p=passive.exec(s);
 if(a)return{agent:a[1]!,verb:a[2]!,object:a[3]!,recipient:a[4]!};
 if(p)return{agent:p[2]!,verb:p[3]!,object:p[4]!,recipient:p[1]!};
 return null;
}
export function roleComparison(a:string,b:string):'MATCH'|'DIFFERENT'|'UNKNOWN'{
 const x=parseTransferFrame(a),y=parseTransferFrame(b);
 if(!x||!y)return 'UNKNOWN';
 return JSON.stringify(x)===JSON.stringify(y)?'MATCH':'DIFFERENT';
}
// Learn distributional token contexts from training sentences only.
// Fixed hashed signed context vectors avoid any pretrained model download.
export type ContextModel={dimension:number;vectors:Record<string,number[]>;counts:Record<string,number>};
function hash(s:string){let h=2166136261;for(const c of s){h^=c.codePointAt(0)!;h=Math.imul(h,16777619);}return h>>>0;}
export function learnContext(sentences:readonly string[],dimension=96):ContextModel{
 const unique=[...new Set(sentences.map(norm))],counts:Record<string,number>=Object.create(null),raw:Record<string,number[]>=Object.create(null);
 for(const s of unique)for(const w of words(s))counts[w]=(counts[w]??0)+1;
 for(const s of unique){const ws=words(s);for(const [i,w] of ws.entries()){
  if(counts[w]!<4)continue;
  const v=raw[w]??(raw[w]=Array(dimension).fill(0));
  for(let j=Math.max(0,i-3);j<=Math.min(ws.length-1,i+3);j++){
   if(i===j)continue;
   const ctx=ws[j]!,side=j<i?'L':'R',k=hash(side+':'+ctx),weight=1/Math.sqrt(Math.abs(i-j)*Math.log2(2+counts[ctx]!));
   v[k%dimension]!+=(k&0x10000?1:-1)*weight;
  }
 }}
 for(const v of Object.values(raw)){const d=Math.sqrt(v.reduce((s,x)=>s+x*x,0));if(d>0)for(let i=0;i<v.length;i++)v[i]!/=d;}
 return{dimension,vectors:raw,counts};
}
const cosine=(a:readonly number[],b:readonly number[])=>a.reduce((s,x,i)=>s+x*b[i]!,0);
const ratio=(a:readonly string[],b:readonly string[])=>{const x=new Set(a),y=new Set(b);return [...x].filter(w=>y.has(w)).length/Math.max(1,new Set([...x,...y]).size);};
function contextualDiff(a:string[],b:string[],m:ContextModel){
 const v=(w:string)=>Object.hasOwn(m.vectors,w)?m.vectors[w]:undefined;
 const ax=[...new Set(a)].filter(w=>!b.includes(w)),bx=[...new Set(b)].filter(w=>!a.includes(w));
 const measure=(xs:string[],ys:string[])=>{
  let sim=0,covered=0,bestHigh=0;
  for(const x of xs){const xv=v(x);if(!xv)continue;const candidates=ys.flatMap(y=>{const yv=v(y);return yv?[cosine(xv,yv)]:[];});if(!candidates.length)continue;
   covered++;const best=Math.max(...candidates);sim+=best;if(best>=.45)bestHigh++;}
  return[sim/Math.max(1,covered),covered/Math.max(1,xs.length),bestHigh/Math.max(1,xs.length)];
 };
 const x=measure(ax,bx),y=measure(bx,ax);
 return x.map((z,i)=>(z+y[i]!)/2);
}
// Ordered local argument context, with exact repeated anchors handled
// conservatively. These are candidate signals, not parsed facts.
function anchorContext(a:string[],b:string[]){
 const unique=(w:string,x:string[])=>x.indexOf(w)===x.lastIndexOf(w);
 const common=[...new Set(a)].filter(w=>b.includes(w)&&unique(w,a)&&unique(w,b));
 const sum=[0,0,0,0,0,0];
 for(const w of common){
  const i=a.indexOf(w),j=b.indexOf(w),al=a.slice(Math.max(0,i-3),i),ar=a.slice(i+1,i+4),bl=b.slice(Math.max(0,j-3),j),br=b.slice(j+1,j+4);
  const direct=(ratio(al,bl)+ratio(ar,br))/2,cross=(ratio(al,br)+ratio(ar,bl))/2;
  sum[0]!+=direct;sum[1]!+=cross;sum[2]!+=Math.max(0,cross-direct);
  sum[3]!+=Math.abs(direct-cross);sum[4]!+=Number(direct<.15&&cross>.3);sum[5]!+=Number(a[i-1]===b[j-1]&&a[i+1]===b[j+1]);
 }
 return sum.map(v=>v/Math.max(1,common.length));
}
function directedEdges(ws:string[],gap:number){
 const out:string[]=[];for(let i=0;i<ws.length;i++)for(let j=i+1;j<=Math.min(i+gap,ws.length-1);j++)out.push(ws[i]+'\u0000'+ws[j]);return out;
}
function units(s:string){
 return [...norm(s).matchAll(/\d+(?:[.,]\d+)?\s*(?:%|triệu|tỷ|nghìn|vạn|ngày|tháng|năm|giờ|phút|người|tài liệu|nhóm|lần|kg|km|mét|byte|ms)\b/gu)].map(m=>m[0].replace(/\s+/gu,' '));
}
export function roleAwareFeatures(a:string,b:string,m:ContextModel):number[]{
 const x=words(a),y=words(b),f=roleComparison(a,b),ax=parseTransferFrame(a),by=parseTransferFrame(b);
 return [...semanticCpuFeatures(a,b),...anchorContext(x,y),...contextualDiff(x,y,m),ratio(directedEdges(x,3),directedEdges(y,3)),ratio(directedEdges(x,6),directedEdges(y,6)),ratio(units(a),units(b)),Number(f==='MATCH'),Number(f==='DIFFERENT'),Number(!!ax&&!!by),Number(!!ax!==!!by),Number(!!ax&&!!by&&ax.agent===by.recipient&&ax.recipient===by.agent&&ax.agent!==ax.recipient)];
}
