import { contentToText, validateContent, type DocumentContent, type FactAlignment, type QualityCheck, type RichMergeInput } from '@converge/shared';
import { binding, extractDocument, factIdentity, normalizeIdentity } from '../hybrid/facts.js';
import { verifyHybridCandidate } from '../hybrid/engine.js';
const textInput=(input:RichMergeInput)=>({base:contentToText(input.base),source:contentToText(input.source),target:contentToText(input.target)});
export function alignFacts(input:RichMergeInput,candidate:string):FactAlignment[]{
  const texts=textInput(input),base=extractDocument(texts.base,'base').facts,source=extractDocument(texts.source,'source').facts,target=extractDocument(texts.target,'target').facts,current=extractDocument(candidate,'candidate').facts,known=[...base,...source,...target];
  const alignments:FactAlignment[]=[];
  for(const fact of [...new Map([...source,...target].map(f=>[factIdentity(f),f])).values()]){
    const exact=current.filter(f=>factIdentity(f)===factIdentity(fact)),updated=current.filter(f=>binding(f)===binding(fact));
    const deletionRequested=Boolean(texts.base)&&(!texts.source.trim()||!texts.target.trim());
    const old=base.some(f=>factIdentity(f)===factIdentity(fact));
    alignments.push({fact,classification:exact.length?exact.some(f=>f.evidence.quote===fact.evidence.quote)?'UNCHANGED':'NORMALIZED_EQUIVALENT':updated.length?'UPDATED':deletionRequested?'DELETION_REQUESTED':old?'UNALIGNED':'POTENTIAL_LOSS',matches:(exact.length?exact:updated).map(f=>f.id),basis:'Literal binding inside the selected anchored region; no cross-entity inference or confirmed intent',confirmedIntent:false});
  }
  for(const fact of current)if(!known.some(old=>factIdentity(old)===factIdentity(fact)))alignments.push({fact,classification:known.some(old=>binding(old)===binding(fact))?'UPDATED':'UNSUPPORTED_NEW',matches:known.filter(old=>binding(old)===binding(fact)).map(f=>f.id),basis:'New representation or unsupported claim; semantic alignment remains unresolved',confirmedIntent:false});
  return alignments;
}
function marks(node:DocumentContent):string[]{return [...(node.marks??[]).map(mark=>JSON.stringify(mark)),...(node.content??[]).flatMap(marks)];}
function styles(node:DocumentContent):string[]{return [...Object.entries(node.attrs??{}).filter(([,value])=>value!==null&&value!==undefined).map(([key,value])=>JSON.stringify([node.type,key,value])),...(node.content??[]).flatMap(styles)];}
export function verifyQuality(input:RichMergeInput,result:DocumentContent|null){
  if(result===null)return {structureValidity:'PASS' as const,alignments:[],verification:{status:'UNKNOWN' as const,checks:[] as QualityCheck[],unresolved:['Chưa tạo nội dung; yêu cầu người duyệt quyết định.']}};
  const texts=textInput(input),candidate=result?contentToText(result):'',checks:QualityCheck[]=[];
  let structureValidity:'PASS'|'FAIL'='PASS';
  if(result)try{validateContent(result);}catch{structureValidity='FAIL';checks.push({type:'STRUCTURE_LOSS',status:'FAIL',scope:'shared-rich-text-schema',reason:'Kết quả không hợp lệ theo schema dùng chung.',evidence:[]});}
  const old=verifyHybridCandidate(texts,candidate),deletionRequested=Boolean(texts.base)&&(!texts.source.trim()||!texts.target.trim());
  if(deletionRequested){
    const surviving=texts.source.trim()?texts.source:texts.target;
    if(surviving.trim()&&surviving!==texts.base){
      checks.push({type:'INFORMATION_LOSS',status:'UNKNOWN',scope:'delete-versus-edit',
        reason:'Một nhánh xóa nội dung, nhánh kia sửa nội dung đó. Cần xác nhận việc xóa hay giữ bản sửa trước khi hợp nhất.',
        evidence:[texts.base,surviving]});
    }
  }
  for(const finding of old.verification.findings){if(finding.validator==='content-omission'&&deletionRequested)continue;checks.push({type:finding.validator.includes('reference')?'WRONG_REFERENCE':finding.validator.includes('negation')||finding.validator.includes('polarity')?'NEGATION_ERROR':finding.validator.includes('temporal')?'TEMPORAL_ERROR':finding.validator.includes('provenance')?'UNSUPPORTED_FACT':finding.validator.includes('omission')?'INFORMATION_LOSS':'CONTRADICTION',status:finding.status,scope:`${finding.validator}:${finding.certainty}`,reason:finding.reason,evidence:finding.evidence.map(e=>e.quote)});}
  // An independent lexical dimension check. Invalid time-unit phrases need not
  // be parseable as valid facts before we can reject that transformation.
  const timeClaim=/([^.!?\n]+?(?:có hiệu lực trong|hết hạn sau|được lưu trong))\s+(\d+(?:[,.]\d+)?)\s+(giây|phút|giờ|ngày|đồng|kg|gam|lít|ml|mét|km|người)(?!\p{L})/gu;
  const originals=[...texts.source.matchAll(timeClaim),...texts.target.matchAll(timeClaim)];
  for(const match of candidate.matchAll(timeClaim))if(!['giây','phút','giờ','ngày'].includes(match[3]!)&&originals.some(old=>normalizeIdentity(old[1]!)===normalizeIdentity(match[1]!)&&['giây','phút','giờ','ngày'].includes(old[3]!)))checks.push({type:'UNIT_ERROR',status:'FAIL',scope:'duration-predicate-dimension',reason:'Thuộc tính thời hạn bị đổi sang đại lượng không phải thời gian; proof chỉ kết luận phép biến đổi này không được hỗ trợ.',evidence:[match[0],...originals.map(m=>m[0])]});
  const alignments=alignFacts(input,candidate);
  for(const row of alignments)if(['POTENTIAL_LOSS','UNALIGNED','DELETION_REQUESTED'].includes(row.classification))checks.push({type:'INFORMATION_LOSS',status:'UNKNOWN',scope:'fact-alignment',reason:row.classification==='DELETION_REQUESTED'?'Có yêu cầu xóa ở một nhánh; cần xác nhận xóa hay giữ bản sửa, không mặc định là mất dữ liệu.':'Fact chưa được ánh xạ; có thể đã cập nhật, diễn đạt lại hoặc bị bỏ.',evidence:[row.fact.evidence.quote]});
  const candidateFacts=extractDocument(candidate,'candidate').facts,knownFacts=[...extractDocument(texts.source,'source').facts,...extractDocument(texts.target,'target').facts];
  for(const fact of candidateFacts){const matching=knownFacts.filter(old=>normalizeIdentity(old.subject)===normalizeIdentity(fact.subject)&&old.predicate===fact.predicate);if(matching.length&&!matching.some(old=>old.condition===fact.condition&&old.scope===fact.scope&&old.time===fact.time))checks.push({type:'SCOPE_ERROR',status:'UNKNOWN',scope:'explicit-context-binding',reason:'Candidate thay đổi/bỏ thời gian, phạm vi hoặc điều kiện; chưa có quyết định xác nhận.',evidence:[fact.evidence.quote,...matching.map(f=>f.evidence.quote)]});}
  if(result){const expectedMarks=new Set([...marks(input.source),...marks(input.target)]),actualMarks=new Set(marks(result));for(const mark of expectedMarks)if(!actualMarks.has(mark))checks.push({type:'FORMATTING_LOSS',status:'UNKNOWN',scope:'mark-presence',reason:'Một định dạng có trong nhánh không còn được tìm thấy; có thể do xóa có chủ đích, cần duyệt.',evidence:[mark]});
    const expectedStyles=new Set([...styles(input.source),...styles(input.target)]),actualStyles=new Set(styles(result));for(const style of expectedStyles)if(!actualStyles.has(style))checks.push({type:'FORMATTING_LOSS',status:'UNKNOWN',scope:'block-attribute-presence',reason:'Một thiết lập khối không còn trong candidate; cần xác nhận thay đổi định dạng.',evidence:[style]});
    const nodeTypes=(n:DocumentContent):string[]=>[n.type??'',...(n.content??[]).flatMap(nodeTypes)];const types=nodeTypes(result);for(const kind of ['table','bulletList','orderedList'])if([input.source,input.target].some(n=>nodeTypes(n).includes(kind))&&!types.includes(kind))checks.push({type:'STRUCTURE_LOSS',status:'UNKNOWN',scope:'block-kind-presence',reason:'Bảng/danh sách không còn trong kết quả; chưa có xác nhận bỏ cấu trúc.',evidence:[kind]});}
  const status=checks.some(c=>c.status==='FAIL')?'FAIL' as const:result&&old.verification.status==='PASS'&&checks.every(c=>c.status==='PASS')&&input.contextComplete?'PASS' as const:'UNKNOWN' as const;
  return {structureValidity,alignments,verification:{status,checks,unresolved:[...old.verification.unresolved,...(!input.contextComplete?['Chỉ phân tích vùng được chọn; chưa kiểm chứng đủ toàn văn.']:[])]}};
}
