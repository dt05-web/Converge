// Symmetric pair features, computed without gold labels or dataset metadata.
// Research only; lexical/order evidence is not a proof of semantic identity.
const norm=(s:string)=>s.normalize('NFC').toLocaleLowerCase('vi');
const tokens=(s:string)=>norm(s).match(/[\p{L}\p{M}\p{N}]+/gu)??[];
const setRatio=(a:readonly string[],b:readonly string[])=>{
 const x=new Set(a),y=new Set(b),union=new Set([...x,...y]);return union.size?[...x].filter(v=>y.has(v)).length/union.size:1;
};
const grams=(x:string[],n:number)=>Array.from({length:Math.max(0,x.length-n+1)},(_,i)=>x.slice(i,i+n).join(' '));
function lcs(a:string[],b:string[]){
 let prev=new Uint16Array(b.length+1),next=new Uint16Array(b.length+1);
 for(const x of a){for(let j=0;j<b.length;j++)next[j+1]=x===b[j]?prev[j]!+1:Math.max(prev[j+1]!,next[j]!);[prev,next]=[next,prev];next.fill(0);}
 return prev[b.length]!;
}
function orderFeatures(a:string[],b:string[]){
 const positions=(x:string[])=>{const p=new Map<string,number[]>();for(const [i,w] of x.entries()){const l=p.get(w)??[];l.push(i);p.set(w,l);}return p;};
 const ap=positions(a),bp=positions(b);
 const pairs=[...ap].flatMap(([w,p])=>p.length===1&&bp.get(w)?.length===1?[[p[0]!,bp.get(w)![0]!] as const]:[]).sort((x,y)=>x[0]-y[0]);
 let inversions=0,displacement=0,near=0;
 for(let i=0;i<pairs.length;i++){const [x,y]=pairs[i]!;displacement+=Math.abs(x/Math.max(1,a.length-1)-y/Math.max(1,b.length-1));if(i&&Math.abs((x-pairs[i-1]![0])-(y-pairs[i-1]![1]))<=1)near++;for(let j=i+1;j<pairs.length;j++)if(y>pairs[j]![1])inversions++;}
 return [pairs.length/Math.max(1,Math.max(a.length,b.length)),inversions/Math.max(1,pairs.length*(pairs.length-1)/2),displacement/Math.max(1,pairs.length),near/Math.max(1,pairs.length-1)];
}
const literal=(s:string,re:RegExp)=>[...s.normalize('NFC').matchAll(re)].map(m=>m[0]);
const polarity=['không','chưa','chẳng','cấm','không thể','chỉ','luôn','mọi','tất cả','ít nhất','nhiều nhất','nếu','trừ khi','trước','sau'];
const count=(s:string,t:string)=>(' '+s+' ').split(' '+t+' ').length-1;
export function semanticCpuFeatures(a:string,b:string):number[]{
 if(a.length>3000||b.length>3000)throw Error('PAIR_TOO_LONG');
 const x=tokens(a),y=tokens(b),n=Math.max(1,x.length,y.length),m=Math.min(x.length,y.length),ax=x.join(' '),by=y.join(' ');
 const nums=(s:string)=>literal(s,/\d+(?:[.,:/-]\d+)*(?:\s*%)?/gu);
 const acr=(s:string)=>literal(s,/(?<![\p{L}\p{N}])[A-Z]{2,12}(?![\p{L}\p{N}])/gu);
 const name=(s:string)=>literal(s,/(?<![\p{L}])\p{Lu}[\p{Ll}\p{M}]+(?:\s+\p{Lu}[\p{Ll}\p{M}]+)+/gu);
 const quoted=(s:string)=>literal(s,/"[^"\n]+"|“[^”\n]+”/gu);
 const sameBag=(p:string[],q:string[])=>JSON.stringify([...p].sort())===JSON.stringify([...q].sort())?1:0;
 const j=setRatio(x,y),l=lcs(x,y),forward=orderFeatures(x,y),reverse=orderFeatures(y,x),order=forward.map((v,i)=>(v+reverse[i]!)/2);
 const countDiff=polarity.map(t=>Math.min(3,Math.abs(count(ax,t)-count(by,t)))/3);
 const prefix=(()=>{let i=0;while(i<m&&x[i]===y[i])i++;return i/n;})();
 const suffix=(()=>{let i=0;while(i<m&&x[x.length-1-i]===y[y.length-1-i])i++;return i/n;})();
 const bigram=setRatio(grams(x,2),grams(y,2)),trigram=setRatio(grams(x,3),grams(y,3));
 return [m/n,Math.min(1,n/150),j,l/n,l/Math.max(1,m),bigram,trigram,setRatio(grams(x,4),grams(y,4)),setRatio(grams(Array.from(ax),3),grams(Array.from(by),3)),prefix,suffix,...order,sameBag(x,y),sameBag(nums(a),nums(b)),setRatio(nums(a),nums(b)),sameBag(acr(a),acr(b)),sameBag(name(a),name(b)),setRatio(name(a),name(b)),sameBag(quoted(a),quoted(b)),...countDiff,j-l/n,j-bigram,j*order[1]!,j*order[2]!,Math.abs(x.length-y.length)/n];
}
