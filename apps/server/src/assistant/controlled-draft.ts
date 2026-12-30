import type {ProviderInput} from './provider.js';
import {requestedWritingPlan} from './writing-contract.js';
import {technicalFreeDraft,draftPremiseRealizations} from './draft-premises.js';

export const controlledDraftNote='Model chưa hoàn thành bản nháp đáp ứng các kiểm tra nội dung và cấu trúc. Bản nháp này được biên soạn có kiểm soát bằng quy tắc từ các tình huống giả định; không phải kết quả kiểm chứng một hệ thống thực tế.';
export const controlledTransferDraftNote='Bản phân tích được biên soạn bằng quy tắc theo dàn ý cộng tác tài liệu ngoại tuyến. Các điều kiện là giả thiết phân tích, không phải thuộc tính đã xác nhận của một hệ thống thực tế; đây không phải bài viết tự do thuần model.';
/** Prefer a declared argument plan for supported comparisons or a bounded
 * benefits/limitations essay, rather than accepting unverified mechanisms.
 * Do not trade a user's additional topic or source for this bounded plan. */
export function plannedOfflineTransmissionDraft(input:ProviderInput){
 const s=input.request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase(),p=requestedWritingPlan(input);
 if(!p||!/\b(?:ngoai tuyen|offline)\b/u.test(s)||!/\b(?:tai lieu|cap nhat)\b/u.test(s))return null;
 const localComparison=p.paragraphs===2&&/sua.*(?:tai lieu|ban).*cuc bo/u.test(s)&&/truyen thay doi/u.test(s),triggerComparison=p.paragraphs===2&&/phan biet.*khoi phat/u.test(s)&&/kha nang truyen/u.test(s)&&/nhan du cap nhat/u.test(s),benefits=p.paragraphs===3&&/loi ich/u.test(s)&&/gioi han/u.test(s)&&/cong tac tai lieu/u.test(s);
 if(!localComparison&&!triggerComparison&&!benefits||/\b(?:webrtc|websocket|indexeddb|postgresql|ma hoa|bao mat|ack|quyen truy cap|khoi phuc|sao luu|dinh dang|bang bieu|lich su phien ban|so sanh thuat toan)\b/u.test(s))return null;
 return composeControlledDraft(input);
}
/** Bounded fallback for source-free Vietnamese offline-document analysis or
 * research-note organization. This is declared rule composition, not training.
 * It composes complete, declared conditional propositions, not model prose.
 * Unsupported subjects/instructions fall through; no observed facts are made. */
export function composeControlledDraft(input:ProviderInput){
 const plan=requestedWritingPlan(input),request=input.request.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
 if(!technicalFreeDraft(input)||!plan?.wordRange||plan.paragraphs<2||plan.paragraphs>3||plan.sentencesPerParagraph)return null;
 const notes=/ghi chu nghien cuu/u.test(request)&&/(?:to chuc|sap xep|tim lai)/u.test(request),offline=/(?:ngoai tuyen|offline)/u.test(request)&&/(?:tai lieu|cong tac)/u.test(request);
 if(!offline&&!notes||notes&&plan.paragraphs!==2)return null;
 const range=plan.wordRange;
 if(/\b(?:dich|tieng anh|tieng phap|english|song ngu|dan y|gach dau dong|duoi dang|trich dan|khong de cap|khong noi|khong dua|khong dung|tranh dung|dung de cap|chi tap trung|chi ban ve|theo phong cach|bat buoc|xung ho)\b/u.test(request))return null;
 const distinction=/(?:khac nhau|phan biet|truyen thay doi)/u.test(request);
 type Rule=Parameters<typeof draftPremiseRealizations>[0];
 const groups:Rule[][]=notes?[['notesOrganize','notesReference'],['notesRetrieval','notesToolChoice']]:plan.paragraphs===3?[['localWork','efficiency'],['sharing','sync'],['recovery','intent']]:distinction?[['localWork','localScope'],['transferTrigger','sync']]:[['localWork','sharing'],['recovery','intent','implementation']];
 const options=groups.map(group=>group.reduce<{text:string;rules:Rule[]}[]>((rows,rule)=>rows.flatMap(row=>draftPremiseRealizations(rule).map(text=>({text:[row.text,text].filter(Boolean).join(' '),rules:[...row.rules,rule]}))),[{text:'',rules:[]}]));
 const count=(s:string)=>s.trim().split(/\s+/u).filter(Boolean).length,target=(range.min+range.max)/2;
 let states=new Map<number,{paragraphs:string[];rules:Rule[][];cost:number}>([[0,{paragraphs:[],rules:[],cost:0}]]);
 for(const variants of options){const next=new Map<number,{paragraphs:string[];rules:Rule[][];cost:number}>();for(const [used,state] of states)for(const variant of variants){const size=count(variant.text),total=used+size;if(total>range.max)continue;const cost=state.cost+Math.abs(size-target/plan.paragraphs),prior=next.get(total);if(!prior||cost<prior.cost)next.set(total,{paragraphs:[...state.paragraphs,variant.text],rules:[...state.rules,variant.rules],cost});}states=next;}
 const valid=[...states].filter(([n])=>n>=range.min).sort((a,b)=>Math.abs(a[0]-target)-Math.abs(b[0]-target)||a[1].cost-b[1].cost);if(!valid.length)return null;
 const result=valid[0]![1];return{text:result.paragraphs.join('\n\n'),rules:result.rules,provenance:'controlled-draft' as const};
}
