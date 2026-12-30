/** Experimental, deterministic retrieval from already-authorized chat turns.
 * Caller must filter account, conversation, scope and provider before calling.
 * No persistence, network calls, document access or training on private chats.
 */
export type ChatTurn={request:string;answer:string};
const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase().replace(/[^a-z0-9]+/gu,' ').trim();
const stop=new Set('toi minh ban cua la gi co cho trong ve duoc nao nhieu moi nhat hien tai dung sau nhac lai thong tin mot cac nhung hay thi sao the nao nhu'.split(' '));
const words=(s:string)=>fold(s).split(' ').filter(w=>w.length>1&&!stop.has(w));
const grams=(s:string)=>{const w=fold(s).split(' ');return new Set(w.slice(1).map((v,i)=>w[i]+' '+v));};
// Small, explicit concept groups; experimental retrieval only. These are not
// claims of semantic equivalence for editing or ARSM. Never rewrite facts.
const concepts=[
 ['deadline','han chot','han nop','thoi han','phai hoan tat','phai nop','ngay den han'],
 ['he quan tri du lieu','co so du lieu','luu du lieu','luu bang','he quan tri co so du lieu'],
 ['tham du','tham gia thuc te','nguoi du','du hop','nguoi tham gia'],
 ['ngan sach','kinh phi','chi phi','gia tien'],
 ['thoi gian phan hoi','do tre','phan hoi trong'],
 ['duoc phep xac nhan','phe duyet','quyen duyet','duyet ban cuoi'],
 ['dung luong luu tru','o dia'],
 ['cach thu hai','phuong an 2','lua chon thu hai'],
 ['ty le tra loi','phan tram phan hoi','ty le phan hoi'],
 ['dau tien','ban dau','ban goc'],
 ['moi nhat','cap nhat','cuoi cung','dinh chinh','doi han','sua so','nang dung luong']
];
function conceptIds(s:string){const f=' '+fold(s)+' ';return new Set(concepts.flatMap((terms,i)=>terms.some(t=>f.includes(' '+t+' '))?[i]:[]));}
// Narrow factual recall, not an instruction or a persistent global preference.
const goalSubject='muc tieu (?:cua )?(?:cuoc tro chuyen|buoi trao doi)(?: nay)?';
const goalQuestion=new RegExp('^(?:(?:hay |ban |giup toi |giup minh )?(?:nhac lai|cho biet|noi lai) '+goalSubject+'|'+goalSubject+' (?:la gi|hien tai))$','u');
const goalCancel=new RegExp('^(?:hay )?(?:huy|bo|khong dung|quen) '+goalSubject+'$','u');
const goalSet=new RegExp('^(?:'+goalSubject+'|(?:doi|cap nhat) '+goalSubject+') (?:la|thanh) .{3,400}$','u');
export function recallExplicitConversationGoal(request:string,turns:readonly ChatTurn[]):string|null{
 if(!goalQuestion.test(fold(request)))return null;
 for(const t of turns.slice(-60).reverse()){
  const text=fold(t.request);
  if(goalCancel.test(text))return 'Bạn đã hủy mục tiêu của cuộc trò chuyện này. Hiện không có mục tiêu đang được ghi nhận.';
  if(goalSet.test(text))return 'Lời xác định mục tiêu gần nhất của bạn: “'+t.request.trim()+'”';
 }
 return 'Tôi chưa tìm thấy mục tiêu được bạn xác định rõ trong lịch sử cuộc trò chuyện hiện có.';
}
export function historyRetrievalEnabled(remote:boolean|undefined){return remote===false&&process.env.ASSISTANT_HISTORY_RETRIEVAL==='1';}
export function selectConversationHistory(request:string,turns:readonly ChatTurn[],options:{limit?:number;budget?:number;requestLimit?:number;answerLimit?:number;strategy?:'lexical'|'concept'|'anchored'|'temporal'|'alias'|'focus'|'goal'|'multi-topic'}={}):ChatTurn[]{
 const limit=Math.max(1,Math.min(4,options.limit??3)),budget=Math.max(0,options.budget??3000),rmax=options.requestLimit??350,amax=options.answerLimit??650;
 const strategy=options.strategy??(process.env.ASSISTANT_HISTORY_MULTI_TOPIC==='1'?'multi-topic':process.env.ASSISTANT_HISTORY_GOALS==='1'?'goal':process.env.ASSISTANT_HISTORY_FOCUS==='1'?'focus':process.env.ASSISTANT_HISTORY_ALIASES==='1'?'alias':process.env.ASSISTANT_HISTORY_TEMPORAL==='1'?'temporal':process.env.ASSISTANT_HISTORY_ANCHORS==='1'?'anchored':process.env.ASSISTANT_HISTORY_CONCEPTS==='1'?'concept':'lexical');
 const pool=turns.slice(-60),q=new Set(words(request)),qg=grams(request),conceptMode=strategy!=='lexical',qc=conceptMode?conceptIds(request):new Set<number>(),anchored=['anchored','temporal','alias','focus','goal','multi-topic'].includes(strategy),temporal=['temporal','alias','focus','goal','multi-topic'].includes(strategy);
 // Accept only an explicit, simple declaration in a user-authored request.
 // A model answer cannot establish identity. Ambiguous mappings are ignored.
 const declarations=new Map<string,{name:string;i:number}[]>();
 if(strategy==='alias'||strategy==='focus'||strategy==='goal'||strategy==='multi-topic')for(const [i,turn] of pool.entries()){
  const m=turn.request.trim().match(/^(?:Dự án |Nhóm |Hệ thống |Máy )?([\p{Lu}][\p{L}\p{M}\d-]*(?: [\p{Lu}][\p{L}\p{M}\d-]*){0,3}) (?:có tên viết tắt là|viết tắt là|gọi tắt là|có biệt danh là) ([A-Z][A-Z0-9-]{1,11})[.!]?$/u);
  if(m){const key=fold(m[2]!),items=declarations.get(key)??[];items.push({name:fold(m[1]!),i});declarations.set(key,items);}
 }
 const aliasMatches=[...declarations].filter(([key])=>(' '+fold(request)+' ').includes(' '+key+' '));
 const resolved=aliasMatches.length===1&&new Set(aliasMatches[0]![1].map(x=>x.name)).size===1?aliasMatches[0]![1].at(-1):undefined;
 // Weight distinctive words by document frequency within this conversation.
 const tokenSets=pool.map(t=>new Set(words(t.request+' '+t.answer))),df=new Map<string,number>();
 for(const set of tokenSets)for(const w of set)df.set(w,(df.get(w)??0)+1);
 const weight=(w:string)=>1+Math.log((pool.length+1)/((df.get(w)??0)+1));
 // Only use distinctive adjacent query terms as a soft anchor when
 // that phrase occurs in a small subset of the existing authorized turns.
 // Concept phrases and general discourse words are not identity anchors.
 const generic=new Set([...stop,...concepts.flatMap(g=>g.flatMap(x=>x.split(' '))),...('du an he thong nhom may chu tai lieu bao cao thong tin so lieu cong nghe ten giup hay cho biet giai thich noi dung cap nhat gia tri'.split(' '))]);
 const turnGrams=pool.map(t=>grams(t.request+' '+t.answer));
 const anchors=anchored?[...qg].filter(g=>g.split(' ').every(w=>w.length>1&&!generic.has(w))).filter(g=>{const n=turnGrams.filter(x=>x.has(g)).length;return n>0&&n<=Math.max(2,Math.ceil(pool.length*.25));}):[];
 // Capitalized names that actually occur in this history are stronger
 // anchors than generic word overlap. Do not infer aliases or identity
 // from partial names. Lowercase/ambiguous references keep the soft path.
 const fullTurns=pool.map(t=>[' '+fold(t.request)+' ',' '+fold(t.answer)+' ']);
 const explicitNames=anchored?[...new Set([...request.matchAll(/\p{Lu}[\p{L}\p{M}0-9-]*(?:[ \t]+\p{Lu}[\p{L}\p{M}0-9-]*)*/gu)].filter(m=>m.index!>0||m[0].trim().includes(' ')).map(m=>fold(m[0])).filter(n=>n.length>2&&n.split(' ').length<=4&&fullTurns.some(parts=>parts.some(t=>t.includes(' '+n+' ')))))]:[];
 if(resolved){const alias=aliasMatches[0]![0],at=explicitNames.indexOf(alias);if(at>=0)explicitNames.splice(at,1);if(!explicitNames.includes(resolved.name))explicitNames.push(resolved.name);}
 // Experimental focus resolution: a pronoun in the immediately following
 // request may refer to a single explicitly named focus set by the user.
 // No inference from assistant answers, partial names, or older topics.
 const current=fold(request);
 // Only cross a bounded sequence of explicit acknowledgements; any
 // substantive user message breaks this narrow focus chain.
 let focusIndex=pool.length-1;
 if(strategy==='goal'||strategy==='multi-topic')for(let n=0;n<3&&focusIndex>=0;n++){
  if(!/^(?:duoc|duoc roi|ok|vang|uh|u|toi hieu roi|minh hieu roi|cam on|cam on ban)$/u.test(fold(pool[focusIndex]!.request)))break;
  focusIndex--;
 }
 const last=pool[focusIndex]?.request.trim()??'';
 const focused=(strategy==='focus'||strategy==='goal'||strategy==='multi-topic')&&!explicitNames.length&&!aliasMatches.length&&[...qc].some(c=>c<9)&&/\b(?:cua no|du an do|nhom do|he thong do|may do|doi tuong do)\b/u.test(current)
  ?last.match(/^(?:Quay lại|Tiếp tục nói về|Bây giờ nói về|Chuyển sang) (?:dự án|nhóm|hệ thống|máy) ([\p{Lu}][\p{L}\p{M}\d-]*(?: [\p{Lu}][\p{L}\p{M}\d-]*){0,3})[.!]?$/u):null;
 let focusEvidence:number|undefined;
 if(focused){const name=fold(focused[1]!);if(fullTurns.slice(0,focusIndex).some(parts=>parts[0]!.includes(' '+name+' '))){explicitNames.push(name);focusEvidence=focusIndex;}}
 // Recall explicitly declared conversation goals only when requested.
 // Latest user declaration or cancellation wins. Never infer a goal
 // from model-generated answers or apply it to unrelated requests.
 const goalRecall=(strategy==='goal'||strategy==='multi-topic')&&goalQuestion.test(current);
 let goalEvidence:number|undefined;
 if(goalRecall)for(let i=pool.length-1;i>=0;i--){
  const text=fold(pool[i]!.request);
  if(goalCancel.test(text)||goalSet.test(text)){goalEvidence=i;break;}
 }
 // A recall request needs exactly the latest declaration/cancellation.
 // Excluding outdated goals also prevents an assistant-generated echo
 // from being mistaken for an active user instruction.
 if(goalRecall){
  if(goalEvidence===undefined)return [];
  const raw=pool[goalEvidence]!,turn={request:raw.request.slice(0,rmax),answer:raw.answer.slice(0,amax)};
  return raw.request.length<=rmax&&JSON.stringify([turn]).length<=budget?[turn]:[];
 }
 const ranked=pool.map((t,i)=>{
  const r=new Set(words(t.request)),a=new Set(words(t.answer)),b=grams(t.request+' '+t.answer);
  let score=0;for(const w of q){if(r.has(w))score+=weight(w);if(a.has(w))score+=.7*weight(w);}
  for(const g of qg)if(b.has(g)&&g.split(' ').some(w=>q.has(w)))score+=1.5;
  // Only boost matching concepts when ordinary lexical evidence exists.
  // A concept match alone cannot justify switching to another subject.
  const matched=anchors.filter(g=>b.has(g)).length;
  if(score>0&&qc.size&&(!anchors.length||matched)){const hc=conceptIds(t.request+' '+t.answer);for(const c of qc)if(hc.has(c))score+=3.5;}
  if(matched)score+=6*matched;
  const nameMatches=explicitNames.filter(n=>fullTurns[i]!.some(t=>t.includes(' '+n+' '))).length;
  return {i,score,nameMatches};
 }).sort((a,b)=>b.nameMatches-a.nameMatches||b.score-a.score||b.i-a.i);
 // Multi-topic comparison: reserve one user-authored evidence turn per
 // explicitly named subject. Do not treat assistant-only claims or a turn
 // mentioning several subjects as an unambiguous attribution.
 if(strategy==='multi-topic'&&explicitNames.length>=2&&explicitNames.length<=limit&&[...qc].some(c=>c<9)&&/\b(?:so sanh|doi chieu|lan luot|ca hai|tung|va)\b/u.test(current)){
  const initial=/\b(?:ban dau|luc dau|ban goc|truoc khi)\b/u.test(current);
  const latest=/\b(?:moi nhat|hien tai|cuoi cung|sau cap nhat)\b/u.test(current);
  const evidence=initial&&latest?[]:explicitNames.map(name=>{
   const candidates=ranked.filter(r=>{
    const t=pool[r.i]!;
    return fullTurns[r.i]![0]!.includes(' '+name+' ')&&explicitNames.filter(n=>fullTurns[r.i]![0]!.includes(' '+n+' ')).length===1&&[...qc].some(c=>c<9&&conceptIds(t.request).has(c))&&!/\?\s*$/u.test(t.request)&&!/^(?:hay |ban )?(?:cho biet|nhac lai|so sanh|doi chieu|giai thich)\b/u.test(fold(t.request));
   });
   return (initial?candidates.sort((a,b)=>a.i-b.i):latest?candidates.sort((a,b)=>b.i-a.i):candidates)[0]?.i;
  });
  if(evidence.length===explicitNames.length&&evidence.every((i):i is number=>i!==undefined)&&new Set(evidence).size===explicitNames.length){
   const picked=evidence.sort((a,b)=>a-b).map(i=>({request:pool[i]!.request,answer:pool[i]!.answer.slice(0,amax)}));
   if(picked.every(t=>t.request.length<=rmax)&&JSON.stringify(picked).length<=budget)return picked;
  }
 }
 // Always retain newest turn for elliptical follow-ups. For explicit topic
 // references, reserve other slots for the strongest evidence, including
 // earlier corrections. Preserve chronological order so dates are not reversed.
 const selected=new Set<number>();if(pool.length)selected.add(pool.length-1);
 if(resolved&&limit>=3)selected.add(resolved.i);
 if(focusEvidence!==undefined&&limit>=3)selected.add(focusEvidence);

 // Only apply temporal ordering to a single explicit named subject and a
 // recognizable attribute. Keep original text, not a computed fact.
 // Multiple subjects and unresolved references use normal retrieval.
 const queryFold=fold(request),timeCue=/\b(?:ban dau|luc dau|ban goc|truoc khi|moi nhat|hien tai|cuoi cung|sau cap nhat|sau cung)\b/u.test(queryFold);
 if(temporal&&timeCue&&explicitNames.length===1&&[...qc].some(c=>c<9)&&limit>=3){
  const relevant=ranked.filter(r=>r.nameMatches>0&&[...qc].some(c=>c<9&&conceptIds(pool[r.i]!.request+' '+pool[r.i]!.answer).has(c))).map(r=>r.i).sort((a,b)=>a-b);
  if(relevant.length>=2){if(selected.size+2<=limit){selected.add(relevant[0]!);selected.add(relevant.at(-1)!);}else if(selected.size<limit){selected.add(/\b(?:ban dau|luc dau|ban goc|truoc khi)\b/u.test(queryFold)?relevant[0]!:relevant.at(-1)!);}}
 }
 for(const r of ranked){if(selected.size>=limit)break;if(r.score>0)selected.add(r.i);}
 for(let i=pool.length-1;i>=0&&selected.size<limit;i--)selected.add(i);
 // Prioritize recent turn, then relevance under hard character budget.
 // Restore chronological order after selection. No partial fabricated facts.
 const ordered=[...selected].sort((a,b)=>a===b?0:a===pool.length-1?-1:b===pool.length-1?1:a===resolved?.i?-1:b===resolved?.i?1:a===focusEvidence?-1:b===focusEvidence?1:ranked.findIndex(x=>x.i===a)-ranked.findIndex(x=>x.i===b)||b-a);
 const included:{i:number;turn:ChatTurn}[]=[];let used=2;
 for(const i of ordered){const t=pool[i]!,turn={request:t.request.slice(0,rmax),answer:t.answer.slice(0,amax)},cost=JSON.stringify(turn).length+1;if(used+cost>budget)continue;included.push({i,turn});used+=cost;}
 return included.sort((a,b)=>a.i-b.i).map(x=>x.turn);
}
