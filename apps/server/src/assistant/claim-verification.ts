import {extractDocument} from '../lab/hybrid/facts.js';
import type {AssistantGrounding} from '@converge/shared';
/** Unknown fields stay null. Parser output is a bounded hypothesis, never author intent. */
export function claimRecord(audit:AssistantGrounding):AssistantGrounding{
 const parsed=extractDocument(audit.claim,'candidate'),fact=parsed.complete&&parsed.facts.length===1?parsed.facts[0]:undefined;
 return{...audit,verification:{status:audit.status==='LITERAL'?'PASS':'UNKNOWN',reason:audit.status==='LITERAL'?'Nguyên văn hoặc fact alignment trong phạm vi parser.':audit.status==='MODEL_SUPPORTED'?'NLI dự đoán hỗ trợ; chưa phải chứng minh ngữ nghĩa.':'Chưa đủ bằng chứng hoặc parser chưa xác định duy nhất.',subject:fact?.subject??null,relation:fact?.predicate??null,value:fact?.value??null,unit:fact?.unit??null,time:fact?.time??null,condition:fact?.condition??null,scope:fact?.scope??null}};
}
