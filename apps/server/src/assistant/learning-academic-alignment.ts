import {extractPartialEvidence} from './learning-partial-evidence.js';
// Review candidates, not automatic paraphrase/antecedent resolution.
// Keep differences in modality, temporal qualification and proof strength.
type Frame={kind:'observation'|'non-implication'|'study-scope'|'publication';actor:string|null;core:string[];qualifiers:string[];reference?:{mention:string;proposedActor:string;start:number;end:number}};
type Span={start:number;end:number;text:string};
type Entry=Span&{frame:Frame};
const norm=(s:string)=>s.normalize('NFC').trim().replace(/[ \t]+/gu,' ');
const group='Nhóm(?: nghiên cứu| kiểm thử| khảo sát| phát triển| [A-Z][0-9]?)';
const groupMention=new RegExp('(?<![\\p{L}\\p{M}])('+group+')(?![\\p{L}\\p{M}\\d])','giu');
const network=(s:string)=>/Internet/u.test(s)?'Internet':'LAN';
const safeCount=(s:string)=>/^[1-9]\d{0,5}$/u.test(s);
function actorFor(raw:string,text:string,region:Span):Pick<Frame,'actor'|'reference'>{
 if(raw!=='Nhóm này'&&raw!=='Nhóm')return {actor:raw};
 // A candidate antecedent is allowed only from the same paragraph, within
 // the preceding two sentences; no quotation, attribution, competing actors,
 // or unrecognized mention of another group. Never change the original span.
 const before=text.slice(0,region.start),paragraph=before.slice(Math.max(before.lastIndexOf('\n'),before.lastIndexOf('\r'))+1);
 if(!paragraph.trim()||/["“”«»\x60:<>!?]/u.test(paragraph))return {actor:null};
 const recent=[...new Intl.Segmenter('vi',{granularity:'sentence'}).segment(paragraph)].slice(-2);
 const recentStart=recent[0]?.index??paragraph.length;
 const found=[...paragraph.matchAll(groupMention)];
 const distinct=new Set(found.map(m=>m[1]!.toLocaleLowerCase('vi')));
 if(distinct.size!==1||!found.length||/(?:^|[^\p{L}\p{M}])(?:họ|chúng tôi)(?=$|[^\p{L}\p{M}])/iu.test(paragraph))return {actor:null};
 const last=found.at(-1)!;
 if(last.index!<recentStart)return {actor:null};
 const residual=paragraph.replace(groupMention,'');
 if(/(?:^|[^\p{L}\p{M}])nhóm(?:$|[^\p{L}\p{M}])/iu.test(residual))return {actor:null};
 const mention=last[1]!,proposedActor=mention.charAt(0).toLocaleUpperCase('vi')+mention.slice(1);
 const start=region.start-paragraph.length+last.index!;
 return {actor:proposedActor,reference:{mention,proposedActor,start,end:start+mention.length}};
}
function frameOf(region:Span,document:string):Frame|null{
 const s=norm(region.text);
 if(/["“”«»\x60:!?<>]/u.test(s))return null;
 const observation=/^Trong (quá trình|giai đoạn) kiểm thử, (nhóm nghiên cứu|nhóm kiểm thử) ghi nhận các bản sao hội tụ sau khi (kết nối lại|nối kết lại)\.$/u.exec(s);
 if(observation){
  const a=observation[2]!;
  return {kind:'observation',actor:a.charAt(0).toLocaleUpperCase('vi')+a.slice(1),core:['replicas','convergence','after-reconnect'],qualifiers:['observed',observation[1]!]};
 }
 const ni=/^(?:Tuy nhiên, )?(sự|việc) hội tụ (không chứng minh rằng|không có nghĩa là) ý định của từng tác giả được (bảo toàn|giữ nguyên)\.$/u.exec(s);
 if(ni)return {kind:'non-implication',actor:null,core:['convergence','author-intent','not-established'],qualifiers:[ni[2]!]};
 const study=new RegExp('^('+group+'|Nhóm này|Nhóm) (mới|đã) thử nghiệm với (\\d+) người (trong mạng nội bộ|trong mạng LAN|qua Internet), (?:nhưng )?chưa đánh giá khả năng hỗ trợ (\\d+) người (qua Internet|khi sử dụng Internet|trong mạng nội bộ|trong mạng LAN)\\.$','u').exec(s);
 if(study&&safeCount(study[3]!)&&safeCount(study[5]!)){
  return {kind:'study-scope',...actorFor(study[1]!,document,region),core:[study[3]!,network(study[4]!),study[5]!,network(study[6]!), 'not-evaluated'],qualifiers:[study[2]!,study[6]==='khi sử dụng Internet'?'while-using':'network-scope']};
 }
 const pub=/^(Kết quả|Báo cáo) chỉ được công bố (khi|sau khi) (hội đồng chấp thuận|hội đồng phê duyệt)\.$/u.exec(s);
 if(pub)return {kind:'publication',actor:null,core:[pub[1]!,pub[3]!],qualifiers:[pub[2]!]};
 return null;
}
export function extractAcademicCandidates(document:string){
 const partial=extractPartialEvidence(document);
 const entries:Entry[]=partial.regions.flatMap(r=>{
  if(!r.text.trim()||/["“”«»\x60:<>]/u.test(r.text))return [];
  const frame=frameOf(r,document);return frame?[{start:r.start,end:r.end,text:r.text,frame}]:[];
 });
 return {entries,regions:partial.regions,limited:partial.limited};
}
export function alignAcademicCandidates(source:string,candidate:string){
 const left=extractAcademicCandidates(source),right=extractAcademicCandidates(candidate);
 const pairs:{source:Entry;candidate:Entry;state:'POTENTIAL_ALIGNMENT'|'REVIEW_QUALIFIERS'|'REVIEW_CORE_CHANGE'|'AMBIGUOUS_ACTOR';differences:string[]}[]=[];
 // Only unique kind on both sides. No greedy assignment in repeated claims.
 for(const a of left.entries){
  if(left.entries.filter(r=>r.frame.kind===a.frame.kind).length!==1)continue;
  const matches=right.entries.filter(r=>r.frame.kind===a.frame.kind);
  if(matches.length!==1)continue;
  const b=matches[0]!,differences:string[]=[];
  if(JSON.stringify(a.frame.core)!==JSON.stringify(b.frame.core))differences.push('CORE_FIELDS');
  if(a.frame.actor!==b.frame.actor)differences.push('ACTOR');
  if(JSON.stringify(a.frame.qualifiers)!==JSON.stringify(b.frame.qualifiers))differences.push('QUALIFIERS');
  if(a.frame.reference||b.frame.reference)differences.push('REFERENCE_REVIEW');
  const needsActor=a.frame.kind==='study-scope'&&(a.frame.actor===null||b.frame.actor===null);
  const state=needsActor?'AMBIGUOUS_ACTOR':differences.includes('CORE_FIELDS')||differences.includes('ACTOR')?'REVIEW_CORE_CHANGE':differences.length?'REVIEW_QUALIFIERS':'POTENTIAL_ALIGNMENT';
  pairs.push({source:a,candidate:b,state,differences});
 }
 return {pairs,sourceUnaligned:left.entries.length-pairs.length,candidateUnaligned:right.entries.length-pairs.length,semanticStatus:'UNKNOWN' as const,requiresReview:true};
}
