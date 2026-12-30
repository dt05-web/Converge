const fold=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/gu,'d').toLowerCase();
const mechanisms=[
 ['volatile-memory','bộ nhớ tạm(?: thời)?|bo nho tam(?: thoi)?|RAM|volatile memory|temporary memory|in-memory'],
 ['indexeddb','IndexedDB'],['local-storage','localStorage'],['websocket','WebSocket'],['webrtc','WebRTC'],
 ['postgresql','PostgreSQL'],['redis','Redis'],['encryption','mã hóa|ma hoa|encrypt(?:ed|ion)?|AES(?:-256)?'],
] as const;
const matches=(text:string,pattern:string)=>[...text.matchAll(new RegExp('(?<![\\p{L}\\p{N}])(?:'+pattern+')(?![\\p{L}\\p{N}])','giu'))];
const guarantees=[
 ['no-data-loss','(?:đảm bảo|dam bao|bảo đảm|bao dam|guarantee[sd]?|ensure[sd]?)\\s+(?:rằng\\s+|rang\\s+)?(?:không (?:bị )?mất (?:dữ liệu|cập nhật)|khong (?:bi )?mat (?:du lieu|cap nhat)|no data loss)'],
 ['always-synced','(?:luôn|luon)\\s+(?:được\\s+|duoc\\s+)?(?:đồng bộ|dong bo)|always\\s+(?:synchronized|synchronised|synced)'],
 ['absolute-safety','(?:an toàn tuyệt đối|an toan tuyet doi|absolutely safe)'],
 ['assurance-strengthening','(?:đảm bảo|dam bao|bảo đảm|bao dam|guarantee[sd]?|ensure[sd]?)'],
] as const;
function positive(text:string,at:number){
 if([...text.matchAll(/“[^”]*”|"[^"]*"/gu)].some(m=>at>m.index&&at<m.index+m[0].length))return false;
 const before=fold(text.slice(0,at).split(/[.!?;\n]/u).at(-1)??'');
 return !/\b(?:(?:khong|chua)(?:\s+(?:the|hoan toan|chac chan|duoc|cam ket|khang dinh)){0,3}|khong phai luc nao cung|khong co cach nao|cannot|not(?:\s+necessarily)?|does not|do not|doesn['’]t|don['’]t|can['’]t|isn['’]t|aren['’]t|won['’]t)\s*$/u.test(before);
}
function authorizes(request:string,pattern:string){
 return matches(request,pattern).some(m=>{
  const prefix=fold(request.slice(0,m.index).split(/[.!?;\n]/u).at(-1)??'');
  const action=/(?:them|bo sung|giai thich|mo ta|trinh bay|neu)\b[^.!?;]{0,70}$/u.exec(prefix);
  return !!action&&!/\b(?:khong|dung|chua)\b/u.test(prefix.slice(0,action.index).split(',').at(-1)??'');
 });
}
/** Flags only recognized additions; absence of findings is NOT a proof that
 * every fact or paraphrase is preserved. No open-world factual judgment. */
export function unsupportedEditClaims(original:string,proposed:string,request=''){
 const findings:{id:string;quote:string;reason:string}[]=[];
 for(const [id,pattern] of mechanisms){
  if(matches(original,pattern).length||authorizes(request,pattern))continue;
  const added=matches(proposed,pattern)[0];if(added)findings.push({id:'UNSUPPORTED_IMPLEMENTATION_DETAIL:'+id,quote:added[0],reason:'Đề xuất thêm chi tiết cơ chế “'+added[0]+'” chưa có trong đoạn gốc hoặc yêu cầu bổ sung rõ ràng.'});
 }
 for(const [id,pattern] of guarantees){
  if(id==='assurance-strengthening'&&findings.some(f=>f.id.startsWith('UNSUPPORTED_ASSURANCE:')))continue;
  if(matches(original,pattern).some(m=>positive(original,m.index))||authorizes(request,pattern))continue;
  const added=matches(proposed,pattern).find(m=>positive(proposed,m.index));
  if(added)findings.push({id:'UNSUPPORTED_ASSURANCE:'+id,quote:added[0],reason:'Đề xuất thêm lời bảo đảm “'+added[0]+'” chưa có căn cứ trong đoạn gốc; không coi suy luận này là dữ kiện.'});
 }
 const frequency='thường|thuong|luôn|luon|chắc chắn|chac chan|always|usually|certainly';
 if(matches(original,'có thể|co the|may|might').length&&!matches(original,frequency).some(m=>positive(original,m.index))){
  const stronger=matches(proposed,frequency).find(m=>positive(proposed,m.index));
  if(stronger)findings.push({id:'UNSUPPORTED_MODAL_STRENGTHENING',quote:stronger[0],reason:'Đề xuất đổi nhận định về khả năng thành tần suất hoặc sự chắc chắn “'+stronger[0]+'” chưa có trong nguồn.'});
 }
 return findings;
}

export function unsupportedFreeDraftAssurances(input:ProviderInput,answer:string){
 if(input.selectedText||input.regions.length||input.history.length||!input.tasks.includes('DRAFT')&&!standaloneProseRequest(input)||!/(?:he thong|phan mem|dong bo|ngoai tuyen|crdt|du lieu|thu nghiem|nghien cuu)/u.test(fold(input.request)))return [];
 return unsupportedEditClaims('',answer,input.request).filter(f=>f.id.startsWith('UNSUPPORTED_ASSURANCE:'));
}
import type {ProviderInput} from './provider.js';
import {standaloneProseRequest} from './writing-contract.js';
