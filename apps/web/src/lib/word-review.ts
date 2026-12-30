import {editorSchema,validateContent,isWordTextRange,type DocumentContent} from '@converge/shared';
export type WordComment={from:number;to:number;body:string;author:string;date:string;resolved:boolean;replies:{body:string;author:string;date:string}[]};
export type WordReview={comments:WordComment[];revision?:never}|{comments?:never;revision:{base:DocumentContent;author:string;date:string}};
type Boundary={start:number[];end:number[]};
type Change={kind:'insert'|'delete'|'format';id:number;author:string;date:string;previousMarks?:DocumentContent['marks']};
type ParagraphChange={id:number;author:string;date:string;previous:DocumentContent};
export type ReviewPlan={content:DocumentContent;boundaries:WeakMap<DocumentContent,Boundary>;changes:WeakMap<DocumentContent,Change>;paragraphChanges:WeakMap<DocumentContent,ParagraphChange>;comments:import('docx').ICommentOptions[];replyRefs:Map<number,number[]>};
function invalid(reason:string):never{throw Error('Word rà soát: '+reason);}
function validDate(date:string){if(!Number.isFinite(Date.parse(date)))return invalid('ngày không hợp lệ.');return new Date(date);}
function checkedText(value:string,max:number){if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value))return invalid('nội dung rà soát không hợp lệ.');return value;}
function equal(a:unknown,b:unknown){return JSON.stringify(a)===JSON.stringify(b);}
export function prepareWordReview(d:typeof import('docx'),input:DocumentContent,review?:WordReview):ReviewPlan{
 const content=structuredClone(validateContent(input)),boundaries=new WeakMap<DocumentContent,Boundary>(),changes=new WeakMap<DocumentContent,Change>(),paragraphChanges=new WeakMap<DocumentContent,ParagraphChange>();
 const comments:import('docx').ICommentOptions[]=[],replyRefs=new Map<number,number[]>();
 if(!review)return {content,boundaries,changes,paragraphChanges,comments,replyRefs};
 if(review.comments){
  if(review.comments.length>200)return invalid('tối đa 200 luồng bình luận.');
  const model=editorSchema.nodeFromJSON(content);
  const ranges=review.comments.map((c,i)=>{
   if(!isWordTextRange(model,c.from,c.to))return invalid('neo bình luận '+(i+1)+' chứa đối tượng hoặc cấu trúc chưa hỗ trợ.');
   return {...c,id:i};
  });
  let replyId=ranges.length;
  function body(text:string){return checkedText(text,4000).split(/\r?\n/).map(line=>new d.Paragraph({children:[new d.TextRun(line)]}));}
  for(const c of ranges){
   comments.push({id:c.id,author:checkedText(c.author,300),date:validDate(c.date),resolved:c.resolved,children:body(c.body)});
   for(const reply of c.replies){if(replyId>=1000)return invalid('quá nhiều phản hồi.');const ids=replyRefs.get(c.id)??[];ids.push(replyId);replyRefs.set(c.id,ids);comments.push({id:replyId++,parentId:c.id,author:checkedText(reply.author,300),date:validDate(reply.date),children:body(reply.body)});}
  }
  const started=new Set<number>(),ended=new Set<number>();
  function walk(parent:DocumentContent,pos:number){
   if(!parent.content)return;
   let at=pos+(parent.type==='doc'?0:1);
   const output:DocumentContent[]=[];
   for(const n of parent.content){
    const pm=editorSchema.nodeFromJSON(n),end=at+pm.nodeSize;
    if(n.type==='text'&&n.text){
     const hits=ranges.filter(r=>r.from<end&&r.to>at);
     if(hits.length){
      const cuts=[...new Set([0,n.text.length,...hits.flatMap(r=>[r.from-at,r.to-at]).filter(v=>v>0&&v<n.text!.length)])].sort((a,b)=>a-b);
      for(let i=0;i<cuts.length-1;i++){
       const lo=cuts[i]!,hi=cuts[i+1]!;
       // Never cut a UTF-16 surrogate pair.
       if(lo>0&&/[\ud800-\udbff]/u.test(n.text[lo-1]!)&&/[\udc00-\udfff]/u.test(n.text[lo]!))return invalid('neo chia đôi ký tự Unicode.');
       const piece={...n,text:n.text.slice(lo,hi)};
       const start=hits.filter(r=>r.from===at+lo).map(r=>r.id),finish=hits.filter(r=>r.to===at+hi).map(r=>r.id).reverse();
       start.forEach(x=>started.add(x));finish.forEach(x=>ended.add(x));boundaries.set(piece,{start,end:finish});output.push(piece);
      }
     }else output.push(n);
    }else{walk(n,at);output.push(n);}
    at=end;
   }
   parent.content=output;
  }
  walk(content,0);
  if(started.size!==ranges.length||ended.size!==ranges.length)return invalid('không bảo toàn được mọi neo bình luận.');
 }else if(review.revision){
  const base=validateContent(review.revision.base),author=checkedText(review.revision.author,300),date=validDate(review.revision.date).toISOString();
  const before=base.content??[],after=content.content??[];
  if(before.length!==after.length)return invalid('chưa hỗ trợ thay đổi cấu trúc đoạn/bảng trong Track Changes.');
  let serial=0;
  type Char={text:string;marks:DocumentContent['marks']};
  const chars=(n:DocumentContent):Char[]=>{
   const out:Char[]=[];
   for(const child of n.content??[]){
    if(child.type!=='text'||child.marks?.some(m=>m.type==='link'))return invalid('Track Changes hiện chỉ hỗ trợ đoạn chữ không có đối tượng hoặc liên kết.');
    for(const text of Array.from(child.text??''))out.push({text,marks:child.marks});
   }
   if(out.length>100000)return invalid('đoạn quá dài.');
   return out;
  };
  const same=(a:Char,b:Char)=>a.text===b.text&&equal(a.marks??[],b.marks??[]);
  function emit(items:Char[],kind?:'insert'|'delete'){
   const nodes:DocumentContent[]=[];
   for(const item of items){
    const prev=nodes.at(-1);
    if(prev&&equal(prev.marks??[],item.marks??[]))prev.text+=item.text;
    else nodes.push({type:'text',text:item.text,...item.marks?{marks:item.marks}:{}});
   }
   if(kind)for(const node of nodes)changes.set(node,{kind,id:serial++,author,date});
   return nodes;
  }
  for(let i=0;i<before.length;i++){
   const a=before[i]!,z=after[i]!;
   if(equal(a,z))continue;
   if(a.type!==z.type||!['paragraph','heading'].includes(z.type??''))return invalid('thay đổi cấu trúc đoạn chưa hỗ trợ.');
   const allowed=new Set(['textAlign','spaceBefore','spaceAfter','paragraphLineHeight','indentLeft','indentRight','indentFirst','keepWithNext','keepLinesTogether','widowControl','pageBreakBefore']);
   const aa=a.attrs??{},za=z.attrs??{};
   if(!equal(aa,za)){
    if([...new Set([...Object.keys(aa),...Object.keys(za)])].some(k=>!equal(aa[k]??null,za[k]??null)&&!allowed.has(k)))return invalid('thay đổi thuộc tính đoạn chưa hỗ trợ.');
    if(aa.wordStyleChain||za.wordStyleChain)return invalid('thay đổi style Word tùy chỉnh chưa hỗ trợ.');
    paragraphChanges.set(z,{id:serial++,author,date,previous:a});
   }
   const x=chars(a),y=chars(z);
   // Equal text with new formatting is a native rPrChange, not a fake delete/insert.
   if(x.length===y.length&&x.every((c,i)=>c.text===y[i]!.text)){
    const output:DocumentContent[]=[];
    const previous:DocumentContent['marks'][]=[];
    const supported=(marks:DocumentContent['marks'])=>(marks??[]).every(m=>['bold','italic','strike','underline','textStyle','highlight','scriptPosition'].includes(m.type)&& (m.type!=='textStyle'||Object.keys(m.attrs??{}).every(k=>['fontFamily','fontSize','color','backgroundColor'].includes(k)||m.attrs?.[k]==null)));
    for(let j=0;j<y.length;j++){
     const old=x[j]!,now=y[j]!,prev=output.at(-1);
     if(!same(old,now)&&(!supported(old.marks)||!supported(now.marks)))return invalid('định dạng chữ chưa hỗ trợ trong Track Changes.');
     if(prev&&equal(prev.marks??[],now.marks??[])&&equal(previous.at(-1)??[],old.marks??[]))prev.text+=now.text;
     else{output.push({type:'text',text:now.text,...now.marks?{marks:now.marks}:{}});previous.push(old.marks);}
    }
    output.forEach((n,j)=>{if(!equal(n.marks??[],previous[j]??[]))changes.set(n,{kind:'format',id:serial++,author,date,previousMarks:previous[j]});});
    z.content=output;continue;
   }
   let lo=0,tail=0;
   while(lo<x.length&&lo<y.length&&same(x[lo]!,y[lo]!))lo++;
   while(tail<x.length-lo&&tail<y.length-lo&&same(x[x.length-1-tail]!,y[y.length-1-tail]!))tail++;
   z.content=[...emit(y.slice(0,lo)),...emit(x.slice(lo,x.length-tail),'delete'),...emit(y.slice(lo,y.length-tail),'insert'),...emit(y.slice(y.length-tail))];
  }
  if(!serial)return invalid('bản nháp không có thay đổi để xuất.');
 }
 return {content,boundaries,changes,paragraphChanges,comments,replyRefs};
}
